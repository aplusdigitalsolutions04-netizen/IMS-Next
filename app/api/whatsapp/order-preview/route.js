import { NextResponse } from "next/server";
import { authenticateRequest, requireRoles, ApiError } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { previewOrderMessage } from "@/lib/whatsapp/bot";

// Draft the message for an order (nothing is sent until the user presses Send on the page).
export const GET = withErrorHandling(async (request) => {
  requireRoles(await authenticateRequest(request), [], "Only an Admin can manage WhatsApp.");
  const sp = new URL(request.url).searchParams;
  const orderId = String(sp.get("orderId") || "").trim();
  if (!orderId) throw new ApiError(400, "Order ID is required");
  const kind = ["order_status", "order_tracking", "order_warranty", "order_payment", "order_installation"].includes(sp.get("kind")) ? sp.get("kind") : "order_status";
  const p = await previewOrderMessage(orderId, kind);
  if (!p) throw new ApiError(404, `No order found for "${orderId}"`);
  return NextResponse.json({ data: { orderGuid: p.order.guid, orderId: p.order.orderid, customer: p.order.customerName, phone: p.phone, text: p.text } });
});
