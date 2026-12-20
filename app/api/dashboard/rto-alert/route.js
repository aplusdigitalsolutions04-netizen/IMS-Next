import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireCompany, ApiError } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";

// Only shipments whose courier IMS tracks by itself (Delhivery, India Post) can raise this alert: for them "RTO" comes from the courier.
// Platforms like Flipkart are marked by hand, so they are not alerted. A person can also mark an alert as "seen" (shared by the whole company).
const TRACKED = "(LOWER(ol.courierPartner) LIKE '%delhivery%' OR LOWER(TRIM(ol.courierPartner)) = 'delivery' OR LOWER(ol.courierPartner) LIKE '%india%post%' OR LOWER(ol.courierPartner) LIKE '%speed%post%')";
let ensured = false;
async function ensureTable() {
  if (ensured) return;
  await mysqlPool.query(`CREATE TABLE IF NOT EXISTS rto_alert_seen (
    orderGuid CHAR(36) NOT NULL, companyGuid CHAR(36) NOT NULL, seenBy VARCHAR(128) NULL, seenAt DATETIME DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (orderGuid, companyGuid)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  ensured = true;
}
const rtoSql = `SELECT o.guid, o.orderid, o.customerName AS customer, o.platform, o.dispatchDate, ol.courierPartner, ol.trackingId
       FROM orders o JOIN order_logistics ol ON ol.orderGuid = o.guid AND ol.companyGuid = o.companyGuid
      WHERE o.companyGuid = ? AND o.isDeleted = 0 AND ol.logisticsStatus = 'RTO' AND ${TRACKED}
        AND NOT EXISTS (SELECT 1 FROM rto_alert_seen s WHERE s.orderGuid = o.guid AND s.companyGuid = o.companyGuid)
        AND NOT EXISTS (SELECT 1 FROM returns r JOIN order_items oi ON oi.guid = r.dispatchGuid WHERE oi.orderGuid = o.guid AND r.isDeleted = 0)
      ORDER BY o.dispatchDate DESC LIMIT 200`;

// POST { guids: [...] } or { all: true }: mark RTO alerts as seen so they leave the dashboard.
export const POST = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  const perms = Array.isArray(user.permissions) ? user.permissions : [];
  if (!(user.role === "Admin" || perms.includes("dispatch") || perms.includes("returns"))) throw new ApiError(403, "You cannot change this alert.");
  await ensureTable();
  const body = await parseJsonBody(request);
  let guids = Array.isArray(body.guids) ? body.guids.map(String).slice(0, 500) : [];
  if (body.all) { const [rows] = await mysqlPool.query(rtoSql, [user.companyId]); guids = rows.map((r) => r.guid); }
  for (const g of guids) await mysqlPool.query("INSERT IGNORE INTO rto_alert_seen (orderGuid, companyGuid, seenBy) VALUES (?,?,?)", [g, user.companyId, user.username || null]);
  return NextResponse.json({ message: "Done", count: guids.length });
});

// Dashboard alert: shipments that came back (RTO) and have no return recorded yet, and returns booked in the last 7 days.
// Only for people who can open Dispatch or Returns (Admin always).
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  const perms = Array.isArray(user.permissions) ? user.permissions : [];
  const allowed = user.role === "Admin" || perms.includes("dispatch") || perms.includes("returns");
  if (!allowed) return NextResponse.json({ rto: { count: 0, latest: [] }, returns: { count: 0, latest: [] } });
  const cid = user.companyId;

  await ensureTable();
  const [rtoRows] = await mysqlPool.query(rtoSql, [cid]);

  let retRows = [];
  try {
    [retRows] = await mysqlPool.query(
      `SELECT r.guid, COALESCE(NULLIF(r.serialValue,''), s.serialNumber, '') AS serial, r.orderid AS customer, r.returnDate, r.reason
         FROM returns r LEFT JOIN inventorystockinserial s ON r.serialNumberGuid = s.guid
        WHERE r.companyGuid = ? AND r.isDeleted = 0 AND r.returnDate >= DATE_SUB(NOW(), INTERVAL 7 DAY)
        ORDER BY r.returnDate DESC LIMIT 200`,
      [cid]
    );
  } catch { retRows = []; }

  return NextResponse.json({
    rto: { count: rtoRows.length, latest: rtoRows.slice(0, 50) },
    returns: { count: retRows.length, latest: retRows.slice(0, 50) },
  });
});
