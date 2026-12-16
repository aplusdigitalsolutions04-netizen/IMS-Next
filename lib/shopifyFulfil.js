import { mysqlPool } from "./db";
import { decryptSecret, encryptSecret } from "./credentialsCrypto";
import { createNotification } from "./notifications";
import { ensureShopifyTables } from "./shopifyMigration";

// Phase 3: when an accepted Shopify order gets a tracking number in IMS (Dispatch), tell Shopify. Shopify then marks the order
// fulfilled and emails the customer the tracking. Runs on a timer (instrumentation.js) and from the "Send to Shopify" button.
// Needs, per store, the Admin API access token (scopes read_orders + write_fulfillments, or read/write_merchant_managed_fulfillment_orders).
const API_VERSION = process.env.SHOPIFY_API_VERSION || "2026-07";
const MAX_TRIES = 5;

// A token from the app's Client ID + Client secret (Shopify "client credentials grant"): valid for 24 hours.
export async function requestClientCredentialsToken(shopDomain, clientId, clientSecret) {
  const base = process.env.SHOPIFY_API_BASE_OVERRIDE; // tests only
  const res = await fetch(base ? `${base}/admin/oauth/access_token` : `https://${shopDomain}/admin/oauth/access_token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams({ grant_type: "client_credentials", client_id: String(clientId), client_secret: String(clientSecret) }).toString(),
    signal: AbortSignal.timeout(20000),
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
  if (!res.ok || !json?.access_token) throw new Error(`Shopify did not give a token (${res.status}): ${json?.error_description || json?.error || text.slice(0, 160)}`);
  return { token: json.access_token, expiresAt: new Date(Date.now() + (Number(json.expires_in) || 86399) * 1000) };
}

// The token to use for a store: its fixed token, or (Client ID + secret) the saved 24-hour token, renewed when it is about to end.
async function tokenFor(store) {
  if (store.clientId && store.clientSecret) {
    const exp = store.tokenExpiresAt ? new Date(store.tokenExpiresAt).getTime() : 0;
    if (store.accessToken && exp - Date.now() > 5 * 60 * 1000) return decryptSecret(store.accessToken);
    const t = await requestClientCredentialsToken(store.shopDomain, store.clientId, decryptSecret(store.clientSecret));
    store.accessToken = encryptSecret(t.token); store.tokenExpiresAt = t.expiresAt;
    if (store.guid) await mysqlPool.query("UPDATE shopify_stores SET accessToken = ?, tokenExpiresAt = ? WHERE guid = ?", [store.accessToken, t.expiresAt, store.guid]);
    return t.token;
  }
  return decryptSecret(store.accessToken);
}

export async function shopify(store, path, options = {}) {
  const accessToken = await tokenFor(store);
  const url = `https://${store.shopDomain}/admin/api/${API_VERSION}${path}`;
  const base = process.env.SHOPIFY_API_BASE_OVERRIDE; // tests only: point at a fake Shopify
  const res = await fetch(base ? `${base}/admin/api/${API_VERSION}${path}` : url, {
    ...options,
    headers: { "Content-Type": "application/json", "X-Shopify-Access-Token": accessToken, ...(options.headers || {}) },
    signal: AbortSignal.timeout(20000),
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
  if (!res.ok) {
    const detail = json?.errors ? (typeof json.errors === "string" ? json.errors : JSON.stringify(json.errors)) : text.slice(0, 200);
    throw new Error(`Shopify answered ${res.status}: ${detail}`);
  }
  return json;
}

// Sends the tracking of one order. Returns { result: "sent" | "already" | "waiting" | "skipped" | "error", message? }.
export async function pushTrackingForOrder(shopifyOrderGuid) {
  await ensureShopifyTables();
  const [[row]] = await mysqlPool.query(
    `SELECT so.guid, so.companyGuid, so.shopifyOrderId, so.orderNumber, so.fulfilledTracking, so.fulfillTries,
            s.guid AS storeGuid, s.shopDomain, s.accessToken, s.clientId, s.clientSecret, s.tokenExpiresAt, s.isActive, COALESCE(NULLIF(ol.trackingId, ''), so.trackingId) AS trackingId, COALESCE(NULLIF(ol.courierPartner, ''), so.courierPartner) AS courierPartner
     FROM shopify_orders so
     JOIN shopify_stores s ON s.guid = so.storeGuid
     LEFT JOIN orders o ON o.guid = so.imsOrderGuid AND o.isDeleted = 0
     LEFT JOIN order_logistics ol ON ol.orderGuid = o.guid
     WHERE so.guid = ? AND ((so.imsOrderGuid IS NOT NULL AND so.status = 'Accepted') OR (so.imsOrderGuid IS NULL AND so.status IN ('Dispatched', 'Delivered')))`,
    [shopifyOrderGuid]
  );
  if (!row || String(row.shopifyOrderId || "").startsWith("M-")) return { result: "skipped" }; // an order typed in by hand is not on Shopify
  const tracking = String(row.trackingId || "").trim();
  if (!tracking) return { result: "waiting" };
  if (row.fulfilledTracking === tracking) return { result: "already" };
  if (!(row.accessToken || (row.clientId && row.clientSecret)) || !row.isActive) return { result: "skipped", message: "No Shopify Admin API token on this store." };

  const store = { guid: row.storeGuid, shopDomain: row.shopDomain, accessToken: row.accessToken, clientId: row.clientId, clientSecret: row.clientSecret, tokenExpiresAt: row.tokenExpiresAt };
  try {
    const fo = await shopify(store, `/orders/${row.shopifyOrderId}/fulfillment_orders.json`);
    const open = (fo?.fulfillment_orders || []).filter((f) => ["open", "in_progress"].includes(f.status));
    if (open.length) {
      const company = String(row.courierPartner || "").trim();
      const made = await shopify(store, "/fulfillments.json", {
        method: "POST",
        body: JSON.stringify({
          fulfillment: {
            line_items_by_fulfillment_order: open.map((f) => ({ fulfillment_order_id: f.id })),
            tracking_info: { number: tracking, ...(company ? { company } : {}) },
            notify_customer: true,
          },
        }),
      });
      if (made?.fulfillment?.id) await mysqlPool.query("UPDATE shopify_orders SET shopifyFulfillmentId = ? WHERE guid = ?", [String(made.fulfillment.id), row.guid]);
    }
    // Nothing open = Shopify already shows it fulfilled (someone did it there): just remember, do not fulfil twice.
    await mysqlPool.query("UPDATE shopify_orders SET fulfilledTracking = ?, fulfilledAt = NOW(), fulfillError = NULL WHERE guid = ?", [tracking, row.guid]);
    return { result: open.length ? "sent" : "already" };
  } catch (err) {
    const tries = Number(row.fulfillTries || 0) + 1;
    await mysqlPool.query("UPDATE shopify_orders SET fulfillTries = ?, fulfillError = ? WHERE guid = ?", [tries, String(err.message).slice(0, 500), row.guid]);
    if (tries >= MAX_TRIES) {
      await createNotification(mysqlPool, {
        targetEditFlag: "allow_edit_dispatch", companyGuid: row.companyGuid, link: "/shopifyOrders", type: "warning", priority: "high",
        title: "Shopify tracking not sent",
        message: `Tracking ${tracking} of Shopify order ${row.orderNumber || row.shopifyOrderId} could not be sent to Shopify after ${tries} tries: ${String(err.message).slice(0, 150)}`,
      }).catch(() => {});
    }
    return { result: "error", message: err.message };
  }
}

// Where the parcel is, told to Shopify (the customer's tracking page / emails use it): in_transit, out_for_delivery, delivered.
// event: one of those; sent once per change. Needs the fulfilment made above (Shopify fulfilment id).
export async function pushDeliveryEvent(shopifyOrderGuid, event) {
  if (!["in_transit", "out_for_delivery", "delivered"].includes(event)) return { result: "skipped" };
  await ensureShopifyTables();
  const [[row]] = await mysqlPool.query(
    `SELECT so.guid, so.shopifyOrderId, so.shopifyFulfillmentId, so.lastShopifyEvent, so.fulfilledTracking, s.guid AS storeGuid, s.shopDomain, s.accessToken, s.clientId, s.clientSecret, s.tokenExpiresAt, s.isActive
     FROM shopify_orders so JOIN shopify_stores s ON s.guid = so.storeGuid WHERE so.guid = ?`, [shopifyOrderGuid]);
  if (!row || String(row.shopifyOrderId).startsWith("M-") || !row.isActive) return { result: "skipped" };
  if (!(row.accessToken || (row.clientId && row.clientSecret)) || !row.fulfilledTracking) return { result: "skipped" };
  if (row.lastShopifyEvent === event) return { result: "already" };
  const store = { guid: row.storeGuid, shopDomain: row.shopDomain, accessToken: row.accessToken, clientId: row.clientId, clientSecret: row.clientSecret, tokenExpiresAt: row.tokenExpiresAt };
  try {
    let fid = row.shopifyFulfillmentId;
    if (!fid) { // the order was fulfilled before IMS kept the id: look it up
      const list = await shopify(store, `/orders/${row.shopifyOrderId}/fulfillments.json`);
      fid = list?.fulfillments?.[0]?.id ? String(list.fulfillments[0].id) : null;
      if (fid) await mysqlPool.query("UPDATE shopify_orders SET shopifyFulfillmentId = ? WHERE guid = ?", [fid, row.guid]);
    }
    if (!fid) return { result: "skipped", message: "No Shopify fulfilment found." };
    await shopify(store, `/orders/${row.shopifyOrderId}/fulfillments/${fid}/events.json`, { method: "POST", body: JSON.stringify({ event: { status: event } }) });
    await mysqlPool.query("UPDATE shopify_orders SET lastShopifyEvent = ? WHERE guid = ?", [event, row.guid]);
    return { result: "sent" };
  } catch (err) {
    console.error("[shopify] delivery event failed:", row.shopifyOrderId, err.message);
    return { result: "error", message: err.message };
  }
}

// Timer round: every accepted order that has a tracking number Shopify has not been told yet.
export async function runShopifyFulfilmentRound() {
  await ensureShopifyTables();
  const [rows] = await mysqlPool.query(
    `SELECT so.guid FROM shopify_orders so
     JOIN shopify_stores s ON s.guid = so.storeGuid AND s.isActive = 1 AND (s.accessToken IS NOT NULL OR s.clientSecret IS NOT NULL)
     LEFT JOIN orders o ON o.guid = so.imsOrderGuid AND o.isDeleted = 0
     LEFT JOIN order_logistics ol ON ol.orderGuid = o.guid
     WHERE ((so.imsOrderGuid IS NOT NULL AND so.status = 'Accepted') OR (so.imsOrderGuid IS NULL AND so.status IN ('Dispatched', 'Delivered')))
       AND so.shopifyOrderId NOT LIKE 'M-%' AND so.fulfillTries < ? AND COALESCE(NULLIF(ol.trackingId, ''), so.trackingId) IS NOT NULL AND COALESCE(NULLIF(ol.trackingId, ''), so.trackingId) <> ''
       AND (so.fulfilledTracking IS NULL OR so.fulfilledTracking <> COALESCE(NULLIF(ol.trackingId, ''), so.trackingId))
     ORDER BY so.actedAt ASC LIMIT 20`,
    [MAX_TRIES]
  );
  let sent = 0;
  for (const r of rows) {
    const out = await pushTrackingForOrder(r.guid);
    if (out.result === "sent") sent++;
  }
  // anything else that did not reach Shopify (address change, delivery status) is sent again too
  try { const { retryShopifyPending } = await import("./shopifySync"); const r = await retryShopifyPending(); sent += r.sent; } catch (err) { console.error("[shopify] retry failed", err.message); }
  return { checked: rows.length, sent };
}
