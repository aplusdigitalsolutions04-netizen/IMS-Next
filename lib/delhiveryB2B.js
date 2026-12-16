// Delhivery B2B (LTL/FTL freight) — a separate product from the domestic
// Express/Surface API in lib/delhivery.js, with its own account/username
// (e.g. "APLUSDIGITAL3066B2B" from the B2B portal's API Setup page) — not
// the same login as the domestic account. Always a username/password UMS
// login — no static token option like domestic has.
import { getCourierValues } from "@/lib/courierSettings";
import { logDelhiveryCall } from "@/lib/delhiveryLog";

const DEFAULT_B2B_LOGIN_URL = "https://ltl-clients-api.delhivery.com/ums/login";

const g = globalThis;
const state = g.__imsDelhiveryB2BAuth || { cachedAuth: null };
if (!g.__imsDelhiveryB2BAuth) g.__imsDelhiveryB2BAuth = state;

// From Settings > Courier Settings > Delhivery B2B, falling back to the old DELHIVERY_B2B_* env variables.
export async function getB2BConfig() {
  const v = await getCourierValues("delhivery_b2b");
  return {
    loginUrl: v.loginUrl || DEFAULT_B2B_LOGIN_URL,
    baseUrl: (v.baseUrl || "").replace(/\/$/, ""),
    username: v.username,
    password: v.password,
    passwordUnreadable: !v.password && (v._undecryptable || []).includes("password"),
    senderPincode: v.senderPincode,
    pickupLocation: v.pickupLocation,
    balancePath: v.balancePath,
    pickupLocations: String(v.pickupLocations || "").split(/\r?\n|,/).map((x) => x.trim()).filter(Boolean),
  };
}

// First value found under any of these keys, searching nested objects/arrays (Delhivery wraps its answers differently per call).
export function pickDeep(node, keyPattern, depth = 0) {
  if (node == null || depth > 6) return null;
  if (Array.isArray(node)) {
    for (const n of node) { const f = pickDeep(n, keyPattern, depth + 1); if (f != null) return f; }
    return null;
  }
  if (typeof node === "object") {
    for (const [k, val] of Object.entries(node)) {
      if (keyPattern.test(k) && val != null && typeof val !== "object" && String(val).trim()) return val;
    }
    for (const val of Object.values(node)) { const f = pickDeep(val, keyPattern, depth + 1); if (f != null) return f; }
  }
  return null;
}

function extractToken(payload) {
  if (!payload || typeof payload !== "object") return null;
  return (
    payload.token ||
    payload.access_token ||
    payload.accessToken ||
    payload.jwt ||
    payload.data?.token ||
    payload.data?.access_token ||
    payload.data?.accessToken ||
    payload.data?.jwt ||
    null
  );
}

export async function loginToDelhiveryB2B({ force = false } = {}) {
  const config = await getB2BConfig();
  // A saved token only counts for the same account on the same server: changing the URL or username (dev -> live) needs a fresh login.
  const cacheKey = `${config.loginUrl}|${config.username}`;
  if (!force && state.cachedAuth?.token && state.cachedAuth.key === cacheKey) return state.cachedAuth;

  if (config.passwordUnreadable) {
    throw new Error("The saved Delhivery B2B password cannot be read on this server (it was saved with a different encryption key, e.g. before a database restore or on another server). Type the password again in Courier Settings > Delhivery B2B and Save.");
  }
  if (!config.username || !config.password) {
    throw new Error("Delhivery B2B username and password are required (Settings > Courier Settings > Delhivery B2B).");
  }

  const t0 = Date.now();
  let response;
  try {
    response = await fetch(config.loginUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json", "User-Agent": "IMS/1.0" },
      body: JSON.stringify({
        username: config.username,
        password: config.password,
      }),
    });
  } catch (err) {
    await logDelhiveryCall({ service: "B2B", kind: "login", method: "POST", url: config.loginUrl, status: null, ms: Date.now() - t0, message: `No answer: ${err?.message || err}` });
    throw err;
  }

  const text = await response.text();
  let payload;
  try {
    payload = text ? JSON.parse(text) : {};
  } catch {
    payload = { raw: text };
  }

  await logDelhiveryCall({ service: "B2B", kind: "login", method: "POST", url: config.loginUrl, status: response.status, ms: Date.now() - t0, message: response.ok ? null : (describeError(payload) || `HTTP ${response.status}`) });
  if (!response.ok) {
    const error = new Error(describeError(payload) || `Delhivery B2B login failed with HTTP ${response.status}`);
    error.status = [401, 403].includes(response.status) ? 502 : response.status; // never pass the courier's 401 on: the app treats a 401 as "your session ended" and logs out
    error.upstreamStatus = response.status;
    error.payload = payload;
    throw error;
  }

  const token = extractToken(payload);
  if (!token) {
    const error = new Error("Delhivery B2B login succeeded but token was not found in response.");
    error.payload = payload;
    throw error;
  }

  state.cachedAuth = {
    token,
    key: cacheKey,
    loggedInAt: new Date().toISOString(),
  };

  return state.cachedAuth;
}

