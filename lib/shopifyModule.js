import { mysqlPool } from "./db";
import { ApiError } from "./auth";
import { ensureShopifyTables } from "./shopifyMigration";
import { withTx } from "./ecom/service";
import { prepareStockOut, postStockOut, reverseStockOut } from "./stockOutPosting";
import { createB2CShipment, delhiveryRequest, fetchB2CLabelPdf } from "./delhivery";
import { assertNotAlreadyAtDelhivery } from "./shipmentGuard";
import { recordShipmentAccount, useShipmentAccount as pickShipmentAccount } from "./courierShipmentAccounts";
import { nextStatusFrom } from "./delhiverySync";
import { quoteService, QUOTE_LABELS } from "./shippingQuote";
import { runAsCourierAccount } from "./courierContext";
import { listCourierAccounts } from "./courierSettings";
import { getConfig as getDelhiveryConfig } from "./delhivery";
import { getSetting, putSetting } from "./appSettings";
import { pushDeliveryEvent } from "./shopifyFulfil";
import { createShipment as createIndiaPostShipment, getShipment as getIndiaPostShipment, releaseShipment as releaseIndiaPostShipment, fetchLabelPdf as fetchIndiaPostLabel } from "./indiaPostBooking";
import { trackArticles } from "./indiaPost";
import { assertBalanceAllowed } from "./courierBalance";
import { broadcastRealtimeEvent } from "./realtimeEvents";

// The Shopify module: an accepted Shopify order is worked here, not in Order Processing.
//   Accepted  -> Stock Out (serial numbers picked) and Shipment (Delhivery booking, or a tracking number typed in)
//   Dispatched = stock is out AND a tracking number exists (tracking then goes back to Shopify by itself, see shopifyFulfil.js)
//   Delivered  = the courier says so (tracking refresh) .
const parse = (v) => { if (!v) return null; if (typeof v === "object") return v; try { return JSON.parse(v); } catch { return null; } };
const bad = (status, message) => new ApiError(status, message);
const actorOf = (user) => user.username || user.fullName || "System";

