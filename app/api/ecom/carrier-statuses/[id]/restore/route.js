import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireCompany, authorizeMasterDelete, ApiError } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";

export const POST = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  authorizeMasterDelete(user, "ecomCarrierStatus", "You do not have permission to restore return tracking statuses.");
  const { id } = await params;
  const [res] = await mysqlPool.query("UPDATE ecom_return_statuses SET deletedAt = NULL, deletedBy = NULL WHERE guid = ? AND companyGuid = ? AND deletedAt IS NOT NULL", [id, user.companyId]);
  if (!res.affectedRows) throw new ApiError(404, "Deleted status not found.");
  return NextResponse.json({ message: "Status restored" });
});
