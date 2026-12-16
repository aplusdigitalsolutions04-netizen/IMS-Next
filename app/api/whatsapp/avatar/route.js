import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireRoles, ApiError } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { ensureWhatsappTables } from "@/lib/whatsapp/db";
import { refreshAvatar } from "@/lib/whatsapp/service";

// ?chatId=...  ->  { data: "data:image/jpeg;base64,..." | null }. Fetches the photo from WhatsApp first when it is missing or about a week old.
export const GET = withErrorHandling(async (request) => {
  requireRoles(await authenticateRequest(request), [], "Only an Admin can manage WhatsApp.");
  await ensureWhatsappTables();
  const chatId = new URL(request.url).searchParams.get("chatId");
  if (!chatId) throw new ApiError(400, "chatId is required");
  await refreshAvatar(chatId).catch(() => {});
  const [[row]] = await mysqlPool.query("SELECT avatar FROM whatsapp_chats WHERE chatId = ?", [chatId]);
  return NextResponse.json({ data: row?.avatar || null });
});
