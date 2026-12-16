import { NextResponse } from "next/server";
import { authenticateRequest, requireCompany, ApiError, requirePermission } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { confirmStockOut, EcomInputError } from "@/lib/ecom/stockOut";

// Confirm an order: the user has checked quantity and price, so its Stock Out is posted now.
// body: { items: [{ guid, sentVariantId?, sentQty?, reasonGuid?, remark?, serialIds? }] }
// A line left out (or with no changes) is sent exactly as ordered.
export const POST = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requirePermission(user, "ecomStockOut", "You do not have permission to stock out e-commerce orders.");
  const { id } = await params;
  const body = await parseJsonBody(request);
  if (body.items !== undefined && !Array.isArray(body.items)) throw new ApiError(400, "items must be a list.");

  try {
    const result = await confirmStockOut({
      companyGuid: user.companyId, orderGuid: id, inputs: body.items || [], actor: user.username || user.fullName || "user",
    });
    return NextResponse.json({ message: "Stocked out", ...result });
  } catch (err) {
    if (err instanceof EcomInputError) throw new ApiError(err.status, err.message);
    throw err;
  }
});
