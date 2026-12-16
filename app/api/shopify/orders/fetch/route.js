import { NextResponse } from "next/server";
import { authenticateRequest, requireCompany, requirePermission } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { fetchOldShopifyOrders } from "@/lib/shopifyBackfill";
import { runShopifyPoll } from "@/lib/shopifyPoll";
import { refreshShipments } from "@/lib/shopifyModule";
import { requireShopifyFirm } from "@/lib/shopifyFirms";

// "Fetch old orders" button of the Shopify inbox: brings orders already on Shopify into the inbox. body: { from: "yyyy-mm-dd", scope: "unshipped" | "all" }
export const POST = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requirePermission(user, "shopifyOrders", "You do not have permission to handle Shopify orders.");
  await requireShopifyFirm(user);
  const body = await parseJsonBody(request);
  // "Check delivery status now": ask the couriers about every shipped parcel of this company
  if (body.checkDelivery) {
    const r = await refreshShipments({ companyGuid: user.companyId });
    return NextResponse.json({ message: `${r.delivered} delivered, ${r.updated} updated`, ...r });
  }
  // "Check Shopify for changes": look back over the last days for new orders and changes made on Shopify
  if (body.checkChanges) {
    const r = await runShopifyPoll({ companyGuid: user.companyId, sinceDays: Number(body.days) || 7 });
    return NextResponse.json({ message: `${r.created} new, ${r.updated} changed`, ...r });
  }
  const result = await fetchOldShopifyOrders(user, { from: body.from, scope: body.scope });
  return NextResponse.json({ message: `${result.created} order(s) fetched`, ...result });
});
