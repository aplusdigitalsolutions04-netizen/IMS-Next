import { mysqlPool } from "@/lib/db";
import { trackArticles, indiaPostReady, isIndiaPostCourier } from "@/lib/indiaPost";
import { updateDispatchItem } from "@/lib/dispatchHelpers";
import { broadcastRealtimeEvent } from "@/lib/realtimeEvents";
import { runAsCourierAccount } from "@/lib/courierContext";
import { flagPodPending } from "@/lib/podFollowUp";

// Keeps order_logistics in step with India Post: stores the full event history per order
// (india_post_tracking) and moves logisticsStatus / deliveredDate forward. Runs from the
// "Refresh tracking" button and from a background timer (instrumentation.js).

let ensured = false;
export async function ensureIndiaPostTable() {
  if (ensured) return;
  await mysqlPool.query(`
    CREATE TABLE IF NOT EXISTS india_post_tracking (
      orderGuid CHAR(36) NOT NULL PRIMARY KEY,
      companyGuid CHAR(36) NOT NULL,
      trackingId VARCHAR(64) NOT NULL,
      events LONGTEXT NULL,
      lastEvent VARCHAR(200) NULL,
      lastEventAt DATETIME NULL,
      delivered TINYINT(1) NOT NULL DEFAULT 0,
      returned TINYINT(1) NOT NULL DEFAULT 0,
      found TINYINT(1) NOT NULL DEFAULT 0,
      syncedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      error VARCHAR(500) NULL,
      INDEX idx_ipt_company (companyGuid)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  ensured = true;
}

const FINISHED = new Set(["Delivered", "Completed", "RTO", "Returned"]);
// Do not drag these back to "In Transit": they are already past it.
const PAST_TRANSIT = new Set(["In Transit", "POD Pending", ...FINISHED]);

const istDate = (iso) => (iso ? new Date(iso).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }) : null);
const toDbDateTime = (iso) => (iso ? new Date(iso).toISOString().slice(0, 19).replace("T", " ") : null);

/**
 * Orders to sync: India Post courier + tracking ID, not yet delivered/returned, not cancelled.
 * Pass orderGuids / companyGuid to narrow it down.
 */
async function loadOrders({ orderGuids, companyGuid }) {
  const where = [
    "o.isDeleted = 0", "o.status NOT IN ('Order Cancelled','Completed')",
    "ol.trackingId IS NOT NULL", "ol.trackingId <> ''",
    "(ol.courierPartner LIKE '%india%post%' OR ol.courierPartner LIKE '%speed%post%')",
  ];
  const params = [];
  if (orderGuids?.length) { where.push("ol.orderGuid IN (?)"); params.push(orderGuids); }
  else where.push("IFNULL(ol.logisticsStatus,'') NOT IN ('Delivered','Completed','RTO','Returned')");
  if (companyGuid) { where.push("ol.companyGuid = ?"); params.push(companyGuid); }
  const [rows] = await mysqlPool.query(
    `SELECT ol.orderGuid, ol.companyGuid, ol.trackingId, ol.courierPartner, ol.logisticsStatus
       FROM order_logistics ol JOIN orders o ON o.guid = ol.orderGuid
      WHERE ${where.join(" AND ")}`, params);
  return rows.filter((r) => isIndiaPostCourier(r.courierPartner));
}

export async function syncIndiaPost({ orderGuids, companyGuid, actor = "India Post" } = {}) {
  await ensureIndiaPostTable();
  const orders = await loadOrders({ orderGuids, companyGuid });
  const result = { checked: orders.length, updated: 0, delivered: 0, returned: 0, notFound: 0 };
  if (orders.length === 0) {
    if (!(await indiaPostReady())) throw new Error("India Post is not set up (Settings > Courier Settings).");
    return result;
  }

  // India Post only tracks articles booked under the login that is asking, so each courier account is asked about its own articles.
  const [booked] = await mysqlPool.query("SELECT barcode, accountGuid FROM india_post_shipments WHERE barcode IN (?)", [orders.map((o) => String(o.trackingId).trim().toUpperCase())]).catch(() => [[]]);
  const accountOf = new Map(booked.map((r) => [r.barcode, r.accountGuid || "-"])); // "-" = booked with the server-wide settings
  const groups = new Map();
  for (const o of orders) {
    const acc = accountOf.get(String(o.trackingId).trim().toUpperCase()) || null;
    const key = `${o.companyGuid}|${acc || ""}`;
    if (!groups.has(key)) groups.set(key, { companyGuid: o.companyGuid, acc, list: [] });
    groups.get(key).list.push(o);
  }
  const touchedCompanies = new Set();
  let notSetUp = 0;
  for (const grp of groups.values()) {
    await runAsCourierAccount(grp.companyGuid, grp.acc, async () => {
      if (!(await indiaPostReady())) { notSetUp++; return; }
      await syncOrders(grp.list, result, actor, touchedCompanies);
    });
  }
  if (notSetUp === groups.size) throw new Error("India Post is not set up (Settings > Courier Settings).");
  for (const c of touchedCompanies) broadcastRealtimeEvent(c, "dispatches");
  return result;
}

async function syncOrders(orders, result, actor, touchedCompanies) {
  const tracked = await trackArticles(orders.map((o) => o.trackingId));

  for (const o of orders) {
    const info = tracked.get(String(o.trackingId).trim().toUpperCase());
    if (!info) {
      result.notFound++;
      await mysqlPool.query(
        `INSERT INTO india_post_tracking (orderGuid, companyGuid, trackingId, found, syncedAt, error)
         VALUES (?,?,?,0,NOW(),'India Post has no record of this article yet')
         ON DUPLICATE KEY UPDATE trackingId=VALUES(trackingId), found=0, syncedAt=NOW(), error=VALUES(error)`,
        [o.orderGuid, o.companyGuid, o.trackingId]);
      continue;
    }

    const latest = info.events[0];
    await mysqlPool.query(
      `INSERT INTO india_post_tracking (orderGuid, companyGuid, trackingId, events, lastEvent, lastEventAt, delivered, returned, found, syncedAt, error)
       VALUES (?,?,?,?,?,?,?,?,1,NOW(),NULL)
       ON DUPLICATE KEY UPDATE trackingId=VALUES(trackingId), events=VALUES(events), lastEvent=VALUES(lastEvent), lastEventAt=VALUES(lastEventAt),
         delivered=VALUES(delivered), returned=VALUES(returned), found=1, syncedAt=NOW(), error=NULL`,
      [o.orderGuid, o.companyGuid, o.trackingId, JSON.stringify(info.events), latest?.event?.slice(0, 200) || null, toDbDateTime(latest?.at), info.delivered ? 1 : 0, info.returned ? 1 : 0]);

    // Decide the new logistics status (never move a finished order backwards).
    let next = null;
    const fields = {};
    if (info.delivered && o.logisticsStatus !== "Delivered") { next = "Delivered"; fields.deliveredDate = istDate(info.deliveredAt); }
    else if (info.returned && o.logisticsStatus !== "RTO") next = "RTO";
    else if (!info.delivered && !info.returned && !PAST_TRANSIT.has(o.logisticsStatus || "")) next = "In Transit";
    if (!next || (FINISHED.has(o.logisticsStatus || "") && next === "In Transit")) continue;

    const [[item]] = await mysqlPool.query("SELECT guid FROM order_items WHERE orderGuid = ? AND companyGuid = ? LIMIT 1", [o.orderGuid, o.companyGuid]);
    if (!item) continue;
    try {
      await updateDispatchItem(mysqlPool, item.guid, { logisticsStatus: next, ...fields }, actor, o.companyGuid);
      result.updated++;
      if (next === "Delivered") { result.delivered++; await flagPodPending({ companyGuid: o.companyGuid, orderGuid: o.orderGuid, source: "India Post tracking" }); }
      if (next === "RTO") result.returned++;
      touchedCompanies.add(o.companyGuid);
    } catch (err) {
      console.error("[india-post] could not update order", o.orderGuid, err.message);
    }
  }
}

export async function getStoredTracking(orderGuid, companyGuid) {
  await ensureIndiaPostTable();
  const [[row]] = await mysqlPool.query("SELECT * FROM india_post_tracking WHERE orderGuid = ? AND companyGuid = ?", [orderGuid, companyGuid]);
  if (!row) return null;
  let events = [];
  try { events = JSON.parse(row.events || "[]"); } catch { /* keep empty */ }
  return { trackingId: row.trackingId, events, lastEvent: row.lastEvent, delivered: !!row.delivered, returned: !!row.returned, found: !!row.found, syncedAt: row.syncedAt, error: row.error };
}
