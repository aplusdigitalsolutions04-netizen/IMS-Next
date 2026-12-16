import { NextResponse } from "next/server";
import { authenticateRequest, requireCompany, requirePermission, authorizeMasterWrite, ApiError } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { mapEcomErrors } from "@/lib/ecomHelpers";
import { receiveReturn } from "@/lib/ecom/returns";

// Record what physically arrived. A repeated idempotencyKey returns the first receipt instead of counting it twice.
export const POST = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  authorizeMasterWrite(user, "ecomReturns", { isCreate: true, denyMessage: "You do not have permission to receive returns." });
  const { id } = await params;
  const b = await parseJsonBody(request);
  const result = await mapEcomErrors(() => receiveReturn({
    companyGuid: user.companyId, returnGuid: id, qtyReceived: b.qtyReceived, receivedAt: b.receivedAt, receivedBy: b.receivedBy,
    packagingCondition: b.packagingCondition, productCondition: b.productCondition, receivedVariantId: b.receivedVariantId, receivedProductNote: b.receivedProductNote, idempotencyKey: b.idempotencyKey, actor: user.username || user.fullName || "user",
  }));
  return NextResponse.json({ message: result.duplicate ? "Already recorded" : "Receipt recorded", ...result }, { status: result.duplicate ? 200 : 201 });
});
