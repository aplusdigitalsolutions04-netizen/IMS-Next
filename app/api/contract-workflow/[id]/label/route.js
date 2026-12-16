import { NextResponse } from "next/server";
import { authenticateRequest, requireCompany, requirePermission, ApiError } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { getBookedLabel } from "@/lib/contractWorkflowActions";

// GET ?awb= -> the address label PDF of a shipment booked from this contract's workflow
export const GET = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requirePermission(user, "contracts", "You do not have permission to access contracts.");
  const { id } = await params;
  const awb = String(new URL(request.url).searchParams.get("awb") || "").trim();
  if (!/^[A-Za-z0-9-]{6,40}$/.test(awb)) throw new ApiError(400, "A valid AWB is required.");
  const { pdf, name } = await getBookedLabel({ workflowGuid: id, user, awb });
  return new NextResponse(pdf, { headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${name}"` } });
});
