import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireCompany, requirePermission } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { ensureEcomOrderTables } from "@/lib/ecomMigration";

// SKU list for the order screen's "link SKU" dropdown. Gated by the order permission so someone who
// works on orders does not also need SKU Master access just to pick a SKU.
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requirePermission(user, "ecomShipments", "You do not have permission to view e-commerce orders.");
  await ensureEcomOrderTables();

  const [rows] = await mysqlPool.query(
    `SELECT s.guid, s.platform, s.sku, s.productName, (s.itemVariantId IS NOT NULL) AS linked
     FROM ecom_sku_master s WHERE s.companyGuid = ? AND s.isActive = 1 AND s.deletedAt IS NULL ORDER BY s.sku LIMIT 1000`,
    [user.companyId]
  );
  return NextResponse.json({ data: rows, message: "Success" });
});
