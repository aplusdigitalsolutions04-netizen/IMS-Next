import { NextResponse } from "next/server";
import { authenticateRequest, requireShippingAccess } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { estimateB2BFreight } from "@/lib/delhiveryB2B";

// POST { pincode, weightGrams, boxCount, dimensionsCm?: {l,b,h}, paymentMode, codAmount?, invoiceAmount }
// -> Delhivery's estimate of the freight for that shipment (an estimate; the final charge is known once the LR is picked up)
export const POST = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireShippingAccess(user);
  const b = await parseJsonBody(request);
  try {
    return NextResponse.json(await estimateB2BFreight(b));
  } catch (err) {
    if (err.status !== 400 || err.payload) console.error("[delhivery-b2b] freight estimate failed:", err.message, JSON.stringify(err.payload || null));
    return NextResponse.json({ message: err.message, response: err.payload || null }, { status: err.status || 500 });
  }
});
