import { NextResponse } from "next/server";
import { authenticateRequest, requireCompany, requirePermission } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { searchVariants } from "@/lib/lowStock";

// ?q= : items of the active company that are not watched yet, to pick from when adding one.
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requirePermission(user, "lowStockAlerts", "You do not have permission to use Low Stock Alerts.");
  const q = new URL(request.url).searchParams.get("q") || "";
  return NextResponse.json({ items: await searchVariants(user.companyId, q) });
});
