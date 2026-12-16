import { NextResponse } from "next/server";
import { authenticateRequest, requireCompany, requireShippingAccess, ApiError } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { COURIER_PROVIDERS } from "@/lib/courierFields";
import { listCourierAccounts } from "@/lib/courierSettings";

// GET ?provider=delhivery_b2c -> the accounts Dispatch can book with for the current company: { accounts: [{ guid, name, isDefault }] }.
// Empty = the company has no accounts of its own and the shared settings are used (nothing to pick).
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requireShippingAccess(user);
  const provider = new URL(request.url).searchParams.get("provider");
  if (!COURIER_PROVIDERS[provider]) throw new ApiError(400, "Unknown courier.");
  return NextResponse.json({ accounts: await listCourierAccounts(user.companyId, provider) });
});
