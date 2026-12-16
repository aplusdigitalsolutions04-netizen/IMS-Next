import { NextResponse } from "next/server";
import { authenticateRequest, requireCompany, requireRoles } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { listLog, clearLog } from "@/lib/indiaPostLog";

// The latest India Post API calls of this company (Admin). DELETE clears them.
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requireRoles(user, ["Admin"], "Only an Admin can see the India Post API log.");
  return NextResponse.json({ rows: await listLog(user.companyId, new URL(request.url).searchParams.get("limit") || 40) });
});

export const DELETE = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requireRoles(user, ["Admin"], "Only an Admin can clear the India Post API log.");
  return NextResponse.json({ deleted: await clearLog(user.companyId) });
});
