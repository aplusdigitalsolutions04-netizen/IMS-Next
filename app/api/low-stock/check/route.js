import { NextResponse } from "next/server";
import { authenticateRequest, requireCompany, requirePermission } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { runLowStockCheck } from "@/lib/lowStock";

// "Check now": runs the low stock check for the active company and sends the alerts that are due.
export const POST = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requirePermission(user, "lowStockAlerts", "You do not have permission to use Low Stock Alerts.");
  return NextResponse.json(await runLowStockCheck({ companyGuid: user.companyId }));
});
