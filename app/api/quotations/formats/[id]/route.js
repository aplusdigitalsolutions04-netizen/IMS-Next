import { NextResponse } from "next/server";
import { authenticateRequest, requireCompany, requirePermission } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { requireQuotationFirm, toApiError } from "@/lib/quotations";
import { updateFormat, deleteFormat, getFormat } from "@/lib/quotationFormats";
import { logAudit } from "@/lib/auditTrail";

const gate = async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requirePermission(user, "quotations", "You do not have permission to use Quotations.");
  await requireQuotationFirm(user);
  return user;
};

export const PUT = withErrorHandling(async (request, { params }) => {
  try {
    const user = await gate(request);
    const { id } = await params;
    const f = await updateFormat(user.companyId, id, await parseJsonBody(request));
    await logAudit(request, user, { action: "Quotation format edited", entityType: "quotation", entityId: id, entityName: f.name, summary: `Quotation format "${f.name}" was edited` });
    return NextResponse.json(f);
  } catch (err) { throw toApiError(err); }
});

// Quotations already made with a format keep their own copy of it, so deleting is safe.
export const DELETE = withErrorHandling(async (request, { params }) => {
  try {
    const user = await gate(request);
    const { id } = await params;
    const f = await getFormat(user.companyId, id);
    await deleteFormat(user.companyId, id);
    await logAudit(request, user, { action: "Quotation format deleted", entityType: "quotation", entityId: id, entityName: f?.name || "", summary: `Quotation format "${f?.name || id}" was deleted` });
    return NextResponse.json({ message: "Deleted" });
  } catch (err) { throw toApiError(err); }
});
