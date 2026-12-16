import { NextResponse } from "next/server";
import { authenticateRequest, requireCompany, requirePermission, ApiError } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { getOrderDoc } from "@/lib/ecom/docs";

// Serves an order's cut document. ?download=1 forces a download; otherwise it opens inline (and can be printed).
export const GET = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requirePermission(user, "ecomShipments", "You do not have permission to view e-commerce orders.");
  const { docId } = await params;
  const d = await getOrderDoc(user.companyId, docId);
  if (!d) throw new ApiError(404, "Document not found.");
  const download = new URL(request.url).searchParams.get("download") === "1";
  return new NextResponse(d.buffer, {
    headers: {
      "Content-Type": d.mime,
      "Content-Disposition": `${download ? "attachment" : "inline"}; filename*=UTF-8''${encodeURIComponent(d.originalName)}`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
    },
  });
});
