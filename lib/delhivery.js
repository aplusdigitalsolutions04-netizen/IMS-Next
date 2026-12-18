import { getCourierValues } from "@/lib/courierSettings";
import { logDelhiveryCall } from "@/lib/delhiveryLog";

const DEFAULT_LOGIN_URL = "https://ltl-clients-api.delhivery.com/ums/login";
const DEFAULT_BASE_URL = "https://track.delhivery.com";

// Cached on globalThis to survive Next.js dev hot-reload the same way other
// process-lifetime caches (DB pool, user cache) are.
const g = globalThis;
const state = g.__imsDelhiveryAuth || { cachedAuth: null };
if (!g.__imsDelhiveryAuth) g.__imsDelhiveryAuth = state;

// From Settings > Courier Settings > Delhivery B2C, falling back to the old DELHIVERY_* env variables.
export async function getConfig() {
  const v = await getCourierValues("delhivery_b2c");
  return {
    loginUrl: v.loginUrl || DEFAULT_LOGIN_URL,
    username: v.username,
    password: v.password,
    apiToken: v.apiToken,
    baseUrl: (v.baseUrl || DEFAULT_BASE_URL).replace(/\/$/, ""),
    pickupLocation: v.pickupLocation,
    pickupLocations: String(v.pickupLocations || "").split(/\r?\n|,/).map((x) => x.trim()).filter(Boolean),
    shipper: {
      name: v.shipperName,
      address: v.shipperAddress,
      pincode: v.shipperPincode,
      city: v.shipperCity,
      state: v.shipperState,
      phone: v.shipperPhone,
      gst: v.shipperGst,
    },
  };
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

export function sanitizeLoginResponse(payload) {
  if (!payload || typeof payload !== "object") return payload;
  const json = JSON.parse(JSON.stringify(payload));
  const scrub = (obj) => {
    if (!obj || typeof obj !== "object") return;
    for (const key of Object.keys(obj)) {
      if (/token|jwt|password|secret/i.test(key)) {
        obj[key] = "[hidden]";
      } else {
        scrub(obj[key]);
      }
    }
  };
  scrub(json);
  return json;
}

export async function loginToDelhivery({ force = false } = {}) {
  const config = await getConfig();
  // a saved token only counts for the same account on the same server
  const cacheKey = `${config.loginUrl}|${config.username}`;
  if (!force && state.cachedAuth?.token && state.cachedAuth.key === cacheKey) return state.cachedAuth;

  if (!config.username || !config.password) {
    throw new Error("Delhivery username and password (or an API token) are required: Settings > Courier Settings > Delhivery.");
  }

  const t0 = Date.now();
  let response;
  try {
    response = await fetch(config.loginUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: config.username,
        password: config.password,
      }),
    });
  } catch (err) {
    await logDelhiveryCall({ service: "B2C", kind: "login", method: "POST", url: config.loginUrl, status: null, ms: Date.now() - t0, message: `No answer: ${err?.message || err}` });
    throw err;
  }

  const text = await response.text();
  let payload;
  try {
    payload = text ? JSON.parse(text) : {};
  } catch {
    payload = { raw: text };
  }

  await logDelhiveryCall({ service: "B2C", kind: "login", method: "POST", url: config.loginUrl, status: response.status, ms: Date.now() - t0, message: response.ok ? null : (payload?.message || payload?.error || `HTTP ${response.status}`) });
  if (!response.ok) {
    const message = payload?.message || payload?.error || `Delhivery login failed with HTTP ${response.status}`;
    const error = new Error(message);
    error.status = [401, 403].includes(response.status) ? 502 : response.status; // never pass the courier's 401 on: the app treats a 401 as "your session ended" and logs out
    error.upstreamStatus = response.status;
    error.payload = sanitizeLoginResponse(payload);
    throw error;
  }

  const token = extractToken(payload);
  if (!token) {
    const error = new Error("Delhivery login succeeded but token was not found in response.");
    error.payload = sanitizeLoginResponse(payload);
    throw error;
  }

  state.cachedAuth = {
    token,
    key: cacheKey,
    loggedInAt: new Date().toISOString(),
    raw: payload,
  };

  return state.cachedAuth;
}

