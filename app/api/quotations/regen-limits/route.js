import { NextResponse } from "next/server";
import { authenticateRequest, requireCompany, requireRoles } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { toApiError } from "@/lib/quotations";
import { overview, saveLimits } from "@/lib/quotationRegen";
import { logAudit } from "@/lib/auditTrail";

// Admin only: how many times each user may regenerate a quotation with AI (a number, 0 = never, or unlimited).
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requireRoles(user, ["Admin"], "Only an Admin can see the regeneration limits.");
  return NextResponse.json(await overview());
});

export const PUT = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requireRoles(user, ["Admin"], "Only an Admin can change the regeneration limits.");
  const body = await parseJsonBody(request);
  try {
    const res = await saveLimits(body, user.username || "Admin");
    await logAudit(request, user, { action: "Quotation regeneration limits changed", entityType: "setting", entityName: "Quotations", summary: "Quotation regeneration limits were changed" });
    return NextResponse.json(res);
  } catch (err) { throw toApiError(err); }
});
