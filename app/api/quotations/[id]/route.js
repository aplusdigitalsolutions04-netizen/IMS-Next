import { NextResponse } from "next/server";
import { authenticateRequest, requireCompany, requirePermission } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { requireQuotationFirm, getQuotation, updateQuotation, deleteQuotation, toApiError } from "@/lib/quotations";
import { computeQuotation } from "@/lib/quotationMath";
import { regenStatus } from "@/lib/quotationRegen";
import { logAudit } from "@/lib/auditTrail";

const PERM = "quotations";
const DENY = "You do not have permission to use Quotations.";

const gate = async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requirePermission(user, PERM, DENY);
  await requireQuotationFirm(user);
  return user;
};

export const GET = withErrorHandling(async (request, { params }) => {
  try {
    const user = await gate(request);
    const { id } = await params;
    const q = await getQuotation(user.companyId, id);
    return NextResponse.json({ quotation: q, calc: computeQuotation(q.items, q.gstMode), regen: await regenStatus(user, id) });
  } catch (err) { throw toApiError(err); }
});

export const PUT = withErrorHandling(async (request, { params }) => {
  try {
    const user = await gate(request);
    const { id } = await params;
    const res = await updateQuotation(user.companyId, id, await parseJsonBody(request));
    await logAudit(request, user, { action: "Quotation edited", entityType: "quotation", entityId: id, entityName: res.quotationNo, summary: `Quotation ${res.quotationNo} was edited` });
    return NextResponse.json({ message: "Saved", ...res });
  } catch (err) { throw toApiError(err); }
});

export const DELETE = withErrorHandling(async (request, { params }) => {
  try {
    const user = await gate(request);
    const { id } = await params;
    const q = await getQuotation(user.companyId, id);
    await deleteQuotation(user.companyId, id);
    await logAudit(request, user, { action: "Quotation deleted", entityType: "quotation", entityId: id, entityName: q.quotationNo, summary: `Quotation ${q.quotationNo} was deleted` });
    return NextResponse.json({ message: "Deleted" });
  } catch (err) { throw toApiError(err); }
});
