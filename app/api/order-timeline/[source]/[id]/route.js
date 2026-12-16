import { NextResponse } from "next/server";
import { authenticateRequest, requireCompany, requirePermission, ApiError } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { getOrderTimeline } from "@/lib/orderTimeline";

// One order's summary, stage strip and timeline. source: "ims" (orders table) or "ecom" (label-import orders).
export const GET = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requirePermission(user, "orderTimeline", "You do not have permission to view the order timeline.");
  const { source, id } = await params;
  if (!["ims", "ecom"].includes(source)) throw new ApiError(400, "Unknown order source.");

  const data = await getOrderTimeline(user.companyId, source, id);
  if (!data) throw new ApiError(404, "Order not found.");
  return NextResponse.json({ ...data, message: "Success" });
});
