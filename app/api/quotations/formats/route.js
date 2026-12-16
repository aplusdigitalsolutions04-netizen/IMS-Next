import { NextResponse } from "next/server";
import { authenticateRequest, requireCompany, requirePermission } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { requireQuotationFirm, toApiError } from "@/lib/quotations";
import { listFormats, createFormat, DEFAULT_CONFIG, COLUMN_LABELS } from "@/lib/quotationFormats";
import { logAudit } from "@/lib/auditTrail";

const gate = async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requirePermission(user, "quotations", "You do not have permission to use Quotations.");
  await requireQuotationFirm(user);
  return user;
};

// The format master: formats designed on Quotations > Formats.
export const GET = withErrorHandling(async (request) => {
  try {
    const user = await gate(request);
    return NextResponse.json({ formats: await listFormats(user.companyId), defaults: DEFAULT_CONFIG, columnLabels: COLUMN_LABELS });
  } catch (err) { throw toApiError(err); }
});

export const POST = withErrorHandling(async (request) => {
  try {
    const user = await gate(request);
    const f = await createFormat(user.companyId, await parseJsonBody(request), user.username || "");
    await logAudit(request, user, { action: "Quotation format created", entityType: "quotation", entityId: f.guid, entityName: f.name, summary: `Quotation format "${f.name}" was created` });
    return NextResponse.json(f, { status: 201 });
  } catch (err) { throw toApiError(err); }
});
