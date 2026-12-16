import { NextResponse } from "next/server";
import { authenticateRequest, requireCompany, requirePermission } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { requireQuotationFirm, getQuotation, loadPdfAssets, toApiError } from "@/lib/quotations";
import { buildQuotationPdf } from "@/lib/quotationPdf";

// The quotation as a PDF with the letterhead of the firm (header / footer / signature / stamp from Quotations > Settings).
export const GET = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requirePermission(user, "quotations", "You do not have permission to use Quotations.");
  try {
    const firm = await requireQuotationFirm(user);
    const { id } = await params;
    const q = await getQuotation(user.companyId, id);
    const assets = await loadPdfAssets(user.companyId);
    const pdf = await buildQuotationPdf(q, firm, assets);
    const name = `Quotation_${q.quotationNo.replace(/[^\w.-]+/g, "_")}.pdf`;
    return new NextResponse(pdf, { headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${name}"`, "Cache-Control": "no-store" } });
  } catch (err) { throw toApiError(err); }
});
