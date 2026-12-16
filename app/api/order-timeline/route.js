import { NextResponse } from "next/server";
import { authenticateRequest, requireCompany, requirePermission } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { listTimelineOrders } from "@/lib/orderTimeline";

// Every order of every platform (GeM, Flipkart, Other, ... and the Amazon label-import orders), newest first.
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requirePermission(user, "orderTimeline", "You do not have permission to view the order timeline.");

  const { searchParams } = new URL(request.url);
  const source = searchParams.get("source") || "";
  const data = await listTimelineOrders(user.companyId, {
    q: searchParams.get("q") || "", platform: searchParams.get("platform") || "", source: ["ims", "ecom"].includes(source) ? source : "",
    page: Math.max(1, Number(searchParams.get("page")) || 1), pageSize: Math.min(100, Math.max(1, Number(searchParams.get("pageSize")) || 25)),
  });
  return NextResponse.json({ ...data, message: "Success" });
});
