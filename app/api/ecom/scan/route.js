import { NextResponse } from "next/server";
import { authenticateRequest, requireCompany, requirePermission, ApiError } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { findOrdersByCode, orderTimeline } from "@/lib/ecom/views";
import { findReturnByAwb } from "@/lib/ecom/returns";

// Scan an AWB, a return AWB or an Amazon Order ID: returns the order's summary and timeline.
// If the code matches more than one order, the list is returned so the user can choose.
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requirePermission(user, "ecomScan", "You do not have permission to scan orders.");

  const code = (new URL(request.url).searchParams.get("code") || "").trim();
  if (!code) throw new ApiError(400, "Scan or type an AWB or Order ID.");
  // A return AWB opens the order it was registered against.
  const ret = await findReturnByAwb(user.companyId, code);
  if (ret) return NextResponse.json({ ...(await orderTimeline(user.companyId, ret.orderGuid)), returnMatch: { guid: ret.guid, returnAwb: ret.returnAwb }, message: "Success" });
  const matches = await findOrdersByCode(user.companyId, code);
  if (!matches.length) throw new ApiError(404, `No order found for "${code}".`);
  if (matches.length > 1) return NextResponse.json({ matches, message: "Several orders match" });
  return NextResponse.json({ ...(await orderTimeline(user.companyId, matches[0].guid)), message: "Success" });
});
