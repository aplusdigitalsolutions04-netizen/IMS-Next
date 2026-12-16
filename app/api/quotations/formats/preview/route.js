import { NextResponse } from "next/server";
import { authenticateRequest, requireCompany, requirePermission } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { requireQuotationFirm, loadPdfAssets, toApiError } from "@/lib/quotations";
import { sampleQuotation } from "@/lib/quotationFormats";
import { buildQuotationPdf } from "@/lib/quotationPdf";

// Preview of a format (even one not saved yet) with made-up data and the firm's letterhead. Nothing is stored.
export const POST = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requirePermission(user, "quotations", "You do not have permission to use Quotations.");
  const body = await parseJsonBody(request);
  try {
    const firm = await requireQuotationFirm(user);
    const accent = /^#[0-9a-fA-F]{6}$/.test(String(body.accent || "")) ? body.accent : undefined;
    const q = sampleQuotation(body.config, { accent, showPrice: body.showPrice !== false });
    const assets = await loadPdfAssets(user.companyId);
    const pdf = await buildQuotationPdf(q, firm, assets);
    return new NextResponse(pdf, { headers: { "Content-Type": "application/pdf", "Content-Disposition": 'inline; filename="Format_preview.pdf"', "Cache-Control": "no-store" } });
  } catch (err) { throw toApiError(err); }
});
