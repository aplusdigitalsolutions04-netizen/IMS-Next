import { NextResponse } from "next/server";
import { authenticateRequest, requireShippingAccess } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { delhiveryRequest } from "@/lib/delhivery";
import { delhiveryB2BRequest, pickDeep } from "@/lib/delhiveryB2B";

// GET ?waybill= -> { mode: "B2C" | "B2B" | "" }: which Delhivery account (parcel or freight) a saved tracking ID belongs to,
// so labels, tracking and cancel use the right one for a shipment that was booked earlier.
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireShippingAccess(user);
  const id = String(new URL(request.url).searchParams.get("waybill") || "").trim();
  if (!/^[A-Za-z0-9-]{4,40}$/.test(id)) return NextResponse.json({ mode: "" });
  try {
    const r = await delhiveryRequest(`/api/v1/packages/json/?waybill=${encodeURIComponent(id)}`);
    if (r?.ShipmentData?.[0]?.Shipment?.AWB) return NextResponse.json({ mode: "B2C" });
  } catch { /* not a parcel waybill, or B2C is not set up */ }
  try {
    const r = await delhiveryB2BRequest(`/lrn/track?lrnum=${encodeURIComponent(id)}`);
    if (pickDeep(r, /^(status|current_status|lr_status)$/i)) return NextResponse.json({ mode: "B2B" });
  } catch { /* not an LR number, or B2B is not set up */ }
  return NextResponse.json({ mode: "" });
});
