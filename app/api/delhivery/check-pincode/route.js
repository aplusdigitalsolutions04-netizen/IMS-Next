import { NextResponse } from "next/server";
import { authenticateRequest, requireShippingAccess } from "@/lib/auth";
import { checkB2CPincode } from "@/lib/delhivery";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";

// Expects: { pincode, weightGrams?, paymentMode?: 'Prepaid'|'COD', codAmount? }
// Checks serviceability for the destination pincode, and — if serviceable —
// also fetches the freight charge estimate from the configured shipper
// pincode to that destination.
export const POST = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireShippingAccess(user);

  const input = await parseJsonBody(request);
  try {
    return NextResponse.json(await checkB2CPincode(input));
  } catch (err) {
    return NextResponse.json({ message: err.message, response: err.payload || null }, { status: err.status || 500 });
  }
});
