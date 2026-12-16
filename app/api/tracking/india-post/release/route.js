import { NextResponse } from "next/server";
import { authenticateRequest, authorizeDispatchRequest, requireCompany } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { releaseShipment } from "@/lib/indiaPostBooking";
import { broadcastRealtimeEvent } from "@/lib/realtimeEvents";

// POST { orderGuid, reason? } -> the shipment was cancelled at the India Post portal: release it here so the order can be booked again.
// (India Post's cancel happens on their site; this only brings IMS in step: the barcode stays used, the tracking ID leaves the order.)
export const POST = withErrorHandling(async (request) => {
  const body = await parseJsonBody(request);
  const user = await authenticateRequest(request);
  requireCompany(user);
  authorizeDispatchRequest(user, "PUT", body); // same rights as editing the order in Dispatch
  if (!body.orderGuid) return NextResponse.json({ message: "orderGuid is required" }, { status: 400 });
  try {
    const barcode = await releaseShipment({ orderGuid: body.orderGuid, companyGuid: user.companyId, actor: user.username || user.fullName, reason: body.reason });
    broadcastRealtimeEvent(user.companyId, "dispatches");
    return NextResponse.json({ message: `Shipment ${barcode} released. The order can be booked again.`, barcode });
  } catch (err) {
    return NextResponse.json({ message: err.message }, { status: err.status || 500 });
  }
});
