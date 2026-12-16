import { recordShipmentAccount, useShipmentAccount } from "@/lib/courierShipmentAccounts";
import { NextResponse } from "next/server";
import { authenticateRequest, requireAuth } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { delhiveryB2BRequest, pickDeep } from "@/lib/delhiveryB2B";

// GET ?lrn=... -> latest status of a B2B shipment (Delhivery gives only the latest status, no history)
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireAuth(user);
  const lrn = String(new URL(request.url).searchParams.get("lrn") || "").trim();
  if (!lrn) return NextResponse.json({ message: "lrn is required." }, { status: 400 });
  await useShipmentAccount(lrn);
  try {
    const result = await delhiveryB2BRequest(`/lrn/track?lrnum=${encodeURIComponent(lrn)}`);
    const status = pickDeep(result, /^(status|current_status|lr_status)$/i);
    if (!status) return NextResponse.json({ message: "No tracking data found for this LR number.", response: result }, { status: 404 });
    return NextResponse.json({
      waybill: lrn,
      status: String(status),
      statusLocation: pickDeep(result, /^(location|status_location|current_location|city)$/i) || "",
      statusDateTime: pickDeep(result, /^(status_date|status_datetime|updated_at|timestamp|date_time|scan_datetime)$/i) || "",
      response: result,
    });
  } catch (err) {
    return NextResponse.json({ message: err.message, response: err.payload || null }, { status: err.status || 500 });
  }
});
