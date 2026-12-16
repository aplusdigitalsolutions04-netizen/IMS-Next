import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, authorizeOrdersRequest, requireAuth, requireCompany, ApiError } from "@/lib/auth";
import { safeDate } from "@/lib/helpers";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { recordOrderEvent } from "@/lib/orderEvents";
import { ensurePaymentDateNullable } from "@/lib/paymentDate";

export const POST = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireAuth(user);
  requireCompany(user);
  authorizeOrdersRequest(user, "POST", new URL(request.url).pathname, null);

  const { itemIds, paymentDate, totalAmount, utrId, status, paymentType, settlementDeduction } = await parseJsonBody(request);
  if (!Array.isArray(itemIds) || !itemIds.length) throw new ApiError(400, "No items provided.");
  const numTotal = Number(totalAmount);
  const numDeduction = Number(settlementDeduction || 0);
  if (!Number.isFinite(numTotal) || numTotal < 0) throw new ApiError(400, "Invalid total amount.");
  if (!Number.isFinite(numDeduction) || numDeduction < 0) throw new ApiError(400, "Invalid settlement deduction amount.");

  if (!safeDate(paymentDate)) await ensurePaymentDateNullable(); // the received date is optional
  const paidOrders = new Set();
  const amtPerEvent = (numTotal / itemIds.length).toFixed(2);
  const conn = await mysqlPool.getConnection();
  try {
    await conn.beginTransaction();
    try {
      const amtPer = (numTotal / itemIds.length).toFixed(2);
      const dedPer = (numDeduction / itemIds.length).toFixed(2);
      for (const id of itemIds) {
        // Atomic upsert — same race (double-submit creating duplicate payment
        // rows) and same fix as app/api/orders/[id]/payment/route.js, backed
        // by the same unique constraint on payments(dispatchGuid, companyGuid).
        await conn.query(
          `INSERT INTO payments (guid,companyGuid,dispatchGuid,paymentDate,amount,utrId,paymentType,settlementDeduction)
           VALUES (UUID(),?,?,?,?,?,?,?)
           ON DUPLICATE KEY UPDATE paymentDate=VALUES(paymentDate), amount=VALUES(amount), utrId=VALUES(utrId), paymentType=VALUES(paymentType), settlementDeduction=VALUES(settlementDeduction)`,
          [user.companyId, id, safeDate(paymentDate), amtPer, utrId, paymentType || "Full", dedPer]
        );
        const [ir] = await conn.query("SELECT orderGuid FROM order_items WHERE guid=? AND companyGuid=?", [id, user.companyId]);
        if (ir.length) {
          paidOrders.add(ir[0].orderGuid);
          await conn.query("UPDATE orders SET status=? WHERE guid=? AND companyGuid=?", [status || "Completed", ir[0].orderGuid, user.companyId]);
          await conn.query("UPDATE order_logistics SET logisticsStatus=CASE WHEN logisticsStatus!='Delivered' THEN 'Delivered' ELSE logisticsStatus END WHERE orderGuid=? AND companyGuid=?", [ir[0].orderGuid, user.companyId]);
        }
      }
      await conn.commit();
    } catch (e) {
      await conn.rollback();
      throw e;
    }
  } finally {
    conn.release();
  }
  for (const orderGuid of paidOrders) {
    recordOrderEvent({ companyGuid: user.companyId, orderGuid, actor: user.username || user.fullName, type: "payment_recorded",
      title: "Payment recorded (batch)", detail: `₹${amtPerEvent} per item${utrId ? ` · UTR ${utrId}` : ""}` });
  }
  return NextResponse.json({ message: "Batch payment recorded successfully" });
});
