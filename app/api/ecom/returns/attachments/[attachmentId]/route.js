import { NextResponse } from "next/server";
import { authenticateRequest, requireCompany, requirePermission, ApiError } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { getAttachment } from "@/lib/ecom/returns";

export const GET = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requirePermission(user, "ecomReturns", "You do not have permission to view returns.");
  const { attachmentId } = await params;
  const a = await getAttachment(user.companyId, attachmentId);
  if (!a) throw new ApiError(404, "File not found.");
  return new NextResponse(a.buffer, {
    headers: {
      "Content-Type": a.mime,
      "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(a.originalName)}`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
    },
  });
});