async function loadOrder(guid, companyGuid, conn = mysqlPool, lock = false) {
  await ensureShopifyTables();
  const [[o]] = await conn.query(`SELECT * FROM shopify_orders WHERE guid = ? AND companyGuid = ? ${lock ? "FOR UPDATE" : ""}`, [guid, companyGuid]);
  if (!o) throw bad(404, "Order not found.");
  return o;
}
const linesOf = (o) => {
  const l = parse(o.imsLines);
  if (!Array.isArray(l) || !l.length) throw bad(400, "This order has no accepted lines. It was accepted before the Shopify module existed: finish it in Order Processing.");
  return l;
};
const refOf = (o) => String(o.orderNumber || o.shopifyOrderId).replace(/^#/, "");

// Dispatched as soon as both the Stock Out and a tracking number exist
async function settleStatus(conn, guid) {
  await conn.query("UPDATE shopify_orders SET status = 'Dispatched' WHERE guid = ? AND status = 'Accepted' AND stockOutId IS NOT NULL AND trackingId IS NOT NULL AND trackingId <> ''", [guid]);
}

/** Available serial numbers of a variant (for the picker). */
export async function availableSerials(companyGuid, variantId, q = "") {
  const like = `%${q}%`;
  const [rows] = await mysqlPool.query(
    `SELECT serialId, serialNumber FROM inventorystockinserial
     WHERE itemVariantId = ? AND companyGuid = ? AND isDeleted = 0 AND serialStatus = 'Available' ${q ? "AND serialNumber LIKE ?" : ""}
     ORDER BY serialNumber LIMIT 200`, q ? [variantId, companyGuid, like] : [variantId, companyGuid]);
  return rows;
}

/** picks: [{ idx, serialIds: [] }] - one entry per line that is serialized. Posts the Stock Out (serials become Dispatched). */
export async function stockOutOrder(user, guid, picks = []) {
  await prepareStockOut(); // DDL has to run before the transaction
  const actor = actorOf(user);
  const result = await withTx(async (conn) => {
    const o = await loadOrder(guid, user.companyId, conn, true);
    if (o.status !== "Accepted") throw bad(400, `Stock Out is done on an Accepted order (this one is ${o.status}).`);
    if (o.stockOutId) throw bad(409, "Stock is already out for this order.");
    const lines = linesOf(o);
    const items = []; const kept = [];
    for (const l of lines) {
      const pick = (picks || []).find((p) => Number(p.idx) === Number(l.idx));
      let serials = [];
      if (l.isSerialized) {
        const ids = [...new Set((pick?.serialIds || []).map(String))];
        if (ids.length !== Number(l.quantity)) throw bad(400, `Pick ${l.quantity} serial number(s) for "${l.itemName} - ${l.variantName}" (${ids.length} picked).`);
        const [rows] = await conn.query(
          "SELECT serialId, serialNumber FROM inventorystockinserial WHERE serialId IN (?) AND itemVariantId = ? AND companyGuid = ? AND isDeleted = 0 AND serialStatus = 'Available' FOR UPDATE",
          [ids, l.itemVariantId, user.companyId]);
        if (rows.length !== ids.length) throw bad(409, "One or more picked serial numbers are not available any more. Refresh and pick again.");
        serials = rows.map((r) => ({ stockInSerialId: r.serialId, serialNumber: r.serialNumber }));
      } else if (pick?.serialIds?.length) throw bad(400, `"${l.itemName}" is not serialized; no serial numbers are needed.`);
      items.push({ itemVariantId: l.itemVariantId, issueQty: Number(l.quantity), sellingPrice: Number(l.price) || 0, serials });
      kept.push({ idx: l.idx, variantId: l.itemVariantId, serials: serials.map((s) => s.serialNumber) });
    }
    // what the goods cost: the landing price of each picked serial, or (not serialized) the average landing / purchase rate of the item
    let cost = 0;
    for (const it of items) {
      if (it.serials.length) {
        const [rs] = await conn.query("SELECT s.serialId, COALESCE(NULLIF(s.landingPrice, 0), v.purchasePrice, 0) AS c FROM inventorystockinserial s LEFT JOIN inventoryitemvariant v ON v.itemVariantId = s.itemVariantId WHERE s.serialId IN (?)", [it.serials.map((x) => x.stockInSerialId)]);
        cost += rs.reduce((a, r) => a + Number(r.c || 0), 0);
      } else {
        const [[r]] = await conn.query(
          `SELECT COALESCE((SELECT NULLIF(AVG(ls.landingPrice), 0) FROM inventorystockinserial ls WHERE ls.itemVariantId = v.itemVariantId AND ls.isDeleted = 0 AND ls.landingPrice > 0),
                  NULLIF(st.avgPurchaseRate, 0), NULLIF(st.lastPurchaseRate, 0), v.purchasePrice, 0) AS c
           FROM inventoryitemvariant v LEFT JOIN inventoryvariantstock st ON st.itemVariantId = v.itemVariantId WHERE v.itemVariantId = ?`, [it.itemVariantId]);
        cost += Number(r?.c || 0) * it.issueQty;
      }
    }
    const { stockOutId } = await postStockOut(conn, {
      companyGuid: user.companyId, refNo: refOf(o), orderId: refOf(o), trackingId: o.trackingId || null, issueDate: null, issuedBy: actor,
      platformId: null, dispatchSerials: true, uniqueId: true, actor, movementNote: `Shopify order ${o.orderNumber || o.shopifyOrderId}`, items,
    });
    await conn.query("UPDATE shopify_orders SET stockOutId = ?, stockedOutAt = NOW(), stockedOutBy = ?, stockSerials = ?, costAmount = ? WHERE guid = ?", [stockOutId, actor, JSON.stringify(kept), Math.round(cost * 100) / 100, guid]);
    await settleStatus(conn, guid);
    return { stockOutId };
  });
  broadcastRealtimeEvent(user.companyId, "orders");
  return result;
}

/** Puts a Stock Out back (stock, purchase batches, serials) - used when the order is cancelled. */
export async function reverseOrderStockOut(conn, user, o) {
  if (!o.stockOutId) return;
  await reverseStockOut(conn, { companyGuid: user.companyId, stockOutId: o.stockOutId, actor: actorOf(user), note: `Shopify order ${o.orderNumber || o.shopifyOrderId} cancelled` });
  await conn.query("UPDATE shopify_orders SET stockOutId = NULL, stockedOutAt = NULL, stockedOutBy = NULL, stockSerials = NULL, costAmount = NULL WHERE guid = ?", [o.guid]);
}

const consigneeOf = (o) => {
  const a = parse(o.shippingAddress) || {};
  return {
    name: a.name || o.customerName || "", address: [a.address1, a.address2].filter(Boolean).join(", "),
    city: a.city || "", state: a.state || "", pincode: String(a.pincode || "").replace(/\D/g, ""), phone: String(o.customerPhone || a.phone || "").replace(/[^\d]/g, "").slice(-10),
  };
};

// Runs fn as one of the company's courier accounts (null = the company's default account / the shared settings), the same way Dispatch does with its
// "Delhivery account" dropdown. Each courier has its own account, so the two are chosen separately.
const inAccount = (user, accountGuid, fn) => runAsCourierAccount(user.companyId, accountGuid || null, fn);
const providerOf = (id) => (id.startsWith("indiapost") ? "indiapost" : "delhivery_b2c");
const pickupKey = (companyGuid) => `shopify_pickup_pincodes_${companyGuid}`;
const readPincodes = async (companyGuid) => { try { const m = JSON.parse(await getSetting(pickupKey(companyGuid), "{}")); return m && typeof m === "object" ? m : {}; } catch { return {}; } };

/** What the shipment form offers: the company's courier accounts, the pickup locations (warehouses) of the chosen Delhivery account, and the pincode
 *  remembered for each pickup location. Accounts are listed only when a company has some of its own (nothing to choose otherwise). */
export async function shipOptions(user, { delhiveryAccount } = {}) {
  const [dAcc, iAcc] = await Promise.all([listCourierAccounts(user.companyId, "delhivery_b2c"), listCourierAccounts(user.companyId, "indiapost")]);
  let cfg = null;
  try { cfg = await inAccount(user, delhiveryAccount, () => getDelhiveryConfig()); } catch { /* Delhivery is not set up */ }
  const locations = cfg ? [...new Set([cfg.pickupLocation, ...(cfg.pickupLocations || [])].filter(Boolean))] : [];
  return {
    delhivery: { accounts: dAcc, locations, defaultLocation: cfg?.pickupLocation || "", defaultPincode: /^\d{6}$/.test(cfg?.shipper?.pincode || "") ? cfg.shipper.pincode : "" },
    indiapost: { accounts: iAcc },
    pincodes: await readPincodes(user.companyId),
  };
}

/** The freight and delivery time of every courier for this order's pincode, weight and box size (before booking), from the chosen accounts and warehouse.
 *  A COD order also gets the Prepaid freight and the difference (the COD charge) of every courier that can tell it. */
export async function quoteShipment(user, guid, body = {}) {
  const o = await loadOrder(guid, user.companyId);
  const c = consigneeOf(o);
  if (c.pincode.length !== 6) throw bad(400, "The order has no 6-digit delivery pincode. Use Edit address / mobile first.");
  const weightGrams = Math.round(Number(body.weightGrams));
  if (!Number.isFinite(weightGrams) || weightGrams < 50) throw bad(400, "Enter the parcel weight in grams first.");
  const d = body.dimensions || {};
  const cod = String(o.paymentMethod || "").toLowerCase() === "cod";
  const total = Number(o.totalPrice) || 0;
  const acc = { delhivery: body.accounts?.delhivery || null, indiapost: body.accounts?.indiapost || null };
  const from = /^\d{6}$/.test(String(body.fromPincode || "")) ? String(body.fromPincode) : ""; // the warehouse's pincode (Delhivery's origin)
  const base = { pincode: c.pincode, weightGrams, boxCount: 1, l: Number(d.l) || 0, b: Number(d.b) || 0, h: Number(d.h) || 0, invoiceAmount: total };
  const one = (id, mode) => inAccount(user, providerOf(id) === "indiapost" ? acc.indiapost : acc.delhivery, () =>
    quoteService(id, { ...base, sourcePincode: id.startsWith("delhivery") ? from : "", paymentMode: mode, codAmount: mode === "COD" ? total : 0 }));
  const results = await Promise.all(Object.keys(QUOTE_LABELS).map(async (id) => {
    const main = await one(id, cod ? "COD" : "Prepaid").catch((e) => ({ ok: false, error: e.message }));
    const out = { id, label: QUOTE_LABELS[id], ...main };
    if (cod && id !== "delhivery_b2b") {
      const pre = await one(id, "Prepaid").catch(() => null);
      const fc = main.ok && main.freight != null ? Number(main.freight) : null;
      const fp = pre?.ok && pre.freight != null ? Number(pre.freight) : null;
      Object.assign(out, { freightCod: fc, freightPrepaid: fp, codCharge: fc != null && fp != null ? Math.round((fc - fp) * 100) / 100 : null });
      if (id.startsWith("indiapost")) out.codNote = "India Post's tariff has no COD line, so its COD charge is not in this figure.";
    }
    return out;
  }));
  return { pincode: c.pincode, paymentMode: cod ? "COD" : "Prepaid", results };
}

/** Books a shipment for the order. body: { service: "delhivery_b2c" | "indiapost_sp" | "indiapost_bp", weightGrams, dimensions: { l, b, h }, pickupLocation? } */
export async function bookShipment(user, guid, body = {}) {
  const o = await loadOrder(guid, user.companyId);
  if (!["Accepted", "Dispatched"].includes(o.status)) throw bad(400, `A shipment is booked for an Accepted order (this one is ${o.status}).`);
  if (o.trackingId) throw bad(409, `This order already has a shipment (${o.courierPartner || "courier"} ${o.trackingId}). Cancel it first to book again.`);
  const lines = linesOf(o);
  const c = consigneeOf(o);
  if (!c.name || !c.address || c.pincode.length !== 6 || c.phone.length !== 10) throw bad(400, "The delivery name, address, 6-digit pincode and 10-digit mobile are needed. Use Edit address / mobile on the order first.");
  const weightGrams = Math.round(Number(body.weightGrams));
  if (!Number.isFinite(weightGrams) || weightGrams < 50 || weightGrams > 100000) throw bad(400, "Enter the parcel weight in grams (50 to 100000).");
  const d = body.dimensions || {};
  const dim = (v) => (Number(v) > 0 ? Math.round(Number(v)) : undefined);
  const cod = String(o.paymentMethod || "").toLowerCase() === "cod";

  const service = String(body.service || "delhivery_b2c");
  const accD = body.accounts?.delhivery || null; const accI = body.accounts?.indiapost || null;
  const pickup = String(body.pickupLocation || "").trim() || undefined;
  const from = /^\d{6}$/.test(String(body.fromPincode || "")) ? String(body.fromPincode) : "";
  const nameOf = async (provider, guid) => { if (!guid) return null; const l = await listCourierAccounts(user.companyId, provider); return l.find((x) => x.guid === guid)?.name || null; };
  if (service.startsWith("indiapost_")) {
    // India Post (Speed Post or Business Parcel): a parcel needs its box size (documents under 500 g go by weight only)
    const product = service === "indiapost_bp" ? "BP" : "SP";
    let ip;
    try {
      ip = await inAccount(user, accI, async () => {
        await assertBalanceAllowed("indiapost");
        return createIndiaPostShipment({
          orderGuid: guid, companyGuid: user.companyId, actor: actorOf(user), standalone: true,
          input: { product, weight: weightGrams, length: dim(d.l), breadth: dim(d.b), height: dim(d.h), receiverName: c.name, receiverAddress: c.address, receiverCity: c.city, receiverState: c.state,
            receiverPincode: c.pincode, receiverMobile: c.phone, receiverEmail: o.customerEmail || "", codAmount: cod ? Number(o.totalPrice) || 0 : 0, reference: refOf(o) },
        });
      });
    } catch (err) { throw bad(err.status && err.status < 500 ? err.status : 502, `India Post did not book it: ${err.message}`); }
    await mysqlPool.query(
      "UPDATE shopify_orders SET courierPartner = 'India Post', trackingId = ?, shipmentBookedAt = NOW(), shipmentBookedBy = ?, shipmentStatus = 'Booked', shipmentWeightG = ?, fulfillTries = 0, freightCharges = ?, freightSource = ?, shipAccount = ?, shipPickup = NULL WHERE guid = ?",
      [ip.barcode, actorOf(user), weightGrams, ip.tariff != null ? Number(ip.tariff) : null, ip.tariff != null ? 'actual' : null, await nameOf("indiapost", accI), guid]);
    await settleStatus(mysqlPool, guid);
    broadcastRealtimeEvent(user.companyId, "orders");
    return { waybill: ip.barcode, tariff: ip.tariff };
  }

  await assertNotAlreadyAtDelhivery(refOf(o));
  let result;
  let freight = null;
  try {
    // everything of this booking (the booking, the note of which account made it, the freight quote) runs as the chosen Delhivery account
    await inAccount(user, accD, async () => {
      result = await createB2CShipment({
        orderId: refOf(o), consigneeName: c.name, consigneeAddress: c.address, consigneeCity: c.city, consigneeState: c.state, consigneePincode: c.pincode, consigneePhone: c.phone,
        paymentMode: cod ? "COD" : "Prepaid", codAmount: cod ? Number(o.totalPrice) || 0 : 0, weightGrams,
        dimensionsCm: dim(d.l) && dim(d.b) && dim(d.h) ? { l: dim(d.l), b: dim(d.b), h: dim(d.h) } : undefined,
        quantity: lines.reduce((a, l) => a + Number(l.quantity || 0), 0), productDescription: lines.map((l) => `${l.itemName} ${l.variantName}`.trim()).join(", ").slice(0, 200),
        pickupLocation: pickup,
      });
      await recordShipmentAccount(result.waybill, "delhivery_b2c", user.companyId);
      // Delhivery's own quote for this parcel is kept as the freight (it can be corrected later with the real invoice figure)
      try {
        const q = await quoteService("delhivery_b2c", { pincode: c.pincode, sourcePincode: from, weightGrams, boxCount: 1, l: dim(d.l) || 0, b: dim(d.b) || 0, h: dim(d.h) || 0, paymentMode: cod ? "COD" : "Prepaid", codAmount: cod ? Number(o.totalPrice) || 0 : 0, invoiceAmount: Number(o.totalPrice) || 0 });
        if (q.ok && q.freight != null) freight = Number(q.freight);
      } catch { /* the freight can be typed in later */ }
    });
  } catch (err) { throw bad(err.status && err.status < 500 ? err.status : 502, `Delhivery did not book it: ${err.message}`); }
  // the pincode typed for this warehouse is remembered for next time
  if (pickup && from) { try { const m = await readPincodes(user.companyId); if (m[pickup] !== from) { m[pickup] = from; await putSetting(pickupKey(user.companyId), JSON.stringify(m), { label: "Pincodes of the pickup locations used for Shopify shipments", by: actorOf(user) }); } } catch { /* not important */ } }
  await mysqlPool.query(
    "UPDATE shopify_orders SET courierPartner = 'Delhivery', trackingId = ?, shipmentBookedAt = NOW(), shipmentBookedBy = ?, shipmentStatus = 'Booked', shipmentWeightG = ?, fulfillTries = 0, freightCharges = ?, freightSource = ?, shipAccount = ?, shipPickup = ? WHERE guid = ?",
    [result.waybill, actorOf(user), weightGrams, freight, freight != null ? "estimate" : null, await nameOf("delhivery_b2c", accD), pickup || null, guid]);
  await settleStatus(mysqlPool, guid);
  broadcastRealtimeEvent(user.companyId, "orders");
  return { waybill: result.waybill };
}

/** A shipment made outside IMS: only the courier name and tracking number are typed. */
export async function setManualTracking(user, guid, { courier, trackingId, freightCharges }) {
  const o = await loadOrder(guid, user.companyId);
  if (!["Accepted", "Dispatched"].includes(o.status)) throw bad(400, `Tracking is added to an Accepted order (this one is ${o.status}).`);
  if (o.trackingId) throw bad(409, "This order already has a tracking number. Remove it first.");
  const t = String(trackingId || "").trim().slice(0, 100); const c = String(courier || "").trim().slice(0, 60);
  if (!t || !c) throw bad(400, "Enter the courier name and the tracking number.");
  const fr = freightCharges === "" || freightCharges == null ? null : Number(freightCharges);
  if (fr !== null && (!Number.isFinite(fr) || fr < 0 || fr > 1e7)) throw bad(400, "Enter the freight as a number (or leave it empty).");
  await mysqlPool.query("UPDATE shopify_orders SET courierPartner = ?, trackingId = ?, shipmentBookedAt = NOW(), shipmentBookedBy = ?, shipmentStatus = 'Booked', fulfillTries = 0, freightCharges = ?, freightSource = ? WHERE guid = ?", [c, t, actorOf(user), fr, fr !== null ? "manual" : null, guid]);
  await settleStatus(mysqlPool, guid);
  broadcastRealtimeEvent(user.companyId, "orders");
}

/** Cancels the shipment (at Delhivery when it was booked there) so the order can be booked again. Only before the parcel is picked up. */
export async function cancelShipment(user, guid) {
  const o = await loadOrder(guid, user.companyId);
  if (!o.trackingId) throw bad(400, "This order has no shipment.");
  if (o.status === "Delivered") throw bad(400, "A delivered order's shipment cannot be cancelled.");
  if (o.fulfilledTracking) throw bad(400, "This tracking number was already sent to Shopify, so the shipment cannot be cancelled here.");
  if (/delhivery/i.test(String(o.courierPartner || ""))) {
    await pickShipmentAccount(o.trackingId);
    let r;
    try { r = await delhiveryRequest("/api/p/edit", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ waybill: o.trackingId, cancellation: "true" }) }); }
    catch (err) { throw bad(502, `Delhivery did not cancel it: ${err.message}`); }
    if (r?.status === false || /error|fail|not\s*allowed|cannot/i.test(String(r?.error || r?.rmk || ""))) throw bad(409, `Delhivery did not cancel it: ${r?.error || r?.rmk || "refused (the parcel may already be in transit)."}`);
  }
  // an India Post booking is cancelled on India Post's own portal: release it here so its label / barcode no longer show for this order
  if (/india\s*post|speed\s*post|indiapost/i.test(String(o.courierPartner || ""))) {
    try { await releaseIndiaPostShipment({ orderGuid: guid, companyGuid: user.companyId, actor: user.username || user.fullName, reason: "Cancelled from the Shopify order" }); } catch { /* no active IMS booking for it: nothing to release */ }
  }
  await mysqlPool.query(
    "UPDATE shopify_orders SET trackingId = NULL, courierPartner = NULL, shipmentBookedAt = NULL, shipmentBookedBy = NULL, shipmentStatus = NULL, shipmentWeightG = NULL, freightCharges = NULL, freightSource = NULL, status = IF(status = 'Dispatched', 'Accepted', status) WHERE guid = ?", [guid]);
  broadcastRealtimeEvent(user.companyId, "orders");
}

