import { mysqlPool } from "./db";
import { ApiError } from "./auth";
import { ensureShopifyTables } from "./shopifyMigration";
import { shopify, pushTrackingForOrder, pushDeliveryEvent } from "./shopifyFulfil";
import { ingestOrder, normalizeOrder } from "./shopify";
import { resendContact } from "./shopifyOrderEdit";
import { isManualOrder } from "./shopifyManual";

// When a change did not reach the other side (Shopify was down, the token had expired, the network dropped ...):
//   - IMS -> Shopify: the failed change is remembered on the order (pendingPush / syncError / fulfillError) and sent again by itself every few
//     minutes; "Sync with Shopify" on the order does it at once.
//   - Shopify -> IMS: IMS asks Shopify for changes every 5 minutes (shopifyPoll.js) and only moves its "last looked" time forward when that
//     worked, so a missed change is picked up next time; "Sync with Shopify" on the order pulls that one order now, and "Check Shopify for
//     changes" on the orders page looks back over the last days.
const desiredEvent = (o) => (o.status === "Delivered" ? "delivered" : /out for delivery/i.test(o.shipmentStatus || "") ? "out_for_delivery" : o.status === "Dispatched" && /transit|picked|dispatched|reached|arrived|shipped/i.test(o.shipmentStatus || "") ? "in_transit" : "");

async function loadStoreRow(guid, companyGuid) {
  await ensureShopifyTables();
  const [[o]] = await mysqlPool.query(
    `SELECT so.*, s.guid AS storeGuidX, s.shopDomain, s.accessToken, s.clientId, s.clientSecret, s.tokenExpiresAt, s.isActive AS storeActive, s.companyGuid AS storeCompany
     FROM shopify_orders so JOIN shopify_stores s ON s.guid = so.storeGuid WHERE so.guid = ? ${companyGuid ? "AND so.companyGuid = ?" : ""}`, companyGuid ? [guid, companyGuid] : [guid]);
  if (!o) throw new ApiError(404, "Order not found.");
  return o;
}

/** Makes one order agree with Shopify: sends what did not go, then reads Shopify's latest. Returns { sent: [...], pulled, issues: [...] } */
export async function syncOrderWithShopify(user, guid) {
  const o = await loadStoreRow(guid, user.companyId);
  if (isManualOrder(o)) throw new ApiError(400, "This order was typed in by hand: it is not on Shopify, so there is nothing to sync.");
  if (!(o.accessToken || (o.clientId && o.clientSecret)) || !o.storeActive) throw new ApiError(400, "This store has no Shopify Admin API access, so IMS cannot talk to Shopify. Connect it on the Shopify Stores page.");
  const store = { guid: o.storeGuid, companyGuid: o.storeCompany, shopDomain: o.shopDomain, accessToken: o.accessToken, clientId: o.clientId, clientSecret: o.clientSecret, tokenExpiresAt: o.tokenExpiresAt };
  const out = { sent: [], pulled: null, issues: [] };

  // 1) IMS -> Shopify first (so the older Shopify copy does not overwrite a newer IMS change when it is read below)
  if (o.pendingPush === "address") {
    const r = await resendContact(guid, user.companyId);
    if (r.ok) out.sent.push("address / mobile"); else if (!r.skipped) out.issues.push(`Address / mobile: ${r.error}`);
  }
  if (["Dispatched", "Delivered"].includes(o.status) && o.trackingId && o.fulfilledTracking !== o.trackingId) {
    await mysqlPool.query("UPDATE shopify_orders SET fulfillTries = 0 WHERE guid = ?", [guid]);
    const r = await pushTrackingForOrder(guid);
    if (r.result === "sent" || r.result === "already") out.sent.push("tracking number"); else if (r.result === "error") out.issues.push(`Tracking: ${r.message}`);
  }
  const [[fresh]] = await mysqlPool.query("SELECT status, shipmentStatus, lastShopifyEvent, fulfilledTracking FROM shopify_orders WHERE guid = ?", [guid]);
  const ev = desiredEvent(fresh);
  if (ev && fresh.fulfilledTracking && fresh.lastShopifyEvent !== ev) {
    const r = await pushDeliveryEvent(guid, ev);
    if (r.result === "sent") out.sent.push(`delivery status (${ev.replace(/_/g, " ")})`); else if (r.result === "error") out.issues.push(`Delivery status: ${r.message}`);
  }

  // 2) Shopify -> IMS: read this order as Shopify has it now and apply it like a webhook would
  try {
    const json = await shopify(store, `/orders/${o.shopifyOrderId}.json`);
    if (json?.order) {
      const n = normalizeOrder(json.order, { shopDomain: o.shopDomain, topic: json.order.cancelled_at ? "orders/cancelled" : "orders/updated" });
      const r = await ingestOrder(store, n, { silent: true });
      out.pulled = r.result;
    }
  } catch (err) { out.issues.push(`Reading Shopify: ${err.message}`); }

  const [[after]] = await mysqlPool.query("SELECT pendingPush FROM shopify_orders WHERE guid = ?", [guid]);
  if (!out.issues.length && after.pendingPush !== "address") await mysqlPool.query("UPDATE shopify_orders SET syncError = NULL WHERE guid = ?", [guid]);
  else if (out.issues.length) await mysqlPool.query("UPDATE shopify_orders SET syncError = ? WHERE guid = ?", [out.issues.join(" | ").slice(0, 480), guid]);
  return out;
}

