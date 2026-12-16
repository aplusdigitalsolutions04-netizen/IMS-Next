import { NextResponse } from "next/server";
import { authenticateRequest, requireCompany, requireAuth, isSuperUser, ApiError } from "@/lib/auth";
import { normalizeRole } from "@/lib/helpers";
import { withErrorHandling } from "@/lib/apiResponse";
import { reopenWindow, EcomInputError } from "@/lib/ecom/stockOut";

// Admin only: open the 48-hour correction window of a stocked-out order again.
export const POST = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requireAuth(user);
  if (!isSuperUser(normalizeRole(user.role))) throw new ApiError(403, "Only an admin can reopen the correction window.");
  const { id } = await params;

  try {
    const result = await reopenWindow({ companyGuid: user.companyId, orderGuid: id, actor: user.username || user.fullName || "user" });
    return NextResponse.json({ message: "Correction window reopened", ...result });
  } catch (err) {
    if (err instanceof EcomInputError) throw new ApiError(err.status, err.message);
    throw err;
  }
});