// Prefer a static API token (standard for Delhivery Express/B2C sellers) if
// configured; fall back to the username/password login flow otherwise.
async function getAuthHeader() {
  const config = await getConfig();
  if (config.apiToken) return `Token ${config.apiToken}`;
  const auth = await loginToDelhivery();
  return `Bearer ${auth.token}`;
}

export async function delhiveryRequest(path, options = {}) {
  const config = await getConfig();
  const authHeader = await getAuthHeader();
  const t0 = Date.now();
  let response;
  try {
    response = await fetch(`${config.baseUrl}${path}`, {
      ...options,
      headers: {
        Authorization: authHeader,
        Accept: "application/json",
        ...(options.headers || {}),
      },
    });
  } catch (err) {
    await logDelhiveryCall({ service: "B2C", kind: "request", method: options.method || "GET", url: path, status: null, ms: Date.now() - t0, message: `No answer: ${err?.message || err}` });
    throw err;
  }
  const text = await response.text();
  let payload;
  try {
    payload = text ? JSON.parse(text) : {};
  } catch {
    payload = { raw: text };
  }
  await logDelhiveryCall({ service: "B2C", kind: "request", method: options.method || "GET", url: path, status: response.status, ms: Date.now() - t0, message: response.ok ? null : (payload?.rmk || payload?.message || payload?.error || `HTTP ${response.status}`) });
  if (!response.ok) {
    const message = payload?.rmk || payload?.message || payload?.error || `Delhivery request failed with HTTP ${response.status}`;
    const error = new Error(message);
    error.status = [401, 403].includes(response.status) ? 502 : response.status; // never pass the courier's 401 on: the app treats a 401 as "your session ended" and logs out
    error.upstreamStatus = response.status;
    error.payload = payload;
    throw error;
  }
  return payload;
}

export function getCachedAuth() {
  return state.cachedAuth;
}

// ------------------------------------------------------------------ B2C booking, shared by Dispatch and the Contract Workflow
// Each helper throws an Error carrying `status` (and Delhivery's own answer as `payload`); the API routes turn that into a response.

const fail = (message, status = 400, payload = null) => Object.assign(new Error(message), { status, payload });

/** Books a Delhivery B2C shipment. Returns { waybill, refnum, response }. */
export async function createB2CShipment({
  orderId, consigneeName, consigneeAddress, consigneeCity, consigneeState, consigneePincode, consigneePhone,
  paymentMode, codAmount, weightGrams, dimensionsCm, quantity, productDescription, pickupLocation,
  sellerName, sellerAddress, sellerGst, // "Change sender" in Dispatch: this shipment only; empty = the shipper saved in Courier Settings
}) {
  const config = await getConfig();
  const pickupName = String(pickupLocation || config.pickupLocation || "").trim();
  if (!pickupName) throw fail("No pickup location is set. Add one in Courier Settings → Delhivery → B2C.");
  if (!orderId || !consigneeName || !consigneeAddress || !consigneePincode || !consigneePhone) {
    throw fail("orderId, consigneeName, consigneeAddress, consigneePincode and consigneePhone are required.");
  }

  const shipment = {
    name: consigneeName,
    add: consigneeAddress,
    pin: String(consigneePincode),
    city: consigneeCity || "",
    state: consigneeState || "",
    country: "India",
    phone: String(consigneePhone),
    order: String(orderId),
    payment_mode: paymentMode === "COD" ? "COD" : "Prepaid",
    cod_amount: paymentMode === "COD" ? Number(codAmount) || 0 : 0,
    products_desc: productDescription || "Printer / Electronics",
    quantity: String(quantity || 1),
    weight: String(weightGrams || 500),
    shipment_length: dimensionsCm?.l ? String(dimensionsCm.l) : undefined,
    shipment_width: dimensionsCm?.b ? String(dimensionsCm.b) : undefined,
    shipment_height: dimensionsCm?.h ? String(dimensionsCm.h) : undefined,
    seller_name: String(sellerName || "").trim() || config.shipper.name || "",
    seller_add: String(sellerAddress || "").trim() || config.shipper.address || "",
    seller_gst_tin: String(sellerGst || "").trim() || config.shipper.gst || undefined,
  };
  const body = { shipments: [shipment], pickup_location: { name: pickupName } };

  const result = await delhiveryRequest("/api/cmu/create.json", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: `format=json&data=${encodeURIComponent(JSON.stringify(body))}`,
  });

  if (/ClientWarehouse/i.test(String(result?.rmk || ""))) {
    throw fail(`Delhivery has no pickup location named "${pickupName}" on this account. Copy the name exactly from Delhivery panel → Settings → Pickup Locations (check the API token belongs to the same account).`, 400, result);
  }
  const packageResult = result?.packages?.[0];
  if (!packageResult || packageResult.status !== "Success") {
    throw fail(packageResult?.remarks?.[0] || "Delhivery rejected the shipment request.", 400, result);
  }
  return { waybill: packageResult.waybill, refnum: packageResult.refnum, response: result };
}

