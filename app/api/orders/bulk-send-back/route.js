import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, authorizeOrdersRequest, requireAuth, requireCompany, ApiError } from "@/lib/auth";
import { createNotification } from "@/lib/notifications";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { recordOrderEvent } from "@/lib/orderEvents";
import { ensureShipmentsTable } from "@/lib/indiaPostBooking";
import { ensureOrderRemarksColumns } from "@/lib/orderRemarks";

export const PUT = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireAuth(user);
  requireCompany(user);
  authorizeOrdersRequest(user, "PUT", new URL(request.url).pathname, null);

  const { items, removeInvoice, removeEwayBill } = await parseJsonBody(request);
  if (!Array.isArray(items) || !items.length) throw new ApiError(400, "No items provided");

  // An order with a live India Post shipment cannot go back to billing: the parcel is booked at India Post and would be left
  // orphaned (and its barcode stuck on the order). The shipment has to be cancelled / released first. Checked for every order
  // before anything is changed, so a mixed batch is not half done.
  await ensureShipmentsTable();
  await ensureOrderRemarksColumns();
  const guids = items.map((i) => i.id).filter(Boolean);
  if (guids.length) {
    const [live] = await mysqlPool.query(
      `SELECT s.barcode, o.orderid FROM india_post_shipments s JOIN orders o ON o.guid = s.orderGuid AND o.companyGuid = s.companyGuid
       WHERE s.orderGuid IN (?) AND s.companyGuid = ? AND s.cancelledAt IS NULL`, [guids, user.companyId]);
    if (live.length) {
      const list = live.map((r) => `${r.orderid} (${r.barcode})`).join(", ");
      throw new ApiError(409, `India Post shipment is already created for ${list}. Cancel the shipment first (Release shipment in the order's India Post tab), then send the order back to billing.`);
    }
  }

  // Same for Delhivery: an order on Delhivery with a tracking ID (waybill) must have that shipment cancelled first.
  if (guids.length) {
    const [dl] = await mysqlPool.query(
      `SELECT DISTINCT o.orderid, ol.trackingId FROM order_logistics ol JOIN orders o ON o.guid = ol.orderGuid AND o.companyGuid = ol.companyGuid
       WHERE ol.orderGuid IN (?) AND ol.companyGuid = ? AND ol.courierPartner LIKE '%delhivery%' AND ol.trackingId IS NOT NULL AND ol.trackingId <> ''`, [guids, user.companyId]);
    if (dl.length) {
      const list = dl.map((r) => `${r.orderid} (${r.trackingId})`).join(", ");
      throw new ApiError(409, `Delhivery shipment is already created for ${list}. Cancel the shipment first (Cancel shipment in Dispatch), then send the order back to billing.`);
    }
  }

  const notified = new Set();
  for (const item of items) {
    const { id: orderGuid, cancelReason: remarks = "" } = item;
    const [oRows] = await mysqlPool.query("SELECT orderid, dispatchedBy FROM orders WHERE guid=? AND companyGuid=?", [orderGuid, user.companyId]);
    const orderId = oRows[0]?.orderid || "Unknown Order";
    const dispatchedBy = oRows[0]?.dispatchedBy || null;

    await mysqlPool.query("UPDATE orders SET status=?, remarks=?, freightCharges=0, sendBackReason=?, sendBackBy=?, sendBackAt=NOW() WHERE guid=? AND companyGuid=?",
      ["Send for Billing", remarks, String(remarks || "").replace(/^Sent back from Dispatch:\s*/, "").trim().slice(0, 2000) || null, user.username || user.fullName || null, orderGuid, user.companyId]);
    await mysqlPool.query("UPDATE order_logistics SET logisticsStatus=NULL, trackingId=NULL, courierPartner=NULL WHERE orderGuid=? AND companyGuid=?", [orderGuid, user.companyId]);
    recordOrderEvent({ companyGuid: user.companyId, orderGuid, actor: user.username || user.fullName, type: "sent_back", title: "Sent back to billing", detail: remarks || null });

    if (!notified.has(orderId)) {
      notified.add(orderId);
      let creatorGuid = null;
      if (dispatchedBy) {
        const [cr] = await mysqlPool.query("SELECT userid FROM users WHERE username=?", [dispatchedBy]);
        if (cr.length) creatorGuid = String(cr[0].userid);
      }
      await createNotification(mysqlPool, { targetRole: "Admin", title: "Order Sent Back to Billing", message: `Order ${orderId} sent back to billing. Reason: ${remarks}`, type: "warning", link: "/billing", companyGuid: user.companyId });
      await createNotification(mysqlPool, { targetEditFlag: "allow_edit_billing", title: "Order Sent Back to Billing", message: `Order ${orderId} sent back by Dispatch. Reason: ${remarks}`, type: "warning", link: "/billing", companyGuid: user.companyId });
      if (creatorGuid) await createNotification(mysqlPool, { targetUserGuid: creatorGuid, title: "Order Sent Back to Billing", message: `Order ${orderId} has been sent back to billing. Reason: ${remarks}`, type: "warning", link: "/billing", companyGuid: user.companyId });
    }

    if (removeInvoice || removeEwayBill) {
      const clauses = [];
      if (removeInvoice) clauses.push("invoiceNumber=NULL", "invoiceFilename=NULL");
      if (removeEwayBill) clauses.push("ewayBillNumber=NULL", "ewayBillFilename=NULL");
      if (clauses.length) await mysqlPool.query(`UPDATE orders SET ${clauses.join(",")} WHERE guid=? AND companyGuid=?`, [orderGuid, user.companyId]);
    }
  }
  return NextResponse.json({ message: "Orders sent back to billing successfully" });
});
