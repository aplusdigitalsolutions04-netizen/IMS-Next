import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireCompany, requireEditPermission, ApiError } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { recordOrderEvent } from "@/lib/orderEvents";
import { broadcastRealtimeEvent } from "@/lib/realtimeEvents";

// Takes a Completed order back to Payment Pending (the payment was entered wrongly, or it never arrived). body: { orderGuid, reason }
// The payment of every item is moved to payments_reversed (amount, UTR, date, who reversed it, why), so nothing is lost but it no longer
// counts as received. Nothing else changes: the order stays delivered, only its payment is open again. Same people as "Edit Payment".
let ensured = false;
async function ensureTable() {
  if (ensured) return;
  await mysqlPool.query(`
    CREATE TABLE IF NOT EXISTS payments_reversed (
      guid CHAR(36) NOT NULL PRIMARY KEY,
      companyGuid CHAR(36) NOT NULL,
      orderGuid CHAR(36) NOT NULL,
      dispatchGuid CHAR(36) NULL,
      paymentDate DATE NULL,
      amount DECIMAL(18,2) NULL,
      utrId VARCHAR(255) NULL,
      paymentType VARCHAR(50) NULL,
      settlementDeduction DECIMAL(18,2) NULL,
      recordedAt TIMESTAMP NULL,
      reversedBy VARCHAR(128) NULL,
      reversedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      reason VARCHAR(500) NULL,
      INDEX idx_pr_order (orderGuid)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  ensured = true;
}

export const POST = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requireEditPermission(user, "allow_edit_billing");
  const { orderGuid, reason } = await parseJsonBody(request);
  const why = String(reason || "").trim().slice(0, 500);
  if (!orderGuid) throw new ApiError(400, "orderGuid is required.");
  if (!why) throw new ApiError(400, "Enter the reason for taking the order back to Payment Pending.");
  await ensureTable();

  const conn = await mysqlPool.getConnection();
  try {
    await conn.beginTransaction();
    const [[order]] = await conn.query("SELECT status FROM orders WHERE guid = ? AND companyGuid = ? AND isDeleted = 0 FOR UPDATE", [orderGuid, user.companyId]);
    if (!order) throw new ApiError(404, "Order not found.");
    if (order.status !== "Completed") throw new ApiError(400, `Only a Completed order can be moved back (this one is ${order.status}).`);
    const [items] = await conn.query("SELECT guid FROM order_items WHERE orderGuid = ? AND companyGuid = ?", [orderGuid, user.companyId]);
    const guids = items.map((i) => i.guid);
    let moved = 0;
    if (guids.length) {
      await conn.query(
        `INSERT INTO payments_reversed (guid, companyGuid, orderGuid, dispatchGuid, paymentDate, amount, utrId, paymentType, settlementDeduction, recordedAt, reversedBy, reason)
         SELECT UUID(), companyGuid, ?, dispatchGuid, paymentDate, amount, utrId, paymentType, settlementDeduction, createdAt, ?, ? FROM payments WHERE dispatchGuid IN (?) AND companyGuid = ?`,
        [orderGuid, user.username || user.fullName || null, why, guids, user.companyId]
      );
      const [del] = await conn.query("DELETE FROM payments WHERE dispatchGuid IN (?) AND companyGuid = ?", [guids, user.companyId]);
      moved = del.affectedRows;
    }
    await conn.query("UPDATE orders SET status = 'Payment Pending' WHERE guid = ? AND companyGuid = ?", [orderGuid, user.companyId]);
    await conn.commit();
    recordOrderEvent({ companyGuid: user.companyId, orderGuid, actor: user.username || user.fullName, type: "status_changed", title: "Moved back to Payment Pending", detail: `Payment reversed (${moved} record${moved === 1 ? "" : "s"} kept in history). Reason: ${why}` });
    broadcastRealtimeEvent(user.companyId, "orders");
    return NextResponse.json({ message: "The order is back in Payment Pending.", reversed: moved });
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
});
