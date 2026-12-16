import { NextResponse } from "next/server";
import { authenticateRequest, requireCompany, ApiError, requirePermission } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { correctStockOut, EcomInputError } from "@/lib/ecom/stockOut";

// Correct what was sent while the 48-hour window after Stock Out is open. The old Stock Out is reversed and
// a new one posted in one transaction. Same body as the Stock Out confirm; a line left out keeps what it was.
export const POST = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requirePermission(user, "ecomStockOut", "You do not have permission to correct e-commerce stock outs.");
  const { id } = await params;
  const body = await parseJsonBody(request);
  if (body.items !== undefined && !Array.isArray(body.items)) throw new ApiError(400, "items must be a list.");

  try {
    const result = await correctStockOut({
      companyGuid: user.companyId, orderGuid: id, inputs: body.items || [], actor: user.username || user.fullName || "user",
    });
    return NextResponse.json({ message: "Stock out corrected", ...result });
  } catch (err) {
    if (err instanceof EcomInputError) throw new ApiError(err.status, err.message);
    throw err;
  }
});