/** The real freight of the shipment (for example from the courier's invoice) typed in by a person: it replaces the quote saved at booking. */
export async function setFreight(user, guid, amount) {
  const o = await loadOrder(guid, user.companyId);
  if (!o.trackingId) throw bad(400, "Freight belongs to a shipment: book or add the shipment first.");
  const v = amount === "" || amount == null ? null : Number(amount);
  if (v !== null && (!Number.isFinite(v) || v < 0 || v > 1e7)) throw bad(400, "Enter the freight as a number.");
  await mysqlPool.query("UPDATE shopify_orders SET freightCharges = ?, freightSource = ? WHERE guid = ?", [v, v !== null ? "manual" : null, guid]);
}

/** The Delhivery label (PDF bytes) of the order's shipment. */
export async function labelOf(user, guid) {
  const o = await loadOrder(guid, user.companyId);
  if (o.trackingId && /india\s*post/i.test(String(o.courierPartner || ""))) {
    const s = await getIndiaPostShipment(guid, user.companyId);
    if (!s) throw bad(404, "This India Post shipment was not booked from IMS, so there is no label here.");
    return fetchIndiaPostLabel(s);
  }
  if (!o.trackingId || !/delhivery/i.test(String(o.courierPartner || ""))) throw bad(400, "There is no Delhivery shipment on this order.");
  await pickShipmentAccount(o.trackingId);
  return fetchB2CLabelPdf(o.trackingId);
}

