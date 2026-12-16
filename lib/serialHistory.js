import { mysqlPool } from "@/lib/db";

// What happened to one serial of a company: the order(s) it was dispatched on, returns, and C-S (company to company) transfers.
// Each entry is a row for a table: { kind, type, ref, from, to, status, at, note }.
export async function serialHistory({ guid, serialId }) {
  const history = [];
  const [orders] = await mysqlPool.query(
    `SELECT o.orderid, o.platform, o.status, o.dispatchDate, o.customerName, ol.logisticsStatus, ol.courierPartner, ol.trackingId
     FROM order_items oi JOIN orders o ON o.guid = oi.orderGuid LEFT JOIN order_logistics ol ON ol.orderGuid = o.guid
     WHERE oi.serialNumberGuid = ? AND o.isDeleted = 0 ORDER BY o.createdAt DESC LIMIT 3`, [guid]
  ).catch(() => [[]]);
  for (const o of orders) {
    history.push({
      kind: "order", type: "Order", ref: o.orderid || "", from: "", to: [o.customerName, o.platform].filter(Boolean).join(" · "),
      status: o.logisticsStatus || o.status || "", at: o.dispatchDate || null,
      note: [o.courierPartner ? `${o.courierPartner}${o.trackingId ? ` ${o.trackingId}` : ""}` : "", o.logisticsStatus && o.status ? `order: ${o.status}` : ""].filter(Boolean).join(" · "),
    });
  }
  const [returns] = await mysqlPool.query(
    "SELECT orderid, `condition`, returnDate, reason FROM returns WHERE (serialNumberGuid = ? OR serialGuid = ?) AND isDeleted = 0 ORDER BY returnDate DESC LIMIT 3", [guid, guid]
  ).catch(() => [[]]);
  for (const r of returns) {
    history.push({ kind: "return", type: "Return", ref: r.orderid || "", from: "", to: "", status: r.condition || "Returned", at: r.returnDate || null, note: r.reason || "" });
  }
  const [transfers] = await mysqlPool.query(
    `SELECT t.transferNo, t.status, t.createdAt, t.remark, cf.name AS fromName, ct.name AS toName
     FROM stock_transfer_serials ts JOIN stock_transfers t ON t.guid = ts.transferGuid
     LEFT JOIN companies cf ON cf.guid = t.fromCompanyGuid LEFT JOIN companies ct ON ct.guid = t.toCompanyGuid
     WHERE ts.serialId = ? ORDER BY t.createdAt DESC LIMIT 3`, [serialId]
  ).catch(() => [[]]);
  const TRANSFER_STATUS = { draft: "Draft", with_billing: "With Billing", awaiting_approval: "Awaiting approval", sent: "Sent", in_transit: "In transit", received: "Received", completed: "Completed", rejected: "Rejected", cancelled: "Cancelled", returned: "Returned" };
  for (const t of transfers) {
    history.push({ kind: "transfer", type: "C-S transfer", ref: t.transferNo || "", from: t.fromName || "", to: t.toName || "", status: TRANSFER_STATUS[t.status] || t.status || "", at: t.createdAt || null, note: t.remark || "" });
  }
  return history.sort((a, b) => new Date(b.at || 0) - new Date(a.at || 0));
}
