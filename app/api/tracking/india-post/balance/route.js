import { NextResponse } from "next/server";
import { authenticateRequest, authorizeDispatchRequest, requireCompany } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { getCourierBalance } from "@/lib/courierBalance";

// GET -> { configured, balance, minBalance, error } for India Post (see lib/courierBalance.js)
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  authorizeDispatchRequest(user, "GET", null);
  const { response, ...out } = await getCourierBalance("indiapost");
  return NextResponse.json(out);
});
