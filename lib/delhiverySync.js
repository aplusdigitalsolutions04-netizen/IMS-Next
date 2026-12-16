import { runAsCourierAccount } from "@/lib/courierContext";
import { mysqlPool } from "@/lib/db";
import { delhiveryRequest, getConfig as getB2CConfig } from "@/lib/delhivery";
import { delhiveryB2BRequest, getB2BConfig, pickDeep } from "@/lib/delhiveryB2B";
import { updateDispatchItem } from "@/lib/dispatchHelpers";
import { broadcastRealtimeEvent } from "@/lib/realtimeEvents";
import { flagPodPending } from "@/lib/podFollowUp";

// Keeps the logistics status of Delhivery orders in step with Delhivery itself, so nobody has to type "In Transit" / "Delivered" / "RTO":
// every few hours (and from the "Refresh tracking" call) each Delhivery order that has a tracking ID and is not finished is looked up,
// first as a parcel (B2C) waybill, then as a freight (B2B) LR number, and its logisticsStatus (and delivered date) is moved forward.
// Same rules as India Post (lib/indiaPostSync.js): a finished order is never dragged backwards, and cancelled orders are skipped.

const FINISHED = new Set(["Delivered", "Completed", "RTO", "Returned"]);
const PAST_TRANSIT = new Set(["In Transit", "POD Pending", ...FINISHED]);
const istDate = (iso) => (iso ? new Date(iso).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }) : null);

/** { text, type, at } of what Delhivery says -> "Delivered" | "RTO" | "In Transit" | null (not moving yet). */
export function nextStatusFrom({ text = "", type = "" }) {
  const t = String(text);
  if (/cancel/i.test(t)) return null;
  if (type === "RT" || /\brto\b|return/i.test(t)) return "RTO";
  if (type === "DL" || /^\s*delivered\s*$/i.test(t)) return "Delivered";
  if (/transit|dispatched|out for delivery|picked|reached|arrived|shipped|in-transit|connected|pending delivery/i.test(t)) return "In Transit";
  return null; // manifested / not picked up yet: nothing to move
}

async function loadOrders({ orderGuids, companyGuid } = {}) {
  const where = [
    "o.isDeleted = 0", "o.status NOT IN ('Order Cancelled','Completed')",
    "ol.trackingId IS NOT NULL", "ol.trackingId <> ''",
    "(LOWER(ol.courierPartner) LIKE '%delhivery%' OR LOWER(TRIM(ol.courierPartner)) = 'delivery')",
  ];
  const params = [];
  if (orderGuids?.length) { where.push("ol.orderGuid IN (?)"); params.push(orderGuids); }
  else where.push("IFNULL(ol.logisticsStatus,'') NOT IN ('Delivered','Completed','RTO','Returned')");
  if (companyGuid) { where.push("ol.companyGuid = ?"); params.push(companyGuid); }
  const [rows] = await mysqlPool.query(
    `SELECT ol.orderGuid, ol.companyGuid, ol.trackingId, ol.logisticsStatus
       FROM order_logistics ol JOIN orders o ON o.guid = ol.orderGuid
      WHERE ${where.join(" AND ")}`, params);
  return rows;
}

async function b2cReady() { try { const c = await getB2CConfig(); return !!(c.apiToken || (c.username && c.password)); } catch { return false; } }
async function b2bReady() { try { const c = await getB2BConfig(); return !!(c.username && c.password); } catch { return false; } }

// Parcels: up to 50 waybills in one call. Returns Map(waybill -> { text, type, at }).
async function trackParcels(waybills) {
  const out = new Map();
  for (let i = 0; i < waybills.length; i += 50) {
    const chunk = waybills.slice(i, i + 50);
    try {
      const r = await delhiveryRequest(`/api/v1/packages/json/?waybill=${encodeURIComponent(chunk.join(","))}`);
      for (const d of Array.isArray(r?.ShipmentData) ? r.ShipmentData : []) {
        const s = d?.Shipment;
        if (s?.AWB) out.set(String(s.AWB), { text: s.Status?.Status || "", type: s.Status?.StatusType || "", at: s.Status?.StatusDateTime || null });
      }
    } catch (err) { console.error("[delhivery-sync] parcel lookup failed:", err.message); }
  }
  return out;
}

