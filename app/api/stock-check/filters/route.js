import { NextResponse } from "next/server";
import { authenticateRequest, requireCompany, requirePermission } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { brandsAndCategories } from "@/lib/stockCheck";

export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requirePermission(user, "stockCheck", "You do not have permission to use Stock Check.");
  return NextResponse.json(await brandsAndCategories(user.companyId));
});
