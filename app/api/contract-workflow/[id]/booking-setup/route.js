import { NextResponse } from "next/server";
import { authenticateRequest, requireCompany, requirePermission } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { getBookingSetup } from "@/lib/contractWorkflowActions";

// The courier booking form of a workflow stage starts from this: the receiver from the contract and which couriers are set up.
export const GET = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requirePermission(user, "contracts", "You do not have permission to access contracts.");
  const { id } = await params;
  return NextResponse.json(await getBookingSetup({ workflowGuid: id, user }));
});
