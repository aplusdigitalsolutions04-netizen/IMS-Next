import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireRoles } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { ensureWhatsappTables } from "@/lib/whatsapp/db";

// The numbers on top of the WhatsApp page.
export const GET = withErrorHandling(async (request) => {
  requireRoles(await authenticateRequest(request), [], "Only an Admin can manage WhatsApp.");
  await ensureWhatsappTables();
  const one = async (sql) => Number((await mysqlPool.query(sql))[0][0].n) || 0;
  const [totalChats, activeChats, botChats, agentChats, orderUpdates, autoReplies] = await Promise.all([
    one("SELECT COUNT(*) AS n FROM whatsapp_chats"),
    one("SELECT COUNT(*) AS n FROM whatsapp_chats WHERE lastAt > NOW() - INTERVAL 1 DAY"),
    one("SELECT COUNT(DISTINCT chatId) AS n FROM whatsapp_messages WHERE direction = 'out' AND isBot = 1 AND chatId NOT IN (SELECT chatId FROM whatsapp_chats WHERE needsAgent = 1)"),
    one("SELECT COUNT(*) AS n FROM whatsapp_chats WHERE needsAgent = 1 OR chatId IN (SELECT chatId FROM whatsapp_messages WHERE direction = 'out' AND isBot = 0 AND sentBy IS NOT NULL AND sentBy <> 'Dispatch notice')"),
    one("SELECT COUNT(*) AS n FROM whatsapp_messages WHERE direction = 'out' AND orderGuid IS NOT NULL"),
    one("SELECT COUNT(*) AS n FROM whatsapp_messages WHERE direction = 'out' AND isBot = 1"),
  ]);
  const pct = (n) => (totalChats ? Math.round((n / totalChats) * 100) : 0);
  return NextResponse.json({ data: { totalChats, activeChats, botChats, botPct: pct(botChats), agentChats, agentPct: pct(agentChats), orderUpdates, autoReplies } });
});
