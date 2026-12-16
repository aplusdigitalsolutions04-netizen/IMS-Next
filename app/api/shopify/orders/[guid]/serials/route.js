import { NextResponse } from "next/server";
import { authenticateRequest, requireCompany, requirePermission } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { requireShopifyFirm } from "@/lib/shopifyFirms";
import { availableSerials } from "@/lib/shopifyModule";

// Available serial numbers of an item, for picking them at Stock Out. ?variantId=...&q=...
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  await requireShopifyFirm(user);
  requirePermission(user, "shopifyOrders", "You do not have permission to handle Shopify orders.");
  const sp = new URL(request.url).searchParams;
  const variantId = String(sp.get("variantId") || "");
  if (!variantId) return NextResponse.json({ data: [] });
  return NextResponse.json({ data: await availableSerials(user.companyId, variantId, String(sp.get("q") || "").trim().slice(0, 60)) });
});
