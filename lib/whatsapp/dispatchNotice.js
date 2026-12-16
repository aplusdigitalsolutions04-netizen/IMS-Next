import { mysqlPool } from "@/lib/db";
import { ensureWhatsappTables, getSetting } from "./db";
import { sendText, getStatus } from "./service";
import { customerTrackLink } from "./trackLink";
import { dispatchTemplate, fillTemplate } from "./texts";
import { ownNumbers } from "./ownNumbers";

// When an order is dispatched (its courier and tracking id are saved), the customer gets a WhatsApp message with the full
// dispatch details: delivery partner, tracking id and a tracking link. It goes to every mobile number on the order (contact
// number and alternate contact number), once per number and tracking id.

const fmtDate = (d) => {
  if (!d) return "";
  const dt = new Date(d);
  return Number.isNaN(dt.getTime()) ? "" : dt.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
};

/** Every distinct Indian mobile number in the given fields ("98765 43210, +91 91234 56789 / 0981..." -> ["9876543210", ...]). */
export function phonesOf(...fields) {
  const out = new Set();
  const add = (digits) => { const m = digits.slice(-10); if (digits.length >= 10 && digits.length <= 13 && /^[6-9]\d{9}$/.test(m)) out.add(m); }; // mobile numbers only (landlines cannot have WhatsApp)
  for (const f of fields) {
    for (const seg of String(f || "").split(/[,;/\n|]+/)) {
      const d = seg.replace(/\D/g, "");
      if (d.length >= 10 && d.length <= 13) add(d);
      else if (d.length > 13) for (const tok of seg.trim().split(/\s+/)) add(tok.replace(/\D/g, ""));
    }
  }
  return [...out];
}

async function loadOrder(orderGuid) {
  const [[o]] = await mysqlPool.query(
    `SELECT o.guid, o.companyGuid, o.orderid, o.platform, o.contactNumber, o.altContactNumber, o.consigneeName, o.customerName,
            ol.courierPartner, ol.trackingId, ol.logisticsStatus, ol.logisticsDispatchDate, ol.lastDeliveryDate, c.name AS companyName
     FROM orders o LEFT JOIN order_logistics ol ON ol.orderGuid = o.guid LEFT JOIN companies c ON c.guid = o.companyGuid
     WHERE o.guid = ? AND COALESCE(o.isDeleted, 0) = 0`, [orderGuid]
  );
  if (!o) return null;
  const [items] = await mysqlPool.query(
    `SELECT oi.quantity, itv.variantName AS modelName, ib.brandName
     FROM order_items oi
     LEFT JOIN inventorystockinserial s ON oi.serialNumberGuid = s.guid
     LEFT JOIN inventoryitemvariant itv ON COALESCE(oi.itemVariantId, s.itemVariantId) = itv.itemVariantId
     LEFT JOIN inventoryitemmaster iim ON itv.itemId = iim.itemId
     LEFT JOIN inventorybrandmaster ib ON iim.brandId = ib.brandId
     WHERE oi.orderGuid = ? LIMIT 20`, [orderGuid]
  );
  return { ...o, items };
}

export async function dispatchMessageText(order, lang = "en") {
  const link = await customerTrackLink({ orderGuid: order.guid, companyGuid: order.companyGuid, courier: order.courierPartner, trackingId: order.trackingId });
  const itemLines = order.items.map((i) => {
    const name = [i.brandName && !String(i.modelName || "").toLowerCase().startsWith(String(i.brandName).toLowerCase()) ? i.brandName : "", i.modelName].filter(Boolean).join(" ") || "Item";
    return `• ${name} × ${i.quantity || 1}`;
  });
  // the wording is the template edited on the WhatsApp page (Messages & settings tab)
  return fillTemplate(await dispatchTemplate(lang), {
    Company: order.companyName, Order: order.orderid, Items: itemLines.join("\n"), Courier: order.courierPartner, TrackingId: order.trackingId,
    DispatchDate: fmtDate(order.logisticsDispatchDate), ExpectedDate: fmtDate(order.lastDeliveryDate), TrackingLink: link?.url || "",
  });
}

/** Sends the dispatch message of one order to every number on it. Never throws. */
export async function sendDispatchNotice(orderGuid) {
  const result = { sent: 0, failed: 0, skipped: "" };
  try {
    await ensureWhatsappTables();
    if ((await getSetting("dispatchNotice", "1")) !== "1") return { ...result, skipped: "switched off" };
    if ((await getStatus()).status !== "ready") return { ...result, skipped: "WhatsApp is not connected" };
    const order = await loadOrder(orderGuid);
    if (!order || !order.trackingId) return { ...result, skipped: "no tracking id" };
    if (/deliver/i.test(order.logisticsStatus || "") && !/out for|undeliver/i.test(order.logisticsStatus)) return { ...result, skipped: "already delivered" };
    const own = await ownNumbers();
    const phones = phonesOf(order.contactNumber, order.altContactNumber).filter((p) => !own.has(p)); // never the seller's own number
    const text = await dispatchMessageText(order, ["hl", "hi"].includes(await getSetting("dispatchLang", "en")) ? await getSetting("dispatchLang", "en") : "en");
    for (const phone of phones) {
      // claim the (order, tracking id, number); a failed earlier try is claimed again, a sent one never
      const [ins] = await mysqlPool.query("INSERT IGNORE INTO whatsapp_dispatch_notices (orderGuid, trackingId, phone) VALUES (?,?,?)", [orderGuid, order.trackingId, phone]);
      if (!ins.affectedRows) {
        const [re] = await mysqlPool.query("UPDATE whatsapp_dispatch_notices SET status = 'sending', error = NULL WHERE orderGuid = ? AND trackingId = ? AND phone = ? AND status = 'failed'", [orderGuid, order.trackingId, phone]);
        if (!re.affectedRows) continue;
      }
      try {
        await sendText(phone, text, { sentBy: "Dispatch notice", orderGuid });
        await mysqlPool.query("UPDATE whatsapp_dispatch_notices SET status = 'sent' WHERE orderGuid = ? AND trackingId = ? AND phone = ?", [orderGuid, order.trackingId, phone]);
        result.sent += 1;
      } catch (e) {
        await mysqlPool.query("UPDATE whatsapp_dispatch_notices SET status = 'failed', error = ? WHERE orderGuid = ? AND trackingId = ? AND phone = ?", [String(e.message).slice(0, 290), orderGuid, order.trackingId, phone]);
        result.failed += 1;
      }
      await new Promise((r) => setTimeout(r, 1500 + Math.random() * 1500)); // a pause between numbers, like a person would
    }
  } catch (e) {
    console.error("[whatsapp] dispatch notice failed:", e.message);
    result.skipped = e.message;
  }
  return result;
}

/** Called when an order's courier / tracking id was saved. Waits a few seconds so all items of the order are saved first. */
export function sendDispatchNoticeSoon(orderGuid) {
  setTimeout(() => { sendDispatchNotice(orderGuid).catch(() => {}); }, 5000);
}
