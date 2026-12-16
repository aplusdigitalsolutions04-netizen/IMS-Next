import { NextResponse } from "next/server";
import { authenticateRequest, requireCompany, requirePermission } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { requireQuotationFirm, duplicateQuotation, toApiError } from "@/lib/quotations";

// A copy with today's date and the next number (the reference is cleared, so it must be entered again).
export const POST = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requirePermission(user, "quotations", "You do not have permission to use Quotations.");
  try {
    await requireQuotationFirm(user);
    const { id } = await params;
    return NextResponse.json({ message: "Copied", ...(await duplicateQuotation(user.companyId, id, user.fullName || user.username)) }, { status: 201 });
  } catch (err) { throw toApiError(err); }
});
