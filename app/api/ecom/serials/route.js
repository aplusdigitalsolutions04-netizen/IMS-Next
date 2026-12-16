import { NextResponse } from "next/server";
import { authenticateRequest, requireCompany, requirePermission, ApiError } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { listAvailableSerials } from "@/lib/ecom/stockOut";

// Available serial numbers of one Item Master variant, for the Stock Out serial picker.
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requirePermission(user, "ecomStockOut", "You do not have permission to stock out e-commerce orders.");

  const { searchParams } = new URL(request.url);
  const variantId = searchParams.get("variantId");
  if (!variantId) throw new ApiError(400, "variantId is required.");
  const data = await listAvailableSerials(user.companyId, variantId, (searchParams.get("q") || "").trim());
  return NextResponse.json({ data, message: "Success" });
});
