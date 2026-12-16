import { NextResponse } from "next/server";
import { authenticateRequest, authorizeDispatchRequest, requireCompany } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { createShipment, getShipment } from "@/lib/indiaPostBooking";
import { assertBalanceAllowed } from "@/lib/courierBalance";
import { broadcastRealtimeEvent } from "@/lib/realtimeEvents";

// GET ?orderGuid= -> the shipment already created for the order (or null)
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  authorizeDispatchRequest(user, "GET", null);
  const orderGuid = new URL(request.url).searchParams.get("orderGuid");
  if (!orderGuid) return NextResponse.json({ message: "orderGuid is required" }, { status: 400 });
  const s = await getShipment(orderGuid, user.companyId);
  return NextResponse.json({
    shipment: s && { barcode: s.barcode, articleType: s.articleType, weight: s.weight, tariff: s.tariff, createdAt: s.createdAt, createdBy: s.createdBy },
  });
});

// POST { orderGuid, ...form } -> books the shipment with India Post and puts the barcode on the order
export const POST = withErrorHandling(async (request) => {
  const body = await parseJsonBody(request);
  const user = await authenticateRequest(request);
  requireCompany(user);
  authorizeDispatchRequest(user, "PUT", body); // needs dispatch-edit rights, same as editing the order
  if (!body.orderGuid) return NextResponse.json({ message: "orderGuid is required" }, { status: 400 });
  try {
    await assertBalanceAllowed("indiapost"); // refuses when the balance is below the minimum set in Courier Settings
    const result = await createShipment({ orderGuid: body.orderGuid, companyGuid: user.companyId, actor: user.username, input: body });
    broadcastRealtimeEvent(user.companyId, "dispatches");
    return NextResponse.json({ shipment: result }, { status: 201 });
  } catch (err) {
    console.error("[india-post] create shipment failed:", err.cause ? `${err.message}: ${err.cause.code || err.cause.message}` : err.message);
    return NextResponse.json({ message: err.cause ? `${err.message}: ${err.cause.code || err.cause.message}` : err.message, problems: err.problems }, { status: err.status || 502 });
  }
});
