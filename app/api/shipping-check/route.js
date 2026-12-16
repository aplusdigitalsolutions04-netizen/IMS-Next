import { NextResponse } from "next/server";
import { authenticateRequest, requireShippingAccess } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { getCourierValues } from "@/lib/courierSettings";
import { quoteAll } from "@/lib/shippingQuote";

// GET -> the pickup pincodes saved in Courier Settings, to pre-fill the "from" pincode
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireShippingAccess(user);
  const [ip, b2c, b2b] = await Promise.all([getCourierValues("indiapost"), getCourierValues("delhivery_b2c"), getCourierValues("delhivery_b2b")]);
  const ok = (v) => (/^\d{6}$/.test(v || "") ? v : "");
  return NextResponse.json({ defaults: { indiapost: ok(ip.senderPincode), delhivery_b2c: ok(b2c.shipperPincode), delhivery_b2b: ok(b2b.senderPincode) } });
});

// POST { sourcePincode?, pincode, weightGrams, boxCount?, l?, b?, h? (cm), paymentMode?: 'Prepaid'|'COD', codAmount?, invoiceAmount? }
// -> serviceability + freight from India Post (Speed Post, Business Parcel), Delhivery B2C and Delhivery B2B
export const POST = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireShippingAccess(user);
  const body = await parseJsonBody(request);
  const b = {
    pincode: String(body.pincode || "").trim(),
    sourcePincode: /^\d{6}$/.test(String(body.sourcePincode || "").trim()) ? String(body.sourcePincode).trim() : "",
    weightGrams: Math.round(Number(body.weightGrams)),
    boxCount: Math.max(1, Math.floor(Number(body.boxCount) || 1)),
    l: Number(body.l) || 0, b: Number(body.b) || 0, h: Number(body.h) || 0,
    paymentMode: body.paymentMode === "COD" ? "COD" : "Prepaid",
    codAmount: Number(body.codAmount) || 0,
    invoiceAmount: Number(body.invoiceAmount) || 0,
  };
  if (!/^\d{6}$/.test(b.pincode)) return NextResponse.json({ message: "Delivery pincode must be 6 digits." }, { status: 400 });
  if (!(b.weightGrams > 0)) return NextResponse.json({ message: "Weight is required." }, { status: 400 });

  return NextResponse.json({ results: await quoteAll(b) });
});
