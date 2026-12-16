import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { authorizeTransferWork } from "@/lib/stockTransferApi";

// Where is this serial and what happened to it? Used when a serial searched in the transfer picker is not available to transfer:
// the answer says what it is now (in stock, dispatched on an order, returned, already in a transfer ...) with the details.
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  authorizeTransferWork(user);
  const q = String(new URL(request.url).searchParams.get("q") || "").trim();
  if (q.length < 3) return NextResponse.json({ serials: [] });

  const [serials] = await mysqlPool.query(
    `SELECT s.serialId, s.guid, s.serialNumber, s.serialStatus, s.createdAt, itv.variantName, itm.itemName, g.godownName AS godownName
     FROM inventorystockinserial s
     LEFT JOIN inventoryitemvariant itv ON itv.itemVariantId = s.itemVariantId
     LEFT JOIN inventoryitemmaster itm ON itm.itemId = itv.itemId
     LEFT JOIN godowns g ON g.guid = s.godownGuid
     WHERE s.companyGuid = ? AND s.isDeleted = 0 AND (s.serialNumber = ? OR s.serialNumber LIKE ?)
     ORDER BY (s.serialNumber = ?) DESC, s.serialNumber LIMIT 6`,
    [user.companyId, q, `%${q}%`, q]
  );

  const out = [];
  for (const s of serials) {
    const history = [];
    // dispatched on an order
    const [orders] = await mysqlPool.query(
      `SELECT o.orderid, o.platform, o.status, o.dispatchDate, o.orderDate, o.customerName, ol.logisticsStatus, ol.courierPartner, ol.trackingId
       FROM order_items oi JOIN orders o ON o.guid = oi.orderGuid LEFT JOIN order_logistics ol ON ol.orderGuid = o.guid
       WHERE oi.serialNumberGuid = ? AND o.isDeleted = 0 ORDER BY o.createdAt DESC LIMIT 3`,
      [s.guid]
    ).catch(() => [[]]);
    for (const o of orders) {
      history.push({
        kind: "order", title: `Order ${o.orderid}`,
        detail: [o.platform, o.status, o.customerName, o.logisticsStatus ? `logistics: ${o.logisticsStatus}` : "", o.courierPartner ? `${o.courierPartner}${o.trackingId ? ` ${o.trackingId}` : ""}` : "", o.dispatchDate ? `dispatched ${new Date(o.dispatchDate).toLocaleDateString("en-IN")}` : ""].filter(Boolean).join(" · "),
      });
    }
    // returned
    const [returns] = await mysqlPool.query(
      "SELECT orderid, `condition`, returnDate, reason FROM returns WHERE (serialNumberGuid = ? OR serialGuid = ?) AND isDeleted = 0 ORDER BY returnDate DESC LIMIT 3", [s.guid, s.guid]
    ).catch(() => [[]]);
    for (const r of returns) history.push({ kind: "return", title: `Returned${r.orderid ? ` from order ${r.orderid}` : ""}`, detail: [r.condition, r.reason, r.returnDate ? new Date(r.returnDate).toLocaleDateString("en-IN") : ""].filter(Boolean).join(" · ") });
    // already in a C-S transfer
    const [transfers] = await mysqlPool.query(
      `SELECT t.transferNo, t.status, t.fromCompanyGuid, t.toCompanyGuid, t.createdAt, cf.name AS fromName, ct.name AS toName
       FROM stock_transfer_serials ts JOIN stock_transfers t ON t.guid = ts.transferGuid
       LEFT JOIN companies cf ON cf.guid = t.fromCompanyGuid LEFT JOIN companies ct ON ct.guid = t.toCompanyGuid
       WHERE ts.serialId = ? ORDER BY t.createdAt DESC LIMIT 3`, [s.serialId]
    ).catch(() => [[]]);
    for (const t of transfers) history.push({ kind: "transfer", title: `C-S transfer ${t.transferNo || ""}`, detail: [`${t.fromName || "?"} → ${t.toName || "?"}`, t.status, t.createdAt ? new Date(t.createdAt).toLocaleDateString("en-IN") : ""].filter(Boolean).join(" · ") });

    out.push({
      serialNumber: s.serialNumber, status: s.serialStatus || "", item: [s.itemName, s.variantName].filter(Boolean).join(" "),
      godown: s.godownName || "", stockedOn: s.createdAt, available: s.serialStatus === "Available", history,
    });
  }
  return NextResponse.json({ serials: out });
});
