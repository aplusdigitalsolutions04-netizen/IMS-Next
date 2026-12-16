import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireAuth, requireCompany } from "@/lib/auth";
import { authorizeInventory } from "@/lib/inventoryAuth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { postStockOut, prepareStockOut } from "@/lib/stockOutPosting";

// The posting itself (header, detail, serial rows, stock, combos, FIFO batches) lives in
// lib/stockOutPosting.js so the E-commerce Stock Out queue shares one implementation with this screen.
export const POST = withErrorHandling(async (request) => {
  const body = await parseJsonBody(request);
  const user = await authenticateRequest(request);
  authorizeInventory(user, "POST");
  requireAuth(user);
  requireCompany(user);

  const { RefNo, OrderId, TrackingId, IssueDate, IssuedBy, Items, invoiceFile, packingCost, freightCost, commission, platformId } = body;

  await prepareStockOut();
  const connection = await mysqlPool.getConnection();
  let soId;
  try {
    await connection.beginTransaction();
    ({ stockOutId: soId } = await postStockOut(connection, {
      companyGuid: user.companyId, refNo: RefNo, orderId: OrderId, trackingId: TrackingId, issueDate: IssueDate, issuedBy: IssuedBy,
      invoiceFile, packingCost, freightCost, commission, platformId, items: Items,
    }));
    await connection.commit();
  } catch (err) {
    await connection.rollback();
    throw err;
  } finally {
    connection.release();
  }
  return NextResponse.json({ message: "Success", stockOutId: soId });
});
