import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireCompany } from "@/lib/auth";
import { requireAnyPermission } from "@/lib/ecomHelpers";
import { withErrorHandling } from "@/lib/apiResponse";
import { ensureEcomStockOutTables } from "@/lib/ecomMigration";

// Active reasons for the Stock Out dropdown, so the people who stock out orders do not also need
// the Reason master permission.
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requireAnyPermission(user, ["ecomStockOut", "ecomReasons"], "You do not have permission to view reasons.");
  await ensureEcomStockOutTables();

  const [rows] = await mysqlPool.query(
    "SELECT guid, name FROM ecom_reasons WHERE companyGuid = ? AND isActive = 1 AND deletedAt IS NULL ORDER BY sortOrder ASC, name ASC",
    [user.companyId]
  );
  return NextResponse.json({ data: rows, message: "Success" });
});