/** Serviceability of a destination pincode and, when serviceable, the freight estimate from the shipper pincode. */
export async function checkB2CPincode({ pincode, weightGrams, paymentMode, codAmount }) {
  if (!pincode) throw fail("pincode is required.");
  const config = await getConfig();
  const serviceability = await delhiveryRequest(`/c/api/pin-codes/json/?filter_codes=${encodeURIComponent(pincode)}`, { method: "GET" });

  if (!serviceability?.delivery_codes?.[0]?.postal_code) return { pincode, serviceable: false, serviceability };
  if (!config.shipper.pincode) {
    return { pincode, serviceable: true, serviceability, chargesError: "DELHIVERY_SHIPPER_PINCODE is not configured — cannot estimate charges." };
  }

  const isCod = paymentMode === "COD";
  const chargeParams = new URLSearchParams({
    md: "S", // Surface — cheapest/default mode
    ss: "Delivered",
    o_pin: config.shipper.pincode,
    d_pin: String(pincode),
    cgm: String(Number(weightGrams) || 500),
    pt: isCod ? "COD" : "Pre-paid",
    ...(isCod ? { cod: String(Number(codAmount) || 0) } : {}),
  });
  let charges = null;
  let chargesError = null;
  try {
    charges = await delhiveryRequest(`/api/kinko/v1/invoice/charges/.json?${chargeParams.toString()}`, { method: "GET" });
  } catch (err) {
    chargesError = err.message;
  }
  return { pincode, serviceable: true, serviceability, charges, chargesError };
}

// Finds the PDF in Delhivery's packing-slip answer: either a base64 string or a download link.
function findPdf(node, depth = 0) {
  if (!node || depth > 4) return null;
  if (typeof node === "string") {
    if (/^https?:\/\//i.test(node) && /pdf|label|slip/i.test(node)) return { url: node };
    if (node.length > 500 && /^[A-Za-z0-9+/=\s]+$/.test(node)) return { base64: node };
    return null;
  }
  if (Array.isArray(node)) {
    for (const n of node) { const f = findPdf(n, depth + 1); if (f) return f; }
    return null;
  }
  if (typeof node === "object") {
    for (const k of Object.keys(node)) {
      if (/pdf/i.test(k)) { const f = findPdf(node[k], depth + 1); if (f) return f; }
    }
    for (const k of Object.keys(node)) { const f = findPdf(node[k], depth + 1); if (f) return f; }
  }
  return null;
}

/** The shipping label (packing slip) PDF of a Delhivery B2C shipment, as a Buffer. size: "A4" | "4R". */
export async function fetchB2CLabelPdf(waybill, size = "A4") {
  const result = await delhiveryRequest(`/api/p/packing_slip?wbns=${encodeURIComponent(waybill)}&pdf=true&pdf_size=${size}`);
  if (result?.packages_found === 0) throw fail(`Delhivery has no shipment with waybill ${waybill} on this account.`, 404);
  const found = findPdf(result);
  let pdf = null;
  if (found?.base64) pdf = Buffer.from(found.base64.replace(/\s/g, ""), "base64");
  else if (found?.url) {
    const r = await fetch(found.url);
    if (r.ok) pdf = Buffer.from(await r.arrayBuffer());
  }
  if (!pdf || pdf.subarray(0, 4).toString() !== "%PDF") throw fail("Delhivery did not return a label PDF for this waybill.", 502, result);
  return pdf;
}
