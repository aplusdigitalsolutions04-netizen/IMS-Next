// India Post (CEPT) customer API client — login token + bulk tracking.
// Spec: "India Post – External Integrations – Approach Document" (UAT: https://test.cept.gov.in/beextcustomer/v1).
// Account details come from Settings > Courier Settings (lib/courierSettings.js), falling back to the old INDIAPOST_* env variables.
// India Post only returns tracking for articles booked under our own customer id, and production
// requires the server's static IP to be whitelisted by India Post.
import { getCourierValues } from "@/lib/courierSettings";
import { courierContext } from "@/lib/courierContext";
import { logApiCall } from "@/lib/indiaPostLog";

// Settings of the last load. Every exported async function below refreshes it first (cheap: cached for a few seconds),
// so the sync helpers (BASE_URL, isIndiaPostConfigured) always see current values.
// With several accounts the settings belong to the request (courierContext), never to a shared variable.
let S = {};
const cur = () => courierContext()?.ipSettings || S;
export async function loadIndiaPostSettings() {
  const v = await getCourierValues("indiapost");
  const c = courierContext();
  if (c) c.ipSettings = v; else S = v;
  return v;
}

// Tolerates a pasted "NAME=" prefix, quotes, and an endpoint path left on the end (e.g. .../v1/access/login).
const BASE_URL = () =>
  (cur().baseUrl || "https://test.cept.gov.in/beextcustomer/v1")
    .trim()
    .replace(/^["']|["']$/g, "")
    .replace(/^INDIAPOST_BASE_URL\s*=\s*/i, "")
    .replace(/\/+$/, "")
    .replace(/\/(access\/login|tracking\/bulk)$/i, "");
const BULK_LIMIT = 500;
const REQUEST_TIMEOUT_MS = 30000;

export function isIndiaPostConfigured() {
  return !!(cur().username && cur().password);
}

/** Loads the settings and says whether India Post login details are filled in. */
export async function indiaPostReady() {
  await loadIndiaPostSettings();
  return isIndiaPostConfigured();
}

export function isIndiaPostCourier(name) {
  return /india\s*post|speed\s*post|indiapost/i.test(String(name || ""));
}

// Tokens last 15 minutes; cache on globalThis so dev hot-reload does not re-login on every request.
const g = globalThis;
async function getToken(force = false) {
  await loadIndiaPostSettings();
  // A token belongs to one account + server: ignore it once the login details or URL are changed in Settings.
  const who = `${cur().username}@${BASE_URL()}`;
  const tokens = g.__indiaPostTokens || (g.__indiaPostTokens = new Map());
  const cached = tokens.get(who);
  if (!force && cached && cached.expiresAt > Date.now() + 30 * 1000) return cached.token;
  if (!isIndiaPostConfigured()) throw new Error("India Post is not configured (fill in the username and password in Settings > Courier Settings).");

  const loginUrl = `${BASE_URL()}/access/login`;
  const t0 = Date.now();
  const res = await fetch(loginUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: cur().username, password: cur().password }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const rawText = await res.text().catch(() => "");
  let json = null;
  try { json = JSON.parse(rawText); } catch { /* not JSON */ }
  await logApiCall({ url: loginUrl, method: "POST", request: { username: cur().username, password: "********" }, status: res.status, response: rawText, ms: Date.now() - t0 });
  if (!res.ok || !json?.success || !json?.data?.access_token) {
    throw new Error(`India Post login failed (${res.status})${json?.message ? `: ${json.message}` : ""}`);
  }
  tokens.set(who, { token: json.data.access_token, expiresAt: Date.now() + (Number(json.data.expires_in) || 900) * 1000 });
  return json.data.access_token;
}

/** Logs in with the saved details (used by the "Test connection" button). */
export async function testIndiaPostLogin() {
  await getToken(true);
  return true;
}

async function postBulk(ids, token) {
  return fetch(`${BASE_URL()}/tracking/bulk`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ bulk: ids }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
}

/** Normalises India Post's per-article response into { events (newest first), bookedOn, deliveredOn, delivered, returned }. */
export function summariseArticle(entry) {
  const booking = entry?.booking_details || {};
  const events = (Array.isArray(entry?.tracking_details) ? entry.tracking_details : [])
    .map((e) => ({
      at: e.date || null,
      event: String(e.event || "").trim(),
      office: e.office || null,
      remarks: e.remarks || "",
      rts: !!e.rts,
    }))
    .sort((a, b) => new Date(b.at || 0) - new Date(a.at || 0));

  // "Item Delivered(Addressee)" is the real delivery; "Item Delivered(Sender)" / "Item Returned to Sender" is a return (RTS).
  const deliveredEvent = events.find((e) => /delivered\s*\(?\s*addressee/i.test(e.event) || (/^item delivered$/i.test(e.event) && !e.rts));
  const returned = events.some((e) => /delivered\s*\(?\s*sender/i.test(e.event) || /returned to sender/i.test(e.event));
  const delivered = !!deliveredEvent || (!!booking.delivery_confirmed_on && !returned);
  const deliveredAt = deliveredEvent?.at || booking.delivery_confirmed_on || null;

  return {
    articleNumber: String(booking.article_number || "").toUpperCase(),
    bookedOn: booking.booked_on || null,
    deliveredAt,
    delivered,
    returned,
    onHold: !delivered && !returned && /kept on hold/i.test(events[0]?.event || ""),
    outForDelivery: !delivered && !returned && /out for delivery/i.test(events[0]?.event || ""),
    events,
  };
}

/** Tracks up to any number of articles (batched 500 at a time). Returns Map(articleNumber -> summary). */
export async function trackArticles(trackingIds, { log = false } = {}) {
  const ids = [...new Set(trackingIds.map((t) => String(t || "").trim().toUpperCase()).filter(Boolean))];
  const out = new Map();
  if (ids.length === 0) return out;

  let token = await getToken();
  for (let i = 0; i < ids.length; i += BULK_LIMIT) {
    const batch = ids.slice(i, i + BULK_LIMIT);
    let res = await postBulk(batch, token);
    if (res.status === 401) { // token expired early — log in again once
      token = await getToken(true);
      res = await postBulk(batch, token);
    }
    const json = await res.json().catch(() => null);
    if (log) await logApiCall({ url: `${BASE_URL()}/tracking/bulk`, method: "POST", request: { bulk: batch }, status: res.status, response: json });
    if (!res.ok || json?.success === false) {
      throw new Error(`India Post tracking failed (${res.status})${json?.message ? `: ${json.message}` : ""}`);
    }
    for (const entry of Array.isArray(json?.data) ? json.data : []) {
      const summary = summariseArticle(entry);
      if (summary.articleNumber) out.set(summary.articleNumber, summary);
    }
  }
  return out;
}

// ───────────────────────── generic authed calls (pincode, tariff, booking, label) ─────────────────────────

// Booking and file endpoints live at .../beextcustomer/, the rest under .../beextcustomer/v1/.
export const rootUrl = () => BASE_URL().replace(/\/v1$/i, "");
export const v1Url = () => BASE_URL();

async function authedFetch(url, init) {
  const send = (token) => fetch(url, {
    ...init,
    headers: { ...(init.headers || {}), Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  let res = await send(await getToken());
  if (res.status === 401) res = await send(await getToken(true));
  return res;
}

function explainFailure(res, json, what) {
  const detail = json?.message || json?.errors?.map((e) => e.msg || e).join("; ") || "";
  return new Error(`India Post ${what} failed (${res.status})${detail ? `: ${detail}` : ""}`);
}

export async function indiaPostGet(url, query = {}) {
  const qs = new URLSearchParams(Object.entries(query).filter(([, v]) => v !== undefined && v !== null && v !== "").map(([k, v]) => [k, String(v)]));
  const fullUrl = `${url}${qs.toString() ? `?${qs}` : ""}`;
  const t0 = Date.now();
  const res = await authedFetch(fullUrl, { method: "GET" });
  const json = await res.json().catch(() => null);
  await logApiCall({ url: fullUrl, method: "GET", status: res.status, response: json, ms: Date.now() - t0 });
  if (!res.ok || json?.success === false) throw explainFailure(res, json, "request");
  return json;
}

export async function indiaPostPostJson(url, body) {
  const t0 = Date.now();
  const res = await authedFetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const json = await res.json().catch(() => null);
  await logApiCall({ url, method: "POST", request: body, status: res.status, response: json, ms: Date.now() - t0 });
  return { res, json };
}

/** Pincode -> delivery post offices usable as pickup / drop-off office (delivery_office_flag true, not BPO). */
export async function searchOffices(pincode) {
  await loadIndiaPostSettings();
  const json = await indiaPostGet(`${v1Url()}/pincode-search`, { pincode, "office-type": "post" });
  const list = Array.isArray(json) ? json : json?.data || [];
  return list.filter((o) => o.delivery_office_flag && o.office_type_code !== "BPO");
}

/** Tariff for the products we book: SP (Speed Post, doc < 500 g or parcel) and BP (Business Parcel). */
export async function getTariff({ product, weight, sourcePincode, destinationPincode, length, width, height, insurance, pod }) {
  await loadIndiaPostSettings();
  const common = { weight, "source-pincode": sourcePincode, "destination-pincode": destinationPincode, length, width, height };
  if (product === "BP") {
    return indiaPostGet(`${v1Url()}/business-parcel-tariff/calculate`, { "product-code": "BP", ...common, ins: insurance || undefined });
  }
  return indiaPostGet(`${v1Url()}/speed-post/tariffs`, { "product-code": "SP", ...common, INS: insurance || undefined, POD: pod ? "YES" : undefined });
}

/** POST JSON, return the raw response bytes (for the label PDF). */
export async function indiaPostPostRaw(url, body) {
  const t0 = Date.now();
  const res = await authedFetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const buffer = Buffer.from(await res.arrayBuffer());
  const contentType = res.headers.get("content-type") || "";
  const isPdf = /pdf/i.test(contentType) || buffer.subarray(0, 4).toString() === "%PDF";
  await logApiCall({ url, method: "POST", request: body, status: res.status, response: isPdf ? `[PDF file received, ${buffer.length} bytes]` : buffer.toString("utf8"), ms: Date.now() - t0 });
  return { res, buffer, contentType };
}
