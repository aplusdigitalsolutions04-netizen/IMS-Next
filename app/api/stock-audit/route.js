import { NextResponse } from "next/server";
import { authenticateRequest, requirePermission, resolveScopedCompanyGuid } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { serialAudit, nonSerialAudit } from "@/lib/stockAudit";

// Stock Audit: ?type=serial | nonserial &page &pageSize &q &action &user &from &to (YYYY-MM-DD) [&companyGuid]
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requirePermission(user, "stockAudit", "You do not have permission to view the stock audit.");
  const sp = new URL(request.url).searchParams;
  const opts = {
    companyGuid: resolveScopedCompanyGuid(user, request),
    page: Math.max(1, Number(sp.get("page")) || 1),
    pageSize: Math.min(200, Math.max(5, Number(sp.get("pageSize")) || 25)),
    q: (sp.get("q") || "").trim() || null,
    action: sp.get("action") || null,
    user: (sp.get("user") || "").trim() || null,
    from: sp.get("from") || null,
    to: sp.get("to") || null,
  };
  const result = sp.get("type") === "nonserial" ? await nonSerialAudit(opts) : await serialAudit(opts);
  return NextResponse.json({ ...result, page: opts.page, pageSize: opts.pageSize });
});
