import { NextResponse } from "next/server";
import { authenticateRequest, requireCompany, requireRoles } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { listDelhiveryLog, clearDelhiveryLog } from "@/lib/delhiveryLog";

// The latest Delhivery calls of this company (Admin): GET ?service=B2C|B2B&failed=1&limit=100. DELETE clears them.
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requireRoles(user, ["Admin"], "Only an Admin can see the Delhivery connection log.");
  const p = new URL(request.url).searchParams;
  return NextResponse.json(await listDelhiveryLog(user.companyId, { limit: p.get("limit") || 100, service: p.get("service") || "", onlyFailed: p.get("failed") === "1" }));
});

export const DELETE = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requireRoles(user, ["Admin"], "Only an Admin can clear the Delhivery connection log.");
  return NextResponse.json({ deleted: await clearDelhiveryLog(user.companyId) });
});