// Delhivery B2B answers errors as { success:false, error:{ ...details } }; flatten whatever shape it is into readable text.
function describeError(payload) {
  const flat = (v, depth = 0) => {
    if (v == null || depth > 4) return "";
    if (typeof v === "string") return v;
    if (typeof v === "number" || typeof v === "boolean") return String(v);
    if (Array.isArray(v)) return v.map((x) => flat(x, depth + 1)).filter(Boolean).join("; ");
    return Object.entries(v).map(([k, x]) => {
      const t = flat(x, depth + 1);
      return t ? (/^(message|msg|error|detail|description)$/i.test(k) ? t : `${k}: ${t}`) : "";
    }).filter(Boolean).join("; ");
  };
  return flat(payload?.error ?? payload?.errors ?? payload?.message ?? payload?.rmk ?? payload?.raw).slice(0, 600);
}

// The API base is the login URL's host unless a base URL is saved (production: https://ltl-clients-api.delhivery.com,
// test: https://ltl-clients-api-dev.delhivery.com).
async function b2bBase() {
  const config = await getB2BConfig();
  if (config.baseUrl) {
    // A token from the test server is not accepted by the live server (and the other way round), so both URLs must be of the same environment.
    let loginHost = "";
    let baseHost = "";
    try { loginHost = new URL(config.loginUrl).host; baseHost = new URL(config.baseUrl).host; } catch {}
    if (loginHost && baseHost && loginHost !== baseHost) {
      throw Object.assign(new Error(`Courier Settings mismatch: the Login URL is on ${loginHost} but the API base URL is on ${baseHost}. Use the test server for both (ltl-clients-api-dev.delhivery.com) or the live server for both (ltl-clients-api.delhivery.com).`), { status: 400 });
    }
    return config.baseUrl;
  }
  try { return new URL(config.loginUrl).origin; } catch { return "https://ltl-clients-api.delhivery.com"; }
}

// fetch with the bearer token; a 401 (token older than its 24 hours) logs in again once and retries.
// A FormData body is passed through untouched so fetch sets the multipart boundary itself.
async function b2bFetch(path, options = {}) {
  const base = await b2bBase();
  const send = async (force) => {
    const auth = await loginToDelhiveryB2B({ force });
    const t0 = Date.now();
    try {
      const res = await fetch(`${base}${path}`, {
        ...options,
        headers: { Authorization: `Bearer ${auth.token}`, Accept: "application/json", ...(options.headers || {}) },
      });
      await logDelhiveryCall({ service: "B2B", kind: "request", method: options.method || "GET", url: path, status: res.status, ms: Date.now() - t0, message: res.ok ? null : `HTTP ${res.status}` });
      return res;
    } catch (err) {
      await logDelhiveryCall({ service: "B2B", kind: "request", method: options.method || "GET", url: path, status: null, ms: Date.now() - t0, message: `No answer: ${err?.message || err}` });
      throw err;
    }
  };
  let response = await send(false);
  if (response.status === 401) response = await send(true);
  return response;
}

