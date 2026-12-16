import { NextResponse } from "next/server";
import { authenticateRequest, requireCompany, ApiError } from "@/lib/auth";
import { authorizeWarranty } from "@/lib/warrantyAuth";
import { withErrorHandling } from "@/lib/apiResponse";
import { skipTask } from "@/lib/orderMailTasks";

// "This mail is not needed": the task leaves the pending list (it is kept, marked Skipped).
export const POST = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  authorizeWarranty(user, "POST");
  const { id } = await params;
  const body = await request.json().catch(() => ({}));
  const ok = await skipTask({ companyGuid: user.companyId, taskGuid: id, actor: user.username || user.fullName, note: body?.note });
  if (!ok) throw new ApiError(404, "Pending mail task not found.");
  return NextResponse.json({ message: "Mail skipped" });
});
