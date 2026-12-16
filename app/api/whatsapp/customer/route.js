import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireRoles, ApiError } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { ensureWhatsappTables } from "@/lib/whatsapp/db";

// The right-hand panel of the chat screen: who the customer is, their orders (matched by mobile number), the team's notes and what happened in the chat.
export const GET = withErrorHandling(async (request) => {
  requireRoles(await authenticateRequest(request), [], "Only an Admin can manage WhatsApp.");
  await ensureWhatsappTables();
  const chatId = new URL(request.url).searchParams.get("chatId");
  if (!chatId) throw new ApiError(400, "chatId is required");
  const [[chat]] = await mysqlPool.query("SELECT chatId, phone, name, needsAgent, isSaved, lastAt FROM whatsapp_chats WHERE chatId = ?", [chatId]);
  if (!chat) throw new ApiError(404, "Chat not found");

  const p = String(chat.phone || "").replace(/\D/g, "").slice(-10);
  let orders = [];
  if (p.length === 10) {
    [orders] = await mysqlPool.query(
      `SELECT o.guid, o.orderid, o.platform, o.status, o.orderDate, o.customerName, o.consigneeName, o.buyerEmail, o.consigneeEmail, o.shippingAddress, o.address,
              ol.courierPartner, ol.trackingId, ol.logisticsStatus, c.name AS companyName
       FROM orders o LEFT JOIN order_logistics ol ON ol.orderGuid = o.guid LEFT JOIN companies c ON c.guid = o.companyGuid
       WHERE COALESCE(o.isDeleted, 0) = 0 AND COALESCE(o.status, '') <> 'Draft'
         AND (RIGHT(REGEXP_REPLACE(COALESCE(o.contactNumber,''), '[^0-9]', ''), 10) = ? OR RIGHT(REGEXP_REPLACE(COALESCE(o.altContactNumber,''), '[^0-9]', ''), 10) = ?)
       ORDER BY o.orderDate DESC LIMIT 10`, [p, p]
    );
  }
  if (orders.length) {
    const [items] = await mysqlPool.query(
      `SELECT oi.orderGuid, oi.quantity, itv.variantName AS modelName, ib.brandName
       FROM order_items oi
       LEFT JOIN inventorystockinserial s ON oi.serialNumberGuid = s.guid
       LEFT JOIN inventoryitemvariant itv ON COALESCE(oi.itemVariantId, s.itemVariantId) = itv.itemVariantId
       LEFT JOIN inventoryitemmaster iim ON itv.itemId = iim.itemId
       LEFT JOIN inventorybrandmaster ib ON iim.brandId = ib.brandId
       WHERE oi.orderGuid IN (?)`, [orders.map((o) => o.guid)]
    );
    for (const o of orders) {
      const mine = items.filter((i) => i.orderGuid === o.guid);
      o.items = mine.map((i) => `${[i.brandName, i.modelName].filter(Boolean).join(" ") || "Item"} × ${i.quantity || 1}`);
    }
  }
  const first = orders[0];
  const customer = {
    name: chat.name || first?.consigneeName || first?.customerName || "",
    phone: chat.phone,
    email: first?.buyerEmail || first?.consigneeEmail || "",
    companies: [...new Set(orders.map((o) => o.companyName).filter(Boolean))],
    location: String(first?.shippingAddress || first?.address || "").replace(/\s+/g, " ").trim().slice(0, 120),
    isSaved: chat.isSaved === 1,
    needsAgent: !!chat.needsAgent,
  };
  orders = orders.map(({ shippingAddress, address, buyerEmail, consigneeEmail, ...o }) => o);

  const [notes] = await mysqlPool.query("SELECT id, note, createdBy, createdAt FROM whatsapp_notes WHERE chatId = ? ORDER BY id DESC LIMIT 100", [chatId]);

  // what happened: the first message, customer-care requests, the team's replies, dispatch messages and photos
  const [msgs] = await mysqlPool.query(
    `SELECT id, direction, body, isBot, sentBy, matchedBy, mediaType, createdAt FROM whatsapp_messages WHERE chatId = ? AND (
       id = (SELECT MIN(id) FROM whatsapp_messages WHERE chatId = ?) OR mediaType IS NOT NULL OR sentBy IS NOT NULL OR matchedBy IS NOT NULL OR unanswered = 1)
     ORDER BY id DESC LIMIT 25`, [chatId, chatId]
  );
  const activity = msgs.map((m) => {
    let title;
    if (m.mediaType) title = `Customer sent a ${m.mediaType === "ptt" ? "voice note" : m.mediaType}`;
    else if (m.direction === "in") title = m.matchedBy || m.body ? `Customer: ${String(m.body).slice(0, 60)}` : "Customer wrote";
    else if (m.sentBy === "Dispatch notice") title = "Dispatch details sent";
    else if (m.sentBy) title = `${m.sentBy} replied`;
    else title = "Automatic reply sent";
    return { id: m.id, title, at: m.createdAt };
  });
  return NextResponse.json({ data: { customer, orders, notes, activity } });
});
