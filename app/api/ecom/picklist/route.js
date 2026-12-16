import { NextResponse } from "next/server";
import { authenticateRequest, requireCompany, requirePermission, ApiError } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { pickList } from "@/lib/ecom/views";

// Units to pick per SKU for orders that are not stocked out yet. scope: pending (default) | today | all
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requirePermission(user, "ecomPickList", "You do not have permission to view the pick list.");

  const scope = new URL(request.url).searchParams.get("scope") || "pending";
  if (!["pending", "today", "all"].includes(scope)) throw new ApiError(400, "Unknown scope.");
  const q = (new URL(request.url).searchParams.get("q") || "").trim().slice(0, 100);
  return NextResponse.json({ ...(await pickList(user.companyId, scope, q)), message: "Success" });
});
