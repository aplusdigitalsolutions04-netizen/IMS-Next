import { mysqlPool } from "@/lib/db";
import { createNotification } from "@/lib/notifications";

// Tells the IMS users (Admins of the customer's company) that a WhatsApp customer needs a person.
// Never throws: a notification problem must not stop the bot from answering.
export async function notifyCustomerCare({ chatId, phone, name, kind = "agent" }) {
  try {
    // the company the customer deals with: the order they asked about, else the order on their number
    let companyGuid = null;
    const [[chat]] = await mysqlPool.query("SELECT lastOrderGuid FROM whatsapp_chats WHERE chatId = ?", [chatId]);
    if (chat?.lastOrderGuid) {
      const [[o]] = await mysqlPool.query("SELECT companyGuid FROM orders WHERE guid = ?", [chat.lastOrderGuid]);
      companyGuid = o?.companyGuid || null;
    }
    if (!companyGuid && phone) {
      const p = String(phone).replace(/\D/g, "").slice(-10);
      const [[o]] = await mysqlPool.query(
        `SELECT companyGuid FROM orders WHERE COALESCE(isDeleted, 0) = 0 AND (RIGHT(REGEXP_REPLACE(COALESCE(contactNumber,''), '[^0-9]', ''), 10) = ? OR RIGHT(REGEXP_REPLACE(COALESCE(altContactNumber,''), '[^0-9]', ''), 10) = ?) ORDER BY orderDate DESC LIMIT 1`,
        [p, p]
      );
      companyGuid = o?.companyGuid || null;
    }
    const who = [name, phone && `+${phone}`].filter(Boolean).join(" ") || "A customer";
    const media = kind === "media";
    await createNotification(mysqlPool, {
      targetRole: "Admin",
      companyGuid,
      title: media ? "Customer sent a photo / file on WhatsApp" : "Customer wants to talk to customer care",
      message: media ? `${who} sent a photo or file on WhatsApp. Please look at it and reply.` : `${who} asked to talk to customer care on WhatsApp. Automatic replies are paused in this chat - please reply to the customer.`,
      type: "warning",
      priority: media ? "medium" : "high",
      link: "/whatsapp",
    });
  } catch (e) {
    console.error("[whatsapp] customer care notification failed:", e.message);
  }
}
