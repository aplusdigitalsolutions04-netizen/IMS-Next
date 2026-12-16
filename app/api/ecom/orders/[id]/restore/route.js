import { NextResponse } from "next/server";
import { authenticateRequest, requireCompany } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { mapEcomErrors, authorizeOrderDelete } from "@/lib/ecomHelpers";
import { restoreOrder } from "@/lib/ecom/softDelete";

export const POST = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  authorizeOrderDelete(user, "You do not have permission to restore e-commerce orders.");
  const { id } = await params;
  await mapEcomErrors(() => restoreOrder({ companyGuid: user.companyId, orderGuid: id, actor: user.username || user.fullName || "user" }));
  return NextResponse.json({ message: "Order restored" });
});
