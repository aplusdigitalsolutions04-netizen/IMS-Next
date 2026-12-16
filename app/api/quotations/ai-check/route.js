import { NextResponse } from "next/server";
import { authenticateRequest, requireCompany, requirePermission, ApiError } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { requireQuotationFirm, toApiError } from "@/lib/quotations";
import { checkQuotationText } from "@/lib/quotationAi";

// "Check with AI": the wording typed by hand (specifications, terms, extra sections, subject ...) is checked against the product and the
// given facts. The reply holds the corrected text and a list of what was changed and why. Prices and totals are never touched.
export const POST = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requirePermission(user, "quotations", "You do not have permission to use Quotations.");
  const body = await parseJsonBody(request);
  try {
    await requireQuotationFirm(user);
    if (!Array.isArray(body.items) || !body.items.length) throw new ApiError(400, "Add at least one item first.");
    return NextResponse.json({ result: await checkQuotationText(body, user) });
  } catch (err) {
    if (err instanceof ApiError) throw err;
    if (err.status) throw toApiError(err);
    throw new ApiError(502, `The AI could not check the text: ${err.message}`);
  }
});
