import { NextResponse } from "next/server";
import { authenticateRequest, authorizeDispatchRequest, requireCompany } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { indiaPostReady } from "@/lib/indiaPost";
import { getBookingConfig, bookingMissingConfig, barcodesLeft } from "@/lib/indiaPostBooking";

// What the Create Shipment form needs: whether booking is set up, the sender defaults, and barcodes left.
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  authorizeDispatchRequest(user, "GET", null);
  const c = await getBookingConfig();
  // Speed Post (SPP) and Business Parcel (IPP) each have their own contract and barcode series
  const services = {};
  for (const sv of ["SP", "BP"]) {
    const missing = await bookingMissingConfig(sv);
    services[sv] = { ready: missing.length === 0, missing, barcodesLeft: missing.length === 0 ? await barcodesLeft(sv) : null };
  }
  return NextResponse.json({
    configured: await indiaPostReady(),
    bookingReady: services.SP.ready || services.BP.ready,
    missing: services.SP.ready ? services.BP.missing : services.SP.missing,
    services,
    sender: c.sender,
    dropoffOfficeId: c.dropoffOfficeId,
    barcodesLeft: services.SP.barcodesLeft,
  });
});
