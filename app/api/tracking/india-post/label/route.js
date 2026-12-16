import { NextResponse } from "next/server";
import { authenticateRequest, authorizeDispatchRequest, requireCompany } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { getShipment, fetchLabelPdf } from "@/lib/indiaPostBooking";

// GET ?orderGuid= -> address label PDF for the order's India Post shipment
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  authorizeDispatchRequest(user, "GET", null);
  const orderGuid = new URL(request.url).searchParams.get("orderGuid");
  if (!orderGuid) return NextResponse.json({ message: "orderGuid is required" }, { status: 400 });
  const shipment = await getShipment(orderGuid, user.companyId);
  if (!shipment) return NextResponse.json({ message: "No India Post shipment has been created for this order." }, { status: 404 });
  try {
    const pdf = await fetchLabelPdf(shipment);
    return new NextResponse(pdf, { headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${shipment.barcode}.pdf"` } });
  } catch (err) {
    return NextResponse.json({ message: err.cause ? `${err.message}: ${err.cause.code || err.cause.message}` : err.message }, { status: 502 });
  }
});
