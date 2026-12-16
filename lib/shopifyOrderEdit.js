import { mysqlPool } from "./db";
import { ApiError } from "./auth";
import { ensureShopifyTables } from "./shopifyMigration";
import { shopify } from "./shopifyFulfil";
import { recordOrderEvent } from "./orderEvents";
import { broadcastRealtimeEvent } from "./realtimeEvents";
import { withTx } from "./ecom/service";
import { reverseOrderStockOut } from "./shopifyModule";
import { isManualOrder } from "./shopifyManual";

// Things a person does to a Shopify order from inside IMS:
//   - cancelShopifyOrder: cancel it in IMS (and, if asked, on Shopify too). An accepted order's IMS order is cancelled as well.
//   - updateOrderContact: change the delivery address / mobile number. Saved in IMS (and in the IMS order once accepted) and sent to Shopify.
// Changing the quantity or the product of a line happens only when the order is accepted (shopifyAccept.js) and never goes to Shopify.
// Sending something to Shopify needs the store's Admin API token (Shopify Stores page): cancel needs write_orders, an address change needs write_orders.

const parse = (v) => { if (!v) return null; if (typeof v === "object") return v; try { return JSON.parse(v); } catch { return null; } };
const clean = (v, n) => String(v ?? "").trim().slice(0, n);
const addressText = (a) => (a ? [a.name, a.address1, a.address2, a.city, a.state, a.pincode, a.phone].filter(Boolean).join(", ") : null);

async function loadOrder(guid, companyGuid) {
  await ensureShopifyTables();
  const [[row]] = await mysqlPool.query(
    `SELECT so.*, s.shopDomain, s.accessToken, s.clientId, s.clientSecret, s.tokenExpiresAt, s.isActive AS storeActive,
            o.status AS imsStatus, ol.trackingId AS imsTrackingId, ol.logisticsStatus
     FROM shopify_orders so
     LEFT JOIN shopify_stores s ON s.guid = so.storeGuid
     LEFT JOIN orders o ON o.guid = so.imsOrderGuid
     LEFT JOIN order_logistics ol ON ol.orderGuid = so.imsOrderGuid
     WHERE so.guid = ? AND so.companyGuid = ?`, [guid, companyGuid]);
  if (!row) throw new ApiError(404, "Order not found.");
  return row;
}
const canPush = (row) => !isManualOrder(row) && !!((row.accessToken || (row.clientId && row.clientSecret)) && row.storeActive);
const storeOf = (row) => ({ guid: row.storeGuid, shopDomain: row.shopDomain, accessToken: row.accessToken, clientId: row.clientId, clientSecret: row.clientSecret, tokenExpiresAt: row.tokenExpiresAt });

export async function cancelShopifyOrder(user, guid, { reason, alsoShopify }) {
  const row = await loadOrder(guid, user.companyId);
  if (!["New", "Accepted", "Dispatched"].includes(row.status)) throw new ApiError(400, `Only a New, Accepted or Dispatched order can be cancelled (this one is ${row.status}).`);
  if (row.trackingId && !row.imsOrderGuid) throw new ApiError(400, `A shipment is booked for this order (${row.courierPartner || "courier"} ${row.trackingId}). Cancel the shipment first, then cancel the order.`);
  const why = clean(reason, 250) || "Cancelled in IMS";
  const actor = user.username || user.fullName || null;

  if (row.status === "Accepted" && row.imsOrderGuid) {
    const gone = ["Delivered", "Completed", "RTO"].includes(String(row.logisticsStatus || ""));
    if (gone || row.fulfilledTracking) throw new ApiError(400, "This order is already dispatched or delivered, so it cannot be cancelled here. Use the return / cancellation flow in Order Processing.");
  }

  let shopifyDone = false;
  if (alsoShopify && !isManualOrder(row)) {
    if (!canPush(row)) throw new ApiError(400, "This store has no Shopify Admin API access (token, or Client ID + secret), so the order cannot be cancelled on Shopify. Cancel it only in IMS, or add the token on the Shopify Stores page.");
    try {
      // email: false = Shopify does not mail the customer; no refund is made here (do that in Shopify if the customer paid)
      await shopify(storeOf(row), `/orders/${row.shopifyOrderId}/cancel.json`, { method: "POST", body: JSON.stringify({ reason: "other", email: false, restock: false }) });
      shopifyDone = true;
    } catch (err) {
      throw new ApiError(502, `Shopify did not cancel the order, so nothing was changed in IMS: ${err.message}. You can cancel it only in IMS by switching the Shopify option off.`);
    }
  }

  if (row.status === "Accepted" && row.imsOrderGuid) {
    const [[o]] = await mysqlPool.query("SELECT guid FROM orders WHERE guid = ? AND companyGuid = ?", [row.imsOrderGuid, user.companyId]);
    if (o) {
      await mysqlPool.query("UPDATE inventorystockinserial SET serialStatus = 'Available' WHERE companyGuid = ? AND guid IN (SELECT serialNumberGuid FROM order_items WHERE orderGuid = ? AND serialNumberGuid IS NOT NULL)", [user.companyId, o.guid]);
      await mysqlPool.query("UPDATE orders SET status = 'Order Cancelled', isDeleted = 1, cancellationReason = ?, cancelledBy = ?, cancelledAt = NOW() WHERE guid = ? AND companyGuid = ?", [why, actor, o.guid, user.companyId]);
      recordOrderEvent({ companyGuid: user.companyId, orderGuid: o.guid, actor, type: "cancelled", title: "Order cancelled", detail: `Cancelled from the Shopify order. ${why}` });
      broadcastRealtimeEvent(user.companyId, "orders");
    }
  }
  // the stock taken out for this order goes back (stock, purchase batches and serial numbers)
  if (row.stockOutId) await withTx((conn) => reverseOrderStockOut(conn, user, row));
  await mysqlPool.query("UPDATE shopify_orders SET status = 'Cancelled', rejectReason = ?, actedBy = ?, actedAt = NOW() WHERE guid = ?", [why, actor, guid]);
  return { shopifyCancelled: shopifyDone };
}

