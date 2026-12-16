import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireCompany, hasAllCompaniesAccess } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { serialHistory } from "@/lib/serialHistory";

// The top-bar search across EVERY company the user may see (the screen already searches the active company on its own).
//   GET ?q=<serial number, or order id / GeM id>  ->  { matches: [{ kind, companyGuid, companyName, ... }] }
// Serials are matched exactly; orders by order id (exact first, then "contains"). A user without all-companies access only
// searches the companies they belong to.
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  const q = String(new URL(request.url).searchParams.get("q") || "").trim();
  if (q.length < 3) return NextResponse.json({ matches: [] });

  const [companies] = hasAllCompaniesAccess(user)
    ? await mysqlPool.query("SELECT guid, name FROM companies")
    : await mysqlPool.query("SELECT c.guid, c.name FROM user_companies uc JOIN companies c ON c.guid = uc.companyGuid WHERE uc.userGuid = ?", [user.id]);
  const guids = companies.map((c) => c.guid);
  if (!guids.length) return NextResponse.json({ matches: [] });
  const nameOf = new Map(companies.map((c) => [c.guid, c.name]));
  const matches = [];
  // prices only for people who may see them (Admin, or the Billing permission)
  const seesMoney = String(user.role || "").toLowerCase() === "admin" || !!user.permissions?.includes("billing");

  // a serial number (exact)
  const [serials] = await mysqlPool.query(
    `SELECT s.guid, s.serialId, s.companyGuid, s.serialNumber, s.serialStatus, s.createdAt, s.landingPrice, itv.variantName, itm.itemName, g.godownName
     FROM inventorystockinserial s LEFT JOIN inventoryitemvariant itv ON itv.itemVariantId = s.itemVariantId
     LEFT JOIN inventoryitemmaster itm ON itm.itemId = itv.itemId LEFT JOIN godowns g ON g.guid = s.godownGuid
     WHERE s.serialNumber = ? AND s.isDeleted = 0 AND s.companyGuid IN (?) LIMIT 10`,
    [q, guids]
  );
  for (const s of serials) {
    matches.push({
      kind: "serial", companyGuid: s.companyGuid, companyName: nameOf.get(s.companyGuid) || "", title: s.serialNumber,
      model: [s.itemName, s.variantName].filter(Boolean).join(" "), status: s.serialStatus || "", godown: s.godownName || "", stockedOn: s.createdAt,
      landingPrice: seesMoney && s.landingPrice != null ? Number(s.landingPrice) : null,
      history: await serialHistory({ guid: s.guid, serialId: s.serialId }),
    });
  }

  // an order id: exact matches first, then ones that contain it
  const [orders] = await mysqlPool.query(
    `SELECT o.guid, o.orderid, o.platform, o.status, o.orderDate, o.companyGuid,
            (SELECT COUNT(*) FROM order_items oi WHERE oi.orderGuid = o.guid) AS items
     FROM orders o WHERE o.isDeleted = 0 AND o.companyGuid IN (?) AND (o.orderid = ? OR o.orderid LIKE ?)
     ORDER BY (o.orderid = ?) DESC, o.orderDate DESC LIMIT 15`,
    [guids, q, `%${q}%`, q]
  );
  for (const o of orders) {
    const m = { kind: "order", companyGuid: o.companyGuid, companyName: nameOf.get(o.companyGuid) || "", title: o.orderid, platform: o.platform || "", status: o.status || "", orderDate: o.orderDate, items: Number(o.items) || 0 };
    // the order's own details (the first few matches only)
    if (matches.filter((x) => x.kind === "order").length < 5) {
      const [[d]] = await mysqlPool.query(
        `SELECT o.customerName, o.consigneeName, o.shippingAddress, o.address, o.buyerAddress, o.contactNumber, o.gstNumber, o.invoiceNumber, o.invoiceDate, o.dispatchDate,
                ol.courierPartner, ol.trackingId, ol.logisticsStatus, ol.deliveredDate, ol.lastDeliveryDate
         FROM orders o LEFT JOIN order_logistics ol ON ol.orderGuid = o.guid WHERE o.guid = ?`, [o.guid]
      ).catch(() => [[null]]);
      const [items] = await mysqlPool.query(
        `SELECT oi.quantity, oi.sellingPrice, s.serialNumber, s.serialStatus, COALESCE(itv.variantName, '') AS model
         FROM order_items oi LEFT JOIN inventorystockinserial s ON s.guid = oi.serialNumberGuid
         LEFT JOIN inventoryitemvariant itv ON itv.itemVariantId = COALESCE(oi.itemVariantId, oi.modelGuid) WHERE oi.orderGuid = ? LIMIT 30`, [o.guid]
      ).catch(() => [[]]);
      Object.assign(m, {
        customer: d?.customerName || d?.consigneeName || "", consignee: d?.consigneeName || "", address: d?.shippingAddress || d?.address || d?.buyerAddress || "", contact: d?.contactNumber || "", gst: d?.gstNumber || "",
        invoiceNumber: d?.invoiceNumber || "", invoiceDate: d?.invoiceDate || null, dispatchDate: d?.dispatchDate || null,
        courier: d?.courierPartner || "", trackingId: d?.trackingId || "", logisticsStatus: d?.logisticsStatus || "", deliveredDate: d?.deliveredDate || null, lastDeliveryDate: d?.lastDeliveryDate || null,
        lines: items.map((i) => ({ model: i.model || "", serial: i.serialNumber || "", quantity: Number(i.quantity) || 1, status: i.serialStatus || "", price: seesMoney ? Number(i.sellingPrice) || 0 : null })),
      });
    }
    matches.push(m);
  }

  return NextResponse.json({ matches });
});