async function trackFreight(lrn) {
  try {
    const r = await delhiveryB2BRequest(`/lrn/track?lrnum=${encodeURIComponent(lrn)}`);
    const text = pickDeep(r, /^(status|current_status|lr_status)$/i);
    if (!text) return null;
    return { text: String(text), type: "", at: pickDeep(r, /^(status_date|status_datetime|updated_at|timestamp|date_time|scan_datetime)$/i) || null };
  } catch { return null; }
}

export async function syncDelhivery({ orderGuids, companyGuid, actor = "Delhivery" } = {}) {
  const result = { checked: 0, updated: 0, delivered: 0, returned: 0, notFound: 0 };
  const orders = await loadOrders({ orderGuids, companyGuid });
  if (!orders.length) return result;

  // Each shipment is looked up with the courier account that booked it (see lib/courierShipmentAccounts.js).
  const ids = [...new Set(orders.map((o) => String(o.trackingId).trim()))];
  const [booked] = await mysqlPool.query("SELECT trackingId, accountGuid FROM courier_shipment_accounts WHERE trackingId IN (?)", [ids]).catch(() => [[]]);
  const accountOf = new Map(booked.map((r) => [r.trackingId, r.accountGuid]));
  const groups = new Map();
  for (const o of orders) {
    const acc = accountOf.get(String(o.trackingId).trim()) || null;
    const key = `${o.companyGuid}|${acc || ""}`;
    if (!groups.has(key)) groups.set(key, { companyGuid: o.companyGuid, acc, list: [] });
    groups.get(key).list.push(o);
  }
  const infos = new Map(); // orderGuid -> latest status from the courier
  let anyReady = false;
  for (const grp of groups.values()) {
    await runAsCourierAccount(grp.companyGuid, grp.acc, async () => {
      const [parcelOk, freightOk] = [await b2cReady(), await b2bReady()];
      if (!parcelOk && !freightOk) return;
      anyReady = true;
      const parcels = parcelOk ? await trackParcels([...new Set(grp.list.map((o) => String(o.trackingId).trim()))]) : new Map();
      for (const o of grp.list) {
        const id = String(o.trackingId).trim();
        let info = parcels.get(id) || null;
        if (!info && freightOk) info = await trackFreight(id);
        if (info) infos.set(o.orderGuid, info);
      }
    });
  }
  if (!anyReady) return result;
  result.checked = orders.length;
  const touched = new Set();

  for (const o of orders) {
    const info = infos.get(o.orderGuid) || null;
    if (!info) { result.notFound++; continue; }

    const next = nextStatusFrom(info);
    if (!next || next === o.logisticsStatus) continue;
    if (next === "In Transit" && PAST_TRANSIT.has(o.logisticsStatus || "")) continue; // never drag a later stage back
    if (FINISHED.has(o.logisticsStatus || "") && next !== o.logisticsStatus) continue;

    const [[item]] = await mysqlPool.query("SELECT guid FROM order_items WHERE orderGuid = ? AND companyGuid = ? LIMIT 1", [o.orderGuid, o.companyGuid]);
    if (!item) continue;
    const fields = { logisticsStatus: next };
    if (next === "Delivered") fields.deliveredDate = istDate(info.at) || istDate(new Date().toISOString());
    try {
      await updateDispatchItem(mysqlPool, item.guid, fields, actor, o.companyGuid);
      result.updated++;
      if (next === "Delivered") { result.delivered++; await flagPodPending({ companyGuid: o.companyGuid, orderGuid: o.orderGuid, source: "Delhivery tracking" }); }
      if (next === "RTO") result.returned++;
      touched.add(o.companyGuid);
    } catch (err) {
      console.error("[delhivery-sync] could not update order", o.orderGuid, err.message);
    }
  }
  for (const c of touched) broadcastRealtimeEvent(c, "dispatches");
  return result;
}
