import { recordShipmentAccount, useShipmentAccount } from "@/lib/courierShipmentAccounts";
import { NextResponse } from "next/server";
import { authenticateRequest, requireShippingAccess } from "@/lib/auth";
import { fetchB2CLabelPdf } from "@/lib/delhivery";
import { withErrorHandling } from "@/lib/apiResponse";

const SIZES = ["A4", "4R"];

// GET ?waybill=...&size=A4|4R -> the shipping label (packing slip) PDF of a Delhivery B2C shipment
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireShippingAccess(user);
  const params = new URL(request.url).searchParams;
  const waybill = String(params.get("waybill") || "").trim();
  if (!/^[A-Za-z0-9-]{6,40}$/.test(waybill)) return NextResponse.json({ message: "A valid waybill is required." }, { status: 400 });
  await useShipmentAccount(waybill);
  const size = SIZES.includes(params.get("size")) ? params.get("size") : "A4";

  try {
    const pdf = await fetchB2CLabelPdf(waybill, size);
    return new NextResponse(pdf, { headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${waybill}.pdf"` } });
  } catch (err) {
    return NextResponse.json({ message: err.message, response: err.payload || null }, { status: err.status || 500 });
  }
});
