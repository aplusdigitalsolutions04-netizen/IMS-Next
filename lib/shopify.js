import crypto, { randomUUID } from "crypto";
import { mysqlPool } from "./db";
import { ApiError } from "./auth";
import { createNotification } from "./notifications";
import { ensureShopifyTables } from "./shopifyMigration";

// ---- helpers ---------------------------------------------------------------------------------------------------------------
export const newApiKey = () => `ims_shp_${crypto.randomBytes(24).toString("hex")}`;
export const cleanDomain = (d) => String(d || "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");

const str = (v, max) => (v === undefined || v === null || v === "" ? null : String(v).slice(0, max));
const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : null; };
const sameSecret = (a, b) => {
  const x = Buffer.from(String(a || ""));
  const y = Buffer.from(String(b || ""));
  return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y);
};
export function validHmac(rawBody, secret, header) {
  if (!secret || !header) return false;
  const digest = crypto.createHmac("sha256", secret).update(rawBody, "utf8").digest("base64");
  return sameSecret(digest, header);
}
const toDate = (v) => { const d = v ? new Date(v) : null; return d && !isNaN(d) ? d : null; };

// ---- payload normalising: accepts our own JSON format AND Shopify's raw webhook format -------------------------------------
function addr(a) {
  if (!a || typeof a !== "object") return null;
  return {
    name: str(a.name || [a.first_name, a.last_name].filter(Boolean).join(" "), 255),
    address1: str(a.address1, 255), address2: str(a.address2, 255), city: str(a.city, 100),
    state: str(a.state ?? a.province, 100), pincode: str(a.pincode ?? a.zip, 20), phone: str(a.phone, 40), country: str(a.country, 60),
  };
}

export function normalizeOrder(body, headers = {}) {
  const raw = Array.isArray(body.line_items);
  const topic = String(headers.topic || "").toLowerCase();
  let event = String(body.event || "").toLowerCase();
  if (!event && topic) event = topic.includes("cancel") ? "order.cancelled" : topic.includes("update") ? "order.updated" : "order.created";
  if (!event) event = "order.created";
  if (raw && body.cancelled_at) event = "order.cancelled";

  const shopDomain = cleanDomain(body.shopDomain || headers.shopDomain);
  if (raw) {
    const c = body.customer || {};
    const gateways = (body.payment_gateway_names || []).join(" ") || body.gateway || "";
    const cod = /cod|cash on delivery/i.test(gateways);
    return {
      event, shopDomain,
      shopifyOrderId: str(body.id ?? body.admin_graphql_api_id, 40),
      orderNumber: str(body.name || (body.order_number ? `#${body.order_number}` : ""), 40),
      createdAt: toDate(body.created_at),
      financialStatus: str(body.financial_status, 40),
      paymentMethod: cod ? "cod" : (body.financial_status === "paid" ? "prepaid" : str(gateways, 40)),
      totalPrice: num(body.total_price), currency: str(body.currency, 8),
      customer: {
        name: str([c.first_name, c.last_name].filter(Boolean).join(" ") || body.shipping_address?.name, 255),
        phone: str(c.phone || body.phone || body.shipping_address?.phone, 40),
        email: str(c.email || body.email, 255),
      },
      shippingAddress: addr(body.shipping_address), billingAddress: addr(body.billing_address),
      items: (body.line_items || []).map((i) => ({ sku: str(i.sku, 128), title: str(i.title || i.name, 512), quantity: Number(i.quantity) || 1, price: num(i.price), variantId: str(i.variant_id, 40), gstRate: null })),
      note: str(body.note, 5000), tags: str(body.tags, 512),
      // Shopify's own shipments of the order (tracking added on Shopify): the latest one that is not cancelled
      fulfillment: (() => {
        const f = (Array.isArray(body.fulfillments) ? body.fulfillments : []).filter((x) => x && !["cancelled", "error", "failure"].includes(String(x.status || "").toLowerCase()))
          .sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0))[0];
        if (!f) return null;
        const number = str(f.tracking_number || (Array.isArray(f.tracking_numbers) ? f.tracking_numbers[0] : ""), 100);
        return { id: str(f.id, 40), number, courier: str(f.tracking_company, 100), shipStatus: str(f.shipment_status, 40), at: toDate(f.created_at) };
      })(),
    };
  }
  const c = body.customer || {};
  // The Shopify app sends cancelledAt on an update once the order is cancelled: treat it as a cancel.
  if (body.cancelledAt) event = "order.cancelled";
  return {
    event, shopDomain,
    shopifyOrderId: str(body.shopifyOrderId, 40),
    orderNumber: str(body.orderNumber, 40),
    createdAt: toDate(body.createdAt),
    financialStatus: str(body.financialStatus, 40), paymentMethod: str(body.paymentMethod, 40),
    totalPrice: num(body.totalPrice), currency: str(body.currency, 8),
    customer: { name: str(c.name, 255), phone: str(c.phone, 40), email: str(c.email, 255) },
    shippingAddress: addr(body.shippingAddress), billingAddress: addr(body.billingAddress),
    items: (Array.isArray(body.items) ? body.items : []).map((i) => ({ sku: str(i.sku, 128), title: str(i.title, 512), quantity: Number(i.quantity) || 1, price: num(i.price), variantId: str(i.variantId, 40), gstRate: num(i.gstRate) })),
    note: str(body.note, 5000), tags: Array.isArray(body.tags) ? str(body.tags.join(", "), 512) : str(body.tags, 512),
  };
}

