import { NextResponse } from "next/server";
import { authenticateRequest, requireCompany, requirePermission, ApiError } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { requireQuotationFirm, getQuotation, toApiError } from "@/lib/quotations";
import { consumeRegen, refundRegen } from "@/lib/quotationRegen";
import { draftQuotationText } from "@/lib/quotationAi";

// "Write with AI": new wording for the subject, opening line, specification lines, terms and closing line. Numbers and totals are never written by the AI.
export const POST = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requirePermission(user, "quotations", "You do not have permission to use Quotations.");
  const body = await parseJsonBody(request);
  try {
    await requireQuotationFirm(user);
    if (!Array.isArray(body.items) || !body.items.length) throw new ApiError(400, "Add at least one item first.");
    if (!String(body.buyer || "").trim()) throw new ApiError(400, "Enter the buyer (To) first.");
    // writing again for an already saved quotation ("regenerate") is limited per user by an Admin
    let regen = null;
    const qg = body.quotationGuid ? String(body.quotationGuid) : "";
    if (qg) {
      await getQuotation(user.companyId, qg); // must be a quotation of this firm
      regen = await consumeRegen(user, qg);
    }
    try {
      const draft = await draftQuotationText(body, user);
      return NextResponse.json({ draft, regen });
    } catch (e) {
      if (qg) await refundRegen(user, qg); // the AI failed: this one does not count
      throw e;
    }
  } catch (err) {
    if (err instanceof ApiError) throw err;
    if (err.status) throw toApiError(err);
    throw new ApiError(502, `The AI could not write the text: ${err.message}`);
  }
});