// ---- tracking -----------------------------------------------------------------------------------------------------------------
async function trackOne(row) {
  await pickShipmentAccount(row.trackingId);
  const r = await delhiveryRequest(`/api/v1/packages/json/?waybill=${encodeURIComponent(row.trackingId)}`);
  const s = r?.ShipmentData?.[0]?.Shipment;
  if (!s) return null;
  return { text: s.Status?.Status || "", type: s.Status?.StatusType || "", at: s.Status?.StatusDateTime || null };
}

/** Asks Delhivery where the parcels are and moves the orders on: the status text is kept, Delivered closes the order. */
export async function refreshShipments({ companyGuid, guids } = {}) {
  await ensureShopifyTables();
  const base = ["status IN ('Accepted','Dispatched')", "trackingId IS NOT NULL", "trackingId <> ''"];
  const params = [];
  if (companyGuid) { base.push("companyGuid = ?"); params.push(companyGuid); }
  if (guids?.length) { base.push("guid IN (?)"); params.push(guids); }
  const [all] = await mysqlPool.query(`SELECT guid, companyGuid, trackingId, courierPartner, orderNumber, shopifyOrderId, shipmentStatus FROM shopify_orders WHERE ${base.join(" AND ")} LIMIT 300`, params);
  const isDelhivery = (r) => /delhivery/i.test(String(r.courierPartner || ""));
  const isIndiaPost = (r) => /india\s*post/i.test(String(r.courierPartner || ""));
  const rows = all.filter(isDelhivery);
  const ipRows = all.filter(isIndiaPost);
  const others = all.filter((r) => !isDelhivery(r) && !isIndiaPost(r));
  let updated = 0; let delivered = 0;
  const note = (guid, text) => mysqlPool.query("UPDATE shopify_orders SET trackNote = ?, trackCheckedAt = NOW() WHERE guid = ?", [text ? String(text).slice(0, 250) : null, guid]);

  // a courier IMS cannot ask: say so, instead of leaving the order silently in Dispatched
  for (const r of others) await note(r.guid, `${r.courierPartner || "This courier"} is not tracked by IMS. It becomes Delivered when Shopify says so, or press "Mark as delivered".`);

  // India Post parcels: all asked in one call
  if (ipRows.length) {
    try {
      const info = await trackArticles(ipRows.map((r) => r.trackingId));
      for (const r of ipRows) {
        const t = info.get(String(r.trackingId).trim().toUpperCase());
        if (!t) { await note(r.guid, "India Post has no tracking data for this number yet."); continue; }
        const text = t.delivered ? "Delivered" : t.returned ? "Returned" : t.outForDelivery ? "Out for delivery" : t.events?.[0]?.event || "";
        if (!text) { await note(r.guid, "India Post gave no status yet."); continue; }
        await note(r.guid, `India Post: ${text}`);
        if (text !== r.shipmentStatus || t.delivered) {
          await mysqlPool.query("UPDATE shopify_orders SET shipmentStatus = ?, status = IF(?, 'Delivered', status), deliveredAt = IF(?, COALESCE(deliveredAt, NOW()), deliveredAt) WHERE guid = ?", [text.slice(0, 80), t.delivered ? 1 : 0, t.delivered ? 1 : 0, r.guid]);
          updated += 1; if (t.delivered) delivered += 1;
          await pushDeliveryEvent(r.guid, t.delivered ? "delivered" : t.outForDelivery ? "out_for_delivery" : "in_transit");
        }
      }
    } catch (err) { for (const r of ipRows) await note(r.guid, `India Post could not be asked: ${err.message}`); console.error("[shopify-shipments] India Post lookup failed:", err.message); }
  }
  for (const row of rows) {
    try {
      const st = await trackOne(row);
      if (!st || !st.text) { await note(row.guid, "Delhivery has no tracking data for this waybill (not found on the connected Delhivery account)."); continue; }
      await note(row.guid, `Delhivery: ${st.text}`);
      const next = nextStatusFrom(st);
      const isDelivered = next === "Delivered";
      if (st.text !== row.shipmentStatus || isDelivered) {
        await mysqlPool.query("UPDATE shopify_orders SET shipmentStatus = ?, status = IF(?, 'Delivered', status), deliveredAt = IF(?, COALESCE(deliveredAt, NOW()), deliveredAt) WHERE guid = ?", [st.text.slice(0, 80), isDelivered ? 1 : 0, isDelivered ? 1 : 0, row.guid]);
        updated += 1; if (isDelivered) delivered += 1;
        await pushDeliveryEvent(row.guid, isDelivered ? "delivered" : /out for delivery/i.test(st.text) ? "out_for_delivery" : next === "In Transit" ? "in_transit" : "");
      }
    } catch (err) { await note(row.guid, `Delhivery could not be asked: ${err.message}`); console.error("[shopify-shipments] lookup failed:", row.trackingId, err.message); }
  }
  return { checked: all.length, updated, delivered, notTracked: others.length };
}

/** The team's own remarks on the order (any status). Kept in IMS only. */
export async function setRemarks(user, guid, text) {
  await loadOrder(guid, user.companyId);
  const v = String(text ?? "").trim().slice(0, 2000);
  await mysqlPool.query("UPDATE shopify_orders SET remarks = ?, remarksBy = ?, remarksAt = NOW() WHERE guid = ?", [v || null, v ? actorOf(user) : null, guid]);
}

/** A parcel IMS cannot track (or a courier that has not answered): a person says it was delivered. Closes the order and tells Shopify. */
export async function markDelivered(user, guid) {
  const o = await loadOrder(guid, user.companyId);
  if (o.status !== "Dispatched") throw bad(400, `Only a Dispatched order can be marked delivered (this one is ${o.status}).`);
  await mysqlPool.query("UPDATE shopify_orders SET status = 'Delivered', deliveredAt = COALESCE(deliveredAt, NOW()), shipmentStatus = 'Delivered', trackNote = ?, trackCheckedAt = NOW() WHERE guid = ?", [`Marked delivered by ${actorOf(user)}`, guid]);
  await pushDeliveryEvent(guid, "delivered");
  broadcastRealtimeEvent(user.companyId, "orders");
}

