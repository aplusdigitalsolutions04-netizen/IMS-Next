import { NextResponse } from "next/server";
import { authenticateRequest, requireCompany, requireRoles, ApiError } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { listForSetup, bulkSet, brandsAndCategories } from "@/lib/stockCheck";
import { logAudit } from "@/lib/auditTrail";
import { ensureAiImageColumns } from "@/lib/aiImages";

// Admin: every model with its stock-check settings (shown or hidden, GST %, selling price, picture), a page at a time
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requireRoles(user, ["Admin"], "Only an Admin can open the Stock Check setup.");
  await ensureAiImageColumns();
  const p = new URL(request.url).searchParams;
  const list = await listForSetup(user.companyId, { q: (p.get("q") || "").trim().slice(0, 100), brandId: p.get("brandId"), categoryId: p.get("categoryId"), visible: p.get("visible"), inStock: p.get("inStock") === "1", page: p.get("page"), limit: p.get("limit") });
  return NextResponse.json({ ...list, ...(p.get("withFilters") === "1" ? await brandsAndCategories(user.companyId) : {}) });
});

// body: { ids: [...] | filter: { q, brandId, categoryId, visible }, set: { visible?, gstRate?, sellingPrice? } }
export const PUT = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requireRoles(user, ["Admin"], "Only an Admin can change the Stock Check setup.");
  const body = await parseJsonBody(request);
  try {
    const { changed: n, filled } = await bulkSet(user.companyId, { ids: body.ids, filter: body.filter }, body.set || {}, user.username || "Admin");
    const what = Object.keys(body.set || {}).join(", ");
    if (n > 1 || what.includes("sellingPrice")) {
      await logAudit(request, user, { action: "Stock Check models changed", entityType: "setting", entityName: "Stock Check", summary: `${what} changed for ${n} model(s)` });
    }
    return NextResponse.json({ changed: n, filled });
  } catch (err) { throw err.status ? new ApiError(err.status, err.message) : err; }
});