/** The timer: everything that did not reach Shopify is sent again (a few at a time; an order that keeps failing is tried every ~5 minutes). */
export async function retryShopifyPending() {
  await ensureShopifyTables();
  const [rows] = await mysqlPool.query(
    `SELECT guid, companyGuid, pendingPush, status, shipmentStatus, lastShopifyEvent, fulfilledTracking FROM shopify_orders
     WHERE shopifyOrderId NOT LIKE 'M-%' AND updatedAt < NOW() - INTERVAL 5 MINUTE AND (
        pendingPush = 'address'
        OR (fulfilledTracking IS NOT NULL AND status IN ('Dispatched', 'Delivered') AND (lastShopifyEvent IS NULL OR lastShopifyEvent <> IF(status = 'Delivered', 'delivered', lastShopifyEvent))))
     ORDER BY updatedAt ASC LIMIT 25`);
  let sent = 0;
  for (const r of rows) {
    try {
      if (r.pendingPush === "address") { const x = await resendContact(r.guid, r.companyGuid); if (x.ok) sent += 1; }
      const ev = desiredEvent(r);
      if (ev && r.fulfilledTracking && r.lastShopifyEvent !== ev) { const x = await pushDeliveryEvent(r.guid, ev); if (x.result === "sent") sent += 1; }
    } catch (err) { console.error("[shopify-retry]", r.guid, err.message); }
  }
  return { checked: rows.length, sent };
}

/**
 * Someone shipped the order on Shopify (courier + tracking number put there). The Accepted order of the Shopify module takes it as its shipment, so it
 * is not booked twice, the tracking is not sent back to Shopify again, and the order moves on: Dispatched once the stock is out, Delivered when Shopify
 * says the parcel is delivered. An order that is still New keeps the information (it is taken over when the order is accepted).
 */
export async function adoptShopifyShipment(guid) {
  await ensureShopifyTables();
  const [[o]] = await mysqlPool.query("SELECT guid, status, imsLines, imsOrderGuid, trackingId, stockOutId, shopifyTracking, shopifyCourier, shopifyShipStatus FROM shopify_orders WHERE guid = ?", [guid]);
  if (!o || !o.shopifyTracking || o.imsOrderGuid || !o.imsLines) return { result: "skipped" };
  if (!["Accepted", "Dispatched"].includes(o.status)) return { result: "skipped" };
  const ours = /delhivery|india\s*post/i.test(String(o.shopifyCourier || ""));
  if (!o.trackingId) {
    await mysqlPool.query(
      "UPDATE shopify_orders SET courierPartner = ?, trackingId = ?, shipmentBookedAt = NOW(), shipmentBookedBy = 'Shopify', shipmentStatus = COALESCE(?, 'Booked'), fulfilledTracking = ?, fulfilledAt = NOW(), fulfillError = NULL WHERE guid = ?",
      [o.shopifyCourier || "Shopify", o.shopifyTracking, o.shopifyShipStatus ? String(o.shopifyShipStatus).replace(/_/g, " ") : null, o.shopifyTracking, guid]);
    await mysqlPool.query("UPDATE shopify_orders SET status = 'Dispatched' WHERE guid = ? AND status = 'Accepted' AND stockOutId IS NOT NULL", [guid]);
  } else if (o.trackingId === o.shopifyTracking && o.shopifyShipStatus) {
    // a courier IMS does not track itself: Shopify's word is the shipment status; for Delhivery / India Post IMS tracks the parcel itself
    await mysqlPool.query(`UPDATE shopify_orders SET shipmentStatus = ? WHERE guid = ? ${ours ? "AND (shipmentStatus IS NULL OR shipmentStatus = 'Booked')" : ""}`, [String(o.shopifyShipStatus).replace(/_/g, " "), guid]);
  }
  // delivered according to Shopify: closes the order when the courier is one IMS does not track itself (Delhivery / India Post are tracked by IMS)
  if (String(o.shopifyShipStatus || "").toLowerCase() === "delivered" && !ours) {
    await mysqlPool.query("UPDATE shopify_orders SET status = 'Delivered', deliveredAt = COALESCE(deliveredAt, NOW()) WHERE guid = ? AND status IN ('Accepted', 'Dispatched') AND stockOutId IS NOT NULL", [guid]);
  }
  return { result: "adopted" };
}
