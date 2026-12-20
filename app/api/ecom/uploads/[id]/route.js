import { NextResponse } from "next/server";
import { authenticateRequest, requireCompany, authorizeMasterDelete } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { mapEcomErrors } from "@/lib/ecomHelpers";
import { softDeleteUpload } from "@/lib/ecom/softDelete";

// Soft delete a file entry and the orders read from it that were not stocked out. Restore: POST .../restore.
export const DELETE = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  authorizeMasterDelete(user, "ecomUploads", "You do not have permission to delete uploaded files.");
  const { id } = await params;
  const out = await mapEcomErrors(() => softDeleteUpload({ companyGuid: user.companyId, uploadGuid: id, actor: user.username || user.fullName || "user" }));
  return NextResponse.json({ message: "File deleted", ...out });
});
