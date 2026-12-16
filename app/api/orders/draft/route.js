import { NextResponse } from "next/server";
import { authenticateRequest, requirePermission, requireCompany } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { createDraftOrder } from "@/lib/draftOrders";

// Creates a "Draft" order straight from a Contract's extracted data (see lib/draftOrders.js for what that does).
export const POST = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  // Creating a draft straight from a contract is Contracts-tab work, not
  // general Order Processing — "contracts" view access is enough on its own
  // (unlike the rest of Order Processing, which stays gated behind the
  // separate allow_create_order/allow_edit_order_processing edit-flags).
  requirePermission(user, "contracts", "You do not have permission to create order drafts.");

  const rawBody = await parseJsonBody(request);
  const { orderId } = await createDraftOrder(user, rawBody);
  return NextResponse.json({ message: "Order draft created successfully.", orderId }, { status: 201 });
});
