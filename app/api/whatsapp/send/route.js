import { NextResponse } from "next/server";
import { authenticateRequest, requireRoles, ApiError } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { sendText } from "@/lib/whatsapp/service";

export const POST = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireRoles(user, [], "Only an Admin can manage WhatsApp.");
  const { to, text, orderGuid } = await parseJsonBody(request);
  if (!to) throw new ApiError(400, "Number is required");
  const chatId = await sendText(to, text, { sentBy: user.name || user.email || user.id || null, orderGuid: orderGuid || null });
  return NextResponse.json({ message: "Sent", chatId });
});
