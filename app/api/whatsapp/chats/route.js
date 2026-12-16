import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireRoles, ApiError } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { ensureWhatsappTables } from "@/lib/whatsapp/db";

const adminOnly = (user) => requireRoles(user, [], "Only an Admin can manage WhatsApp.");

// Without ?chatId: the chat list (newest first). With ?chatId: that chat's messages (and marks it read).
export const GET = withErrorHandling(async (request) => {
  adminOnly(await authenticateRequest(request));
  await ensureWhatsappTables();
  const chatId = new URL(request.url).searchParams.get("chatId");
  if (!chatId) {
    const [rows] = await mysqlPool.query(`SELECT c.chatId, c.phone, c.name, c.lastBody, c.lastAt, c.unread, c.needsAgent, c.isSaved, (c.avatar IS NOT NULL AND c.avatar <> '') AS hasAvatar, c.avatarAt,
        EXISTS(SELECT 1 FROM whatsapp_messages m WHERE m.chatId = c.chatId AND m.orderGuid IS NOT NULL) AS hasOrder,
        EXISTS(SELECT 1 FROM whatsapp_messages m WHERE m.chatId = c.chatId AND m.unanswered = 1) AS hasQuery
       FROM whatsapp_chats c ORDER BY c.lastAt DESC LIMIT 200`);
    return NextResponse.json({ data: rows });
  }
  const [messages] = await mysqlPool.query("SELECT * FROM (SELECT * FROM whatsapp_messages WHERE chatId = ? ORDER BY id DESC LIMIT 200) t ORDER BY id ASC", [chatId]);
  await mysqlPool.query("UPDATE whatsapp_chats SET unread = 0 WHERE chatId = ?", [chatId]);
  return NextResponse.json({ data: messages });
});

// { chatId, action: "resume_bot" | "take_over" }
export const POST = withErrorHandling(async (request) => {
  adminOnly(await authenticateRequest(request));
  await ensureWhatsappTables();
  const { chatId, action } = await parseJsonBody(request);
  if (!chatId) throw new ApiError(400, "chatId is required");
  if (action === "mark_saved" || action === "mark_customer") {
    // a saved contact is chatted with normally (the bot answers only a message that starts with a special character); a customer always gets the bot
    await mysqlPool.query("UPDATE whatsapp_chats SET isSaved = ? WHERE chatId = ?", [action === "mark_saved" ? 1 : 2, chatId]);
    return NextResponse.json({ message: "Updated" });
  }
  if (action !== "resume_bot" && action !== "take_over") throw new ApiError(400, "Unknown action");
  await mysqlPool.query("UPDATE whatsapp_chats SET needsAgent = ? WHERE chatId = ?", [action === "take_over" ? 1 : 0, chatId]);
  return NextResponse.json({ message: "Updated" });
});