export async function updateOrderContact(user, guid, { phone, shipping, pushToShopify }) {
  const row = await loadOrder(guid, user.companyId);
  if (!["New", "Accepted"].includes(row.status)) throw new ApiError(400, `The address of a ${row.status} order cannot be changed.`);
  if (row.trackingId) throw new ApiError(400, "A shipment is already booked with this address. Cancel the shipment first, then change the address.");

  const cur = parse(row.shippingAddress) || {};
  const s = shipping || {};
  const next = {
    ...cur,
    name: clean(s.name ?? cur.name, 255), address1: clean(s.address1 ?? cur.address1, 255), address2: clean(s.address2 ?? cur.address2, 255),
    city: clean(s.city ?? cur.city, 100), state: clean(s.state ?? cur.state, 100), pincode: clean(s.pincode ?? cur.pincode, 20),
  };
  const newPhone = clean(phone ?? row.customerPhone, 40);
  if (newPhone && !/^\+?[0-9][0-9 \-]{7,18}$/.test(newPhone)) throw new ApiError(400, "Enter a valid mobile number (digits only, with an optional + at the start).");
  if (next.pincode && !/^[0-9A-Za-z\- ]{4,10}$/.test(next.pincode)) throw new ApiError(400, "Enter a valid pincode.");
  if (!next.address1) throw new ApiError(400, "The address cannot be empty.");
  next.phone = newPhone || next.phone || "";

  await mysqlPool.query("UPDATE shopify_orders SET shippingAddress = ?, customerPhone = ? WHERE guid = ?", [JSON.stringify(next), newPhone || null, guid]);

  if (row.status === "Accepted" && row.imsOrderGuid) {
    const bill = parse(row.billingAddress);
    await mysqlPool.query(
      "UPDATE orders SET shippingAddress = ?, contactNumber = ?, address = IF(?, address, ?), buyerAddress = IF(?, buyerAddress, ?) WHERE guid = ? AND companyGuid = ?",
      [addressText(next), newPhone || null, bill ? 1 : 0, addressText(next), bill ? 1 : 0, addressText(next), row.imsOrderGuid, user.companyId]
    );
    recordOrderEvent({ companyGuid: user.companyId, orderGuid: row.imsOrderGuid, actor: user.username || user.fullName, type: "edited", title: "Delivery address / mobile changed", detail: `Changed from the Shopify order: ${addressText(next)}` });
  }

  let shopifyResult = "not-asked";
  let shopifyMessage = null;
  if (pushToShopify && !isManualOrder(row)) {
    if (!canPush(row)) { shopifyResult = "no-token"; shopifyMessage = "Saved in IMS. This store has no Shopify Admin API token, so Shopify was not updated."; }
    else {
      const r = await pushContact(row, next, newPhone);
      shopifyResult = r.ok ? "updated" : "failed";
      if (!r.ok) shopifyMessage = `Saved in IMS, but Shopify did not accept the change: ${r.error}. IMS will send it again by itself, or press Sync with Shopify on the order.`;
    }
  }
  return { shipping: next, phone: newPhone, shopify: shopifyResult, shopifyMessage };
}

// Sends the delivery address / mobile to Shopify. A failure is remembered on the order (pendingPush) so it is sent again later.
async function pushContact(row, next, newPhone) {
  try {
    await shopify(storeOf(row), `/orders/${row.shopifyOrderId}.json`, {
      method: "PUT",
      body: JSON.stringify({ order: { id: Number(row.shopifyOrderId), ...(newPhone ? { phone: newPhone } : {}), shipping_address: {
        name: next.name, address1: next.address1, address2: next.address2 || "", city: next.city, province: next.state, zip: next.pincode,
        country: next.country || "India", phone: next.phone || "",
      } } }),
    });
    await mysqlPool.query("UPDATE shopify_orders SET pendingPush = IF(pendingPush = 'address', NULL, pendingPush), syncError = IF(pendingPush = 'address', NULL, syncError) WHERE guid = ?", [row.guid]);
    return { ok: true };
  } catch (err) {
    await mysqlPool.query("UPDATE shopify_orders SET pendingPush = 'address', syncError = ? WHERE guid = ?", [`Address / mobile not sent to Shopify: ${String(err.message).slice(0, 380)}`, row.guid]);
    return { ok: false, error: err.message };
  }
}

/** Sends the order's CURRENT IMS address / mobile to Shopify again (a change that did not go before). */
export async function resendContact(guid, companyGuid) {
  const row = await loadOrder(guid, companyGuid);
  if (isManualOrder(row) || !canPush(row)) return { ok: false, skipped: true };
  const next = parse(row.shippingAddress) || {};
  return pushContact(row, next, row.customerPhone || "");
}
