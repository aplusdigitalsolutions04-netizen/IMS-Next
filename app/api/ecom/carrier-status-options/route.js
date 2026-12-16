import { NextResponse } from "next/server";
import { authenticateRequest, requireCompany } from "@/lib/auth";
import { requireAnyPermission } from "@/lib/ecomHelpers";
import { withErrorHandling } from "@/lib/apiResponse";
import { carrierStatusOptions } from "@/lib/ecom/carrierStatus";

// Active tracking statuses for the Returns dropdown ({ data }), and a code -> name map of all of them ({ all }).
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requireAnyPermission(user, ["ecomReturns", "ecomCarrierStatus"], "You do not have permission to view return tracking statuses.");
  return NextResponse.json({ ...(await carrierStatusOptions(user.companyId)), message: "Success" });
});
