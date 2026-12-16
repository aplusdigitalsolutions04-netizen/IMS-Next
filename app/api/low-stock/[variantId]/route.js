import { NextResponse } from "next/server";
import { authenticateRequest, requireCompany, requirePermission, ApiError } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { setLevel } from "@/lib/lowStock";

// body: { level } - a whole number to watch this item at that quantity, or null / "" to stop watching it.
export const PUT = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requirePermission(user, "lowStockAlerts", "You do not have permission to use Low Stock Alerts.");
  const { variantId } = await params;
  const { level } = await parseJsonBody(request);
  try {
    return NextResponse.json({ message: "Saved", ...(await setLevel(request, user, variantId, level)) });
  } catch (err) {
    if (err.status) throw new ApiError(err.status, err.message);
    throw err;
  }
});
