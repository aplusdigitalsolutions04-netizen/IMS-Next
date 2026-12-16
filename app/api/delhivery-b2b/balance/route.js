import { NextResponse } from "next/server";
import { authenticateRequest, requireShippingAccess } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { getCourierBalance } from "@/lib/courierBalance";

// GET -> { configured, balance, minBalance, error } for Delhivery B2B (see lib/courierBalance.js)
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireShippingAccess(user);
  const { response, ...out } = await getCourierBalance("delhivery_b2b");
  return NextResponse.json(out);
});
