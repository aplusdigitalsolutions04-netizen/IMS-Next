import { NextResponse } from "next/server";
import { authenticateRequest, requireCompany, ApiError } from "@/lib/auth";
import { requireAnyPermission } from "@/lib/ecomHelpers";
import { withErrorHandling } from "@/lib/apiResponse";
import { orderTimeline } from "@/lib/ecom/views";

// Everything that happened to one order (oldest first) and a summary card.
export const GET = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requireAnyPermission(user, ["ecomShipments", "ecomScan", "ecomStockOut"], "You do not have permission to view e-commerce orders.");
  const { id } = await params;

  const data = await orderTimeline(user.companyId, id);
  if (!data) throw new ApiError(404, "Order not found.");
  return NextResponse.json({ ...data, message: "Success" });
});
