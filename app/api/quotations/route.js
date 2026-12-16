import { NextResponse } from "next/server";
import { authenticateRequest, requireCompany, requirePermission } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { requireQuotationFirm, listQuotations, createQuotation, toApiError } from "@/lib/quotations";
import { logAudit } from "@/lib/auditTrail";

const PERM = "quotations";
const DENY = "You do not have permission to use Quotations.";

// ?q &from &to (quotation date, YYYY-MM-DD)
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requirePermission(user, PERM, DENY);
  try {
    await requireQuotationFirm(user);
    const sp = new URL(request.url).searchParams;
    return NextResponse.json({ data: await listQuotations(user.companyId, { q: sp.get("q"), from: sp.get("from"), to: sp.get("to") }) });
  } catch (err) { throw toApiError(err); }
});

export const POST = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requirePermission(user, PERM, DENY);
  const body = await parseJsonBody(request);
  try {
    await requireQuotationFirm(user);
    const res = await createQuotation(user.companyId, body, user.fullName || user.username);
    await logAudit(request, user, { action: "Quotation created", entityType: "quotation", entityId: res.guid, entityName: res.quotationNo, summary: `Quotation ${res.quotationNo} for ${body.buyerName || ""}` });
    return NextResponse.json({ message: "Saved", ...res }, { status: 201 });
  } catch (err) { throw toApiError(err); }
});
