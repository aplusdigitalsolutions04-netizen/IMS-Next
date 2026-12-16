import { NextResponse } from "next/server";
import { authenticateRequest, requireCompany, requirePermission } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { requireQuotationFirm, suggestNumber, toApiError } from "@/lib/quotations";

export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requirePermission(user, "quotations", "You do not have permission to use Quotations.");
  try {
    await requireQuotationFirm(user);
    return NextResponse.json({ quotationNo: await suggestNumber(user.companyId, new URL(request.url).searchParams.get("date") || new Date()) });
  } catch (err) { throw toApiError(err); }
});
