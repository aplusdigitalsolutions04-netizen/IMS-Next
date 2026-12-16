import { NextResponse } from "next/server";
import { authenticateRequest, requireCompany, requirePermission } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { requireShopifyFirm } from "@/lib/shopifyFirms";
import { shipOptions } from "@/lib/shopifyModule";

// What the shipment form of a Shopify order offers to choose: the company's courier accounts and the pickup locations (warehouses).
// ?delhiveryAccount=<guid> lists the pickup locations of that Delhivery account.
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  await requireShopifyFirm(user);
  requirePermission(user, "shopifyOrders", "You do not have permission to handle Shopify orders.");
  const acc = new URL(request.url).searchParams.get("delhiveryAccount") || null;
  return NextResponse.json(await shipOptions(user, { delhiveryAccount: acc }));
});
