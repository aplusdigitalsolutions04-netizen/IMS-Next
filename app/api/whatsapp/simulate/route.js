import { NextResponse } from "next/server";
import { authenticateRequest, requireRoles, ApiError } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { handleIncoming } from "@/lib/whatsapp/bot";

// Test the bot without WhatsApp: pretend `phone` sent `text`, return the reply. Nothing is sent or saved.
export const POST = withErrorHandling(async (request) => {
  requireRoles(await authenticateRequest(request), [], "Only an Admin can manage WhatsApp.");
  const { phone, text, session } = await parseJsonBody(request);
  if (!String(text || "").trim()) throw new ApiError(400, "Message is required");
  const r = await handleIncoming({ chatKey: `sim:${session || phone || "x"}`, phone: phone || "", text: String(text) });
  return NextResponse.json({ data: r });
});
