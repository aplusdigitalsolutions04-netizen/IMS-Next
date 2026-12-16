import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireCompany, authorizeMasterDelete, ApiError } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { ensureEcomSkuTable } from "@/lib/ecomMigration";

export const POST = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  authorizeMasterDelete(user, "ecomSkuMaster", "You do not have permission to restore SKUs.");
  await ensureEcomSkuTable();
  const { id } = await params;
  const [res] = await mysqlPool.query("UPDATE ecom_sku_master SET deletedAt = NULL, deletedBy = NULL WHERE guid = ? AND companyGuid = ? AND deletedAt IS NOT NULL", [id, user.companyId]);
  if (!res.affectedRows) throw new ApiError(404, "Deleted SKU not found.");
  return NextResponse.json({ message: "SKU restored" });
});
