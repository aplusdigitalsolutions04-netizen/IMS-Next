import { NextResponse } from "next/server";
import { authenticateRequest, requireCompany, requirePermission } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { getMailDraft } from "@/lib/contractWorkflowActions";

// The Send Email box of a workflow stage starts from this: recipient, subject, body and the saved templates.
export const GET = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requirePermission(user, "contracts", "You do not have permission to access contracts.");
  const { id } = await params;
  return NextResponse.json(await getMailDraft({ workflowGuid: id, user }));
});
