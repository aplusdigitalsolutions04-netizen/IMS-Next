import { NextResponse } from "next/server";
import { authenticateRequest, requireCompany, requirePermission } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { requireQuotationFirm, toApiError } from "@/lib/quotations";
import { restoreStandardFormats, listFormats } from "@/lib/quotationFormats";
import { logAudit } from "@/lib/auditTrail";

// Brings back any of the four standard formats that were deleted (by name; the ones that exist are left alone).
export const POST = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requirePermission(user, "quotations", "You do not have permission to use Quotations.");
  try {
    await requireQuotationFirm(user);
    await restoreStandardFormats(user.companyId, user.username || "");
    await logAudit(request, user, { action: "Quotation formats restored", entityType: "quotation", entityName: "Formats", summary: "Standard quotation formats were restored" });
    return NextResponse.json({ formats: await listFormats(user.companyId) });
  } catch (err) { throw toApiError(err); }
});