// ---- who is calling: the store's API key, or Shopify's own HMAC signature ---------------------------------------------------
export async function authenticateStore({ shopDomain, apiKey, hmac, rawBody }) {
  await ensureShopifyTables();
  const domain = cleanDomain(shopDomain);
  if (!domain) throw new ApiError(400, "shopDomain is required (or the X-Shopify-Shop-Domain header).");
  const [rows] = await mysqlPool.query("SELECT * FROM shopify_stores WHERE shopDomain = ? LIMIT 1", [domain]);
  const store = rows[0];
  const ok = store && ((apiKey && sameSecret(apiKey, store.apiKey)) || validHmac(rawBody, store.webhookSecret, hmac));
  if (!ok) throw new ApiError(401, "Unknown store or invalid API key / signature.");
  if (!store.isActive) throw new ApiError(403, "This Shopify store is switched off in IMS.");
  return store;
}

// ---- ingest: create / update / cancel in the inbox --------------------------------------------------------------------------
export async function ingestOrder(store, o, { silent = false } = {}) {
  if (!o.shopifyOrderId) throw new ApiError(400, "shopifyOrderId is required.");
  if (o.event !== "order.cancelled" && !o.items.length) throw new ApiError(400, "items is required (at least one line).");
  const [existingRows] = await mysqlPool.query("SELECT guid, status, orderNumber, trackingId, stockOutId, imsOrderGuid, shippingAddress, customerPhone, items, addrAlert, pendingPush FROM shopify_orders WHERE storeGuid = ? AND shopifyOrderId = ? LIMIT 1", [store.guid, o.shopifyOrderId]);
  const existing = existingRows[0];
  const label = o.orderNumber || existing?.orderNumber || `#${o.shopifyOrderId}`;
  const notifyBase = { targetEditFlag: "allow_create_order", companyGuid: store.companyGuid, link: "/shopifyOrders" };

  if (o.event === "order.cancelled") {
    if (!existing) return { result: "ignored", reason: "order not in IMS" };
    if (existing.status === "Cancelled") return { result: "duplicate", guid: existing.guid };
    const wasNew = existing.status === "New";
    if (existing.status === "Delivered") return { result: "ignored", reason: "already delivered" };
    // An order worked inside the Shopify module: a booked shipment is not cancelled by itself (the parcel may be moving), so a person is told;
    // without a shipment the Stock Out is put back and the order is cancelled.
    if (!existing.imsOrderGuid && existing.trackingId) {
      await mysqlPool.query("UPDATE shopify_orders SET rejectReason = ?, financialStatus = COALESCE(?, financialStatus) WHERE guid = ?", ["Cancelled on Shopify, but a shipment is booked: cancel the shipment first, then cancel this order.", o.financialStatus, existing.guid]);
      await createNotification(mysqlPool, { ...notifyBase, title: "Shopify Order Cancelled - shipment booked", message: `Shopify order ${label} was cancelled on Shopify but its shipment (${existing.trackingId}) is already booked. Cancel the shipment, then the order.`, type: "warning", priority: "high" });
      return { result: "cancel-needs-attention", guid: existing.guid };
    }
    if (!existing.imsOrderGuid && existing.stockOutId) {
      const { withTx } = await import("./ecom/service");
      const { reverseOrderStockOut } = await import("./shopifyModule");
      await withTx((conn) => reverseOrderStockOut(conn, { companyId: store.companyGuid, username: "Shopify" }, { ...existing, orderNumber: existing.orderNumber, shopifyOrderId: o.shopifyOrderId }));
    }
    await mysqlPool.query("UPDATE shopify_orders SET status = 'Cancelled', rejectReason = COALESCE(rejectReason, 'Cancelled on Shopify'), financialStatus = COALESCE(?, financialStatus) WHERE guid = ?", [o.financialStatus, existing.guid]);
    await createNotification(mysqlPool, {
      ...notifyBase, title: "Shopify Order Cancelled",
      message: `Shopify order ${label} was cancelled on Shopify${wasNew ? "." : ", but it was already accepted in IMS: please check it."}`,
      type: "warning", priority: wasNew ? "low" : "high",
    });
    return { result: "cancelled", guid: existing.guid };
  }

  const cols = {
    orderNumber: o.orderNumber, financialStatus: o.financialStatus, paymentMethod: o.paymentMethod, totalPrice: o.totalPrice, currency: o.currency,
    customerName: o.customer.name, customerPhone: o.customer.phone, customerEmail: o.customer.email,
    shippingAddress: o.shippingAddress ? JSON.stringify(o.shippingAddress) : null,
    billingAddress: o.billingAddress ? JSON.stringify(o.billingAddress) : null,
    items: JSON.stringify(o.items), note: o.note, tags: o.tags, shopifyCreatedAt: o.createdAt,
  };
  // what Shopify says about the shipment is kept on the order whatever its status (the Accepted order takes the tracking over, see adoptShopifyShipment)
  const fulfil = o.fulfillment ? { shopifyTracking: o.fulfillment.number || null, shopifyCourier: o.fulfillment.courier || null, shopifyShipStatus: o.fulfillment.shipStatus || null, shopifyFulfilledAt: o.fulfillment.at || null, shopifyFulfillmentId: o.fulfillment.id || null } : null;

  if (existing) {
    if (fulfil) {
      await mysqlPool.query("UPDATE shopify_orders SET shopifyTracking = ?, shopifyCourier = ?, shopifyShipStatus = ?, shopifyFulfilledAt = ?, shopifyFulfillmentId = COALESCE(shopifyFulfillmentId, ?) WHERE guid = ?",
        [fulfil.shopifyTracking, fulfil.shopifyCourier, fulfil.shopifyShipStatus, fulfil.shopifyFulfilledAt, fulfil.shopifyFulfillmentId, existing.guid]);
      try { const { adoptShopifyShipment } = await import("./shopifySync"); await adoptShopifyShipment(existing.guid); } catch (err) { console.error("[shopify] adopt shipment failed:", err.message); }
    }
    // Re-sent order (Shopify retries, or an "updated" event): refresh details while it is still waiting; an accepted order keeps its IMS copy.
    if (existing.status === "New") {
      const keys = Object.keys(cols);
      await mysqlPool.query(`UPDATE shopify_orders SET ${keys.map((k) => `${k} = ?`).join(", ")} WHERE guid = ?`, [...keys.map((k) => cols[k]), existing.guid]);
    } else {
      await mysqlPool.query("UPDATE shopify_orders SET financialStatus = COALESCE(?, financialStatus) WHERE guid = ?", [o.financialStatus, existing.guid]);
      // an accepted order: a changed delivery address / mobile on Shopify is taken over while no shipment is booked; otherwise a person is told
      const parse = (v) => { if (!v) return null; if (typeof v === "object") return v; try { return JSON.parse(v); } catch { return null; } };
      const key = (a) => ["name", "address1", "address2", "city", "state", "pincode"].map((k) => String(a?.[k] ?? "").trim().toLowerCase()).join("|");
      const oldAddr = parse(existing.shippingAddress);
      const addrChanged = o.shippingAddress && key(o.shippingAddress) !== key(oldAddr);
      const phoneChanged = o.customer?.phone && String(o.customer.phone).replace(/\D/g, "").slice(-10) !== String(existing.customerPhone || "").replace(/\D/g, "").slice(-10);
      // a change made in IMS that Shopify has not taken yet is never overwritten by Shopify's older copy
      if ((addrChanged || phoneChanged) && ["Accepted", "Dispatched"].includes(existing.status) && existing.pendingPush !== "address") {
        if (!existing.trackingId && !existing.imsOrderGuid) {
          await mysqlPool.query("UPDATE shopify_orders SET shippingAddress = COALESCE(?, shippingAddress), customerPhone = COALESCE(?, customerPhone), customerName = COALESCE(?, customerName) WHERE guid = ?",
            [o.shippingAddress ? JSON.stringify(o.shippingAddress) : null, o.customer?.phone || null, o.customer?.name || null, existing.guid]);
          await createNotification(mysqlPool, { ...notifyBase, title: "Shopify order address changed", message: `The customer changed the delivery address / mobile of Shopify order ${label} on Shopify. IMS has the new details.`, type: "info", priority: "medium" });
        } else if (existing.addrAlert !== `${key(o.shippingAddress)}|${o.customer?.phone || ""}`.slice(0, 480)) {
          // told once per change (not at every refresh)
          await mysqlPool.query("UPDATE shopify_orders SET addrAlert = ? WHERE guid = ?", [`${key(o.shippingAddress)}|${o.customer?.phone || ""}`.slice(0, 480), existing.guid]);
          await createNotification(mysqlPool, { ...notifyBase, title: "Shopify order address changed", message: `The delivery address / mobile of Shopify order ${label} was changed on Shopify, but its ${existing.trackingId ? "shipment is already booked" : "IMS order already exists"}. Please check it.`, type: "warning", priority: "high" });
        }
      }
    }
    return { result: o.event === "order.created" ? "duplicate" : "updated", guid: existing.guid };
  }

  const guid = randomUUID();
  const all = { ...cols, ...(fulfil || {}) };
  const keys = ["guid", "companyGuid", "storeGuid", "shopifyOrderId", ...Object.keys(all)];
  const vals = [guid, store.companyGuid, store.guid, o.shopifyOrderId, ...Object.values(all)];
  try {
    await mysqlPool.query(`INSERT INTO shopify_orders (${keys.join(",")}) VALUES (${keys.map(() => "?").join(",")})`, vals);
  } catch (err) {
    if (err.code === "ER_DUP_ENTRY") return { result: "duplicate" }; // two deliveries of the same order at once
    throw err;
  }
  await mysqlPool.query("UPDATE shopify_stores SET lastOrderAt = NOW() WHERE guid = ?", [store.guid]);
  const total = o.totalPrice != null ? ` - ${o.currency || "INR"} ${o.totalPrice}` : "";
  if (silent) return { result: "created", guid }; // a bulk fetch of old orders sends one summary notification instead
  await createNotification(mysqlPool, {
    ...notifyBase, title: "New Shopify Order",
    message: `Shopify order ${label}${o.customer.name ? ` from ${o.customer.name}` : ""}${total} is waiting in the Shopify inbox.`,
    type: "info", priority: "high",
  });
  return { result: "created", guid };
}
