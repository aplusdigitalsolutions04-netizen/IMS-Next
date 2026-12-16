import { NextResponse } from "next/server";
import { authenticateRequest, requireCompany, requirePermission, ApiError } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { mysqlPool } from "@/lib/db";
import { ensureEcomOrderTables } from "@/lib/ecomMigration";
import { listOrderDocs, ensureDocsForOrder } from "@/lib/ecom/docs";

// The order's own pages (label + invoice) as a small PDF. An order read before documents were cut gets its
// document now if the uploaded file is still inside its 48 hours.
export const GET = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requirePermission(user, "ecomShipments", "You do not have permission to view e-commerce orders.");
  await ensureEcomOrderTables();
  const { id } = await params;
  const [[order]] = await mysqlPool.query("SELECT guid FROM ecom_orders WHERE guid = ? AND companyGuid = ?", [id, user.companyId]);
  if (!order) throw new ApiError(404, "Order not found.");
  await ensureDocsForOrder(user.companyId, id);
  return NextResponse.json({ data: await listOrderDocs(user.companyId, id), message: "Success" });
});
