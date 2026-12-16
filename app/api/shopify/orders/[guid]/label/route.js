import { NextResponse } from "next/server";
import { authenticateRequest, requireCompany, requirePermission } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { requireShopifyFirm } from "@/lib/shopifyFirms";
import { labelOf } from "@/lib/shopifyModule";

// The Delhivery label (PDF) of the order's shipment.
export const GET = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  await requireShopifyFirm(user);
  requirePermission(user, "shopifyOrders", "You do not have permission to handle Shopify orders.");
  const { guid } = await params;
  const pdf = await labelOf(user, guid);
  return new NextResponse(pdf, { headers: { "Content-Type": "application/pdf", "Content-Disposition": "inline; filename=\"label.pdf\"" } });
});
