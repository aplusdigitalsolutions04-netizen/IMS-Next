import { NextResponse } from "next/server";
import { authenticateRequest, requireCompany, authorizeMasterDelete } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { mapEcomErrors } from "@/lib/ecomHelpers";
import { restoreUpload } from "@/lib/ecom/softDelete";

export const POST = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  authorizeMasterDelete(user, "ecomUploads", "You do not have permission to restore uploaded files.");
  const { id } = await params;
  const out = await mapEcomErrors(() => restoreUpload({ companyGuid: user.companyId, uploadGuid: id, actor: user.username || user.fullName || "user" }));
  return NextResponse.json({ message: "File restored", ...out });
});
