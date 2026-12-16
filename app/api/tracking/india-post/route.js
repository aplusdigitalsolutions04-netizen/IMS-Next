import { NextResponse } from "next/server";
import { authenticateRequest, authorizeDispatchRequest, requireCompany } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { indiaPostReady } from "@/lib/indiaPost";
import { syncIndiaPost, getStoredTracking } from "@/lib/indiaPostSync";

// GET ?orderGuid=  -> last stored India Post events for the order
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  authorizeDispatchRequest(user, "GET", null);
  const orderGuid = new URL(request.url).searchParams.get("orderGuid");
  if (!orderGuid) return NextResponse.json({ message: "orderGuid is required" }, { status: 400 });
  const tracking = await getStoredTracking(orderGuid, user.companyId);
  return NextResponse.json({ configured: await indiaPostReady(), tracking });
});

// POST { orderGuid }  -> fetch fresh events from India Post, save them, update the order's logistics status
export const POST = withErrorHandling(async (request) => {
  const body = await parseJsonBody(request);
  const user = await authenticateRequest(request);
  requireCompany(user);
  authorizeDispatchRequest(user, "GET", null);
  if (!body.orderGuid) return NextResponse.json({ message: "orderGuid is required" }, { status: 400 });
  if (!(await indiaPostReady())) return NextResponse.json({ message: "India Post is not set up. Fill in Settings > Courier Settings > India Post." }, { status: 400 });

  let result;
  try {
    result = await syncIndiaPost({ orderGuids: [body.orderGuid], companyGuid: user.companyId, actor: user.username });
  } catch (err) {
    // Node's fetch reports network problems only as "fetch failed"; the real reason (ECONNRESET, ENOTFOUND, timeout...) is in err.cause.
    const reason = err.cause ? `${err.message}: ${err.cause.code || ""} ${err.cause.message || ""}`.trim() : err.message;
    console.error("[india-post] refresh failed:", reason);
    return NextResponse.json({ message: reason }, { status: 502 });
  }
  const tracking = await getStoredTracking(body.orderGuid, user.companyId);
  return NextResponse.json({ result, tracking });
});
