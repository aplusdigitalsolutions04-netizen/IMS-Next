import { NextResponse } from "next/server";
import { authenticateRequest, requireRoles } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { startShopifyOAuth } from "@/lib/shopifyOAuth";

// "Connect with Shopify": returns the Shopify page where the store's owner presses Allow. body: { clientId, clientSecret, origin }
export const POST = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  requireRoles(user, ["Admin"], "Only an Admin can manage Shopify stores.");
  const { guid } = await params;
  const body = await parseJsonBody(request);
  return NextResponse.json({ message: "Open the Shopify page to allow the app.", ...(await startShopifyOAuth(guid, body)) });
});
