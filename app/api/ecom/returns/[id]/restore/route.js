import { NextResponse } from "next/server";
import { authenticateRequest, requireCompany, authorizeMasterDelete } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { mapEcomErrors } from "@/lib/ecomHelpers";
import { restoreReturn } from "@/lib/ecom/softDelete";

export const POST = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  authorizeMasterDelete(user, "ecomReturns", "You do not have permission to restore returns.");
  const { id } = await params;
  await mapEcomErrors(() => restoreReturn({ companyGuid: user.companyId, returnGuid: id, actor: user.username || user.fullName || "user" }));
  return NextResponse.json({ message: "Return restored" });
});