// Raw answer (for PDFs and images): { contentType, buffer, status, ok }
export async function delhiveryB2BRaw(path, options = {}) {
  const response = await b2bFetch(path, options);
  return { ok: response.ok, status: response.status, contentType: response.headers.get("content-type") || "", buffer: Buffer.from(await response.arrayBuffer()) };
}

export async function delhiveryB2BRequest(path, options = {}) {
  const response = await b2bFetch(path, options);
  const text = await response.text();
  let payload;
  try {
    payload = text ? JSON.parse(text) : {};
  } catch {
    payload = { raw: text };
  }
  if (!response.ok) {
    const error = new Error(describeError(payload) || `Delhivery B2B request failed with HTTP ${response.status}`);
    error.status = [401, 403].includes(response.status) ? 502 : response.status; // never pass the courier's 401 on: the app treats a 401 as "your session ended" and logs out
    error.upstreamStatus = response.status;
    error.payload = payload;
    throw error;
  }
  return payload;
}

// b: { pincode, weightGrams, boxCount, dimensionsCm?: {l,b,h}, paymentMode, codAmount?, invoiceAmount }
// Boxes that differ can be given as b.boxes = [{ count, weightGrams (of those boxes together), l, b, h }]: the total weight is their sum.
// -> { freight, assumedDimensions, response }. Throws an Error (with .status) for bad input or when Delhivery refuses.
export async function estimateB2BFreight(b) {
  const bad = (message) => Object.assign(new Error(message), { status: 400 });
  const config = await getB2BConfig();
  const sourcePin = String(b.sourcePincode || config.senderPincode || "");
  if (!/^\d{6}$/.test(sourcePin)) throw bad("Enter the pickup pincode, or set the sender pincode in Courier Settings → Delhivery → B2B.");
  if (!/^\d{6}$/.test(String(b.pincode || ""))) throw bad("A 6-digit delivery pincode is required.");
  const groups = Array.isArray(b.boxes) && b.boxes.length ? b.boxes : null;
  const totalWeight = groups ? groups.reduce((s, g) => s + (Number(g.weightGrams) || 0), 0) : Number(b.weightGrams);
  if (!(totalWeight > 0)) throw bad("Weight is required.");
  if (!(Number(b.invoiceAmount) > 0)) throw bad("Enter the invoice amount (value of the goods) — Delhivery B2B needs it to work out the freight.");

  const cod = b.paymentMode === "COD";
  const d = b.dimensionsCm;
  const haveDims = d?.l > 0 && d?.b > 0 && d?.h > 0;
  const dimLine = (x, count) => {
    const ok = x?.l > 0 && x?.b > 0 && x?.h > 0;
    return { length_cm: ok ? Math.ceil(Number(x.l)) : 10, width_cm: ok ? Math.ceil(Number(x.b)) : 10, height_cm: ok ? Math.ceil(Number(x.h)) : 10, box_count: Math.max(1, Math.floor(Number(count) || 1)) };
  };
  const assumed = groups ? groups.some((g) => !(g.l > 0 && g.b > 0 && g.h > 0)) : !haveDims;
  const payload = {
    // The estimate needs a box size; without one a 10 x 10 x 10 cm box is assumed (flagged to the caller).
    dimensions: groups ? groups.map((g) => dimLine(g, g.count)) : [dimLine(d, b.boxCount)],
    weight_g: Math.round(totalWeight),
    cheque_payment: false,
    source_pin: sourcePin,
    consignee_pin: String(b.pincode),
    payment_mode: cod ? "cod" : "prepaid",
    inv_amount: Number(b.invoiceAmount) || 0,
    ...(cod ? { cod_amount: Number(b.codAmount) || 0 } : {}),
  };
  const result = await delhiveryB2BRequest("/freight/estimate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const total = pickDeep(result, /^(total|total_amount|total_charges|total_freight|freight_total|estimated_freight|estimated_charges|grand_total|final_amount|freight_charges|freight|charges|amount)$/i);
  const amount = Number(total);
  return { freight: Number.isFinite(amount) && amount > 0 ? Math.round(amount * 100) / 100 : null, assumedDimensions: assumed, response: result };
}

export function getCachedB2BAuth() {
  return state.cachedAuth;
}
