import { mysqlPool } from "@/lib/db";
import { buildTrackingLink, trackingLinkTemplateFor } from "@/lib/orderMailTasks";
import { ensureWhatsappTables, getSetting } from "./db";
import { defaultTrackingLink } from "./couriers";
import { MENU_WORDS } from "./faqSeed";
import { MENU_LABELS, detectLang } from "./i18n";
import { textsFor, fillGreeting } from "./texts";
import { isOwnNumber } from "./ownNumbers";

// ------------------------------------------------------------------ text helpers

export const last10 = (raw) => String(raw || "").replace(/\D/g, "").slice(-10);

const normalize = (s) => String(s || "").toLowerCase().replace(/[^\p{L}\p{M}\p{N}\s/\-_]/gu, " ").replace(/\s+/g, " ").trim();

function editDistance1(a, b) {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++edits > 1) return false;
    if (a.length > b.length) i++; else if (a.length < b.length) j++; else { i++; j++; }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

// Phrase keywords must appear whole; a single long keyword may also match with one typo ("wrranty").
function scoreFaq(text, tokens, keywords) {
  const padded = ` ${text} `;
  let score = 0;
  for (const kw of keywords) {
    const words = kw.split(" ");
    if (padded.includes(` ${kw} `)) score += words.length * 2;
    else if (words.length === 1 && kw.length >= 5 && tokens.some((t) => t.length >= 4 && editDistance1(t, kw))) score += 1;
  }
  return score;
}

// Looks like an order id: has a digit, 4+ chars, only id-ish characters (menu digits and plain years are not).
export function extractOrderIdCandidates(raw) {
  const out = [];
  for (const tok of String(raw || "").split(/[\s,;:]+/)) {
    const t = tok.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, "");
    if (t.length >= 4 && t.length <= 40 && /\d/.test(t) && /^[A-Za-z0-9\-_/]+$/.test(t) && !/^\d{4}$/.test(t) && !out.includes(t)) out.push(t);
  }
  return out.slice(0, 3);
}

// ------------------------------------------------------------------ order lookup

const ORDER_COLS = `o.guid, o.companyGuid, o.orderid, o.platform, o.orderDate, o.status, o.customerName, o.invoiceNumber, o.invoiceDate,
  o.warrantyStartDate, o.contactNumber, ol.courierPartner, ol.trackingId, ol.logisticsStatus, ol.logisticsDispatchDate, ol.lastDeliveryDate,
  ins.installationRequired, ins.installationStatus, ins.technicianName, ins.technicianContact, ins.scheduledDate, ins.installationDate`;
const ORDER_FROM = `FROM orders o LEFT JOIN order_logistics ol ON ol.orderGuid = o.guid LEFT JOIN order_installations ins ON ins.orderGuid = o.guid`;
// Draft / cancelled-by-mistake internal rows are not shown to customers.
const NOT_DELETED = "COALESCE(o.isDeleted, 0) = 0 AND COALESCE(o.status, '') <> 'Draft'";

export async function findOrdersByPhone(phone) {
  const p = last10(phone);
  if (p.length < 10) return [];
  if (await isOwnNumber(p)) return []; // the seller's own number is not a buyer; orders are found by the BUYER'S contact numbers
  const [rows] = await mysqlPool.query(
    `SELECT ${ORDER_COLS} ${ORDER_FROM}
     WHERE ${NOT_DELETED} AND (RIGHT(REGEXP_REPLACE(COALESCE(o.contactNumber,''), '[^0-9]', ''), 10) = ? OR RIGHT(REGEXP_REPLACE(COALESCE(o.altContactNumber,''), '[^0-9]', ''), 10) = ?)
     ORDER BY o.orderDate DESC LIMIT 5`,
    [p, p]
  );
  return rows;
}

export async function findOrdersByIds(ids) {
  if (!ids.length) return [];
  const [rows] = await mysqlPool.query(
    `SELECT ${ORDER_COLS} ${ORDER_FROM}
     WHERE ${NOT_DELETED} AND (LOWER(o.orderid) IN (?) OR LOWER(o.bidNumber) IN (?) OR LOWER(o.invoiceNumber) IN (?))
     ORDER BY o.orderDate DESC LIMIT 5`,
    [ids.map((i) => i.toLowerCase()), ids.map((i) => i.toLowerCase()), ids.map((i) => i.toLowerCase())]
  );
  return rows;
}

export async function findOrderByGuid(guid) {
  if (!guid) return null;
  const [rows] = await mysqlPool.query(`SELECT ${ORDER_COLS} ${ORDER_FROM} WHERE ${NOT_DELETED} AND o.guid = ? LIMIT 1`, [guid]);
  return rows[0] || null;
}

const ORDER_MEMORY_HOURS = 24;
async function rememberOrder(chatKey, guid) {
  await mysqlPool.query("UPDATE whatsapp_chats SET lastOrderGuid = ?, lastOrderAt = NOW() WHERE chatId = ?", [guid, chatKey]).catch(() => {});
}
async function rememberedOrder(chatKey) {
  const [[row]] = await mysqlPool.query("SELECT lastOrderGuid FROM whatsapp_chats WHERE chatId = ? AND lastOrderGuid IS NOT NULL AND lastOrderAt > NOW() - INTERVAL ? HOUR", [chatKey, ORDER_MEMORY_HOURS]).catch(() => [[null]]);
  return row?.lastOrderGuid ? findOrderByGuid(row.lastOrderGuid) : null;
}

/** The company a customer is dealing with: the one of the order they asked about, else of the order on their number, else the default. */
export async function companyNameFor(chatKey, phone) {
  try {
    let guid = null;
    const last = await rememberedOrder(chatKey);
    if (last) guid = last.companyGuid;
    if (!guid) guid = (await findOrdersByPhone(phone))[0]?.companyGuid || null;
    if (!guid) guid = (await getSetting("defaultCompanyGuid", "")) || null;
    if (guid) { const [[c]] = await mysqlPool.query("SELECT name FROM companies WHERE guid = ?", [guid]); if (c?.name) return c.name; }
    const [cos] = await mysqlPool.query("SELECT name FROM companies WHERE COALESCE(isActive, 1) = 1 LIMIT 2");
    return cos.length === 1 ? cos[0].name : "";
  } catch { return ""; }
}

async function loadItemsAndPayment(orderGuid) {
  const [items] = await mysqlPool.query(
    `SELECT oi.quantity, oi.sellingPrice, oi.warranty, itv.variantName AS modelName, ib.brandName, COALESCE(s.serialNumber, '') AS serialNumber
     FROM order_items oi
     LEFT JOIN inventorystockinserial s ON oi.serialNumberGuid = s.guid
     LEFT JOIN inventoryitemvariant itv ON COALESCE(oi.itemVariantId, s.itemVariantId) = itv.itemVariantId
     LEFT JOIN inventoryitemmaster iim ON itv.itemId = iim.itemId
     LEFT JOIN inventorybrandmaster ib ON iim.brandId = ib.brandId
     WHERE oi.orderGuid = ? LIMIT 30`,
    [orderGuid]
  );
  const [[pay]] = await mysqlPool.query(
    `SELECT COALESCE(SUM(p.amount), 0) AS paid, MAX(p.paymentDate) AS lastPaymentDate, MAX(p.utrId) AS utrId
     FROM payments p JOIN order_items oi ON oi.guid = p.dispatchGuid WHERE oi.orderGuid = ?`,
    [orderGuid]
  );
  return { items, pay };
}

// ------------------------------------------------------------------ rendering an order as a WhatsApp message

const fmtDate = (d) => {
  if (!d) return "";
  const dt = new Date(d);
  return Number.isNaN(dt.getTime()) ? String(d) : dt.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
};
const money = (n) => `₹${Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const line = (label, value) => (value ? `${label}: ${value}` : "");

export async function renderOrder(kind, order, intro = "", lang = "en") {
  const t = await textsFor(lang);
  const { items, pay } = await loadItemsAndPayment(order.guid);
  const total = items.reduce((s, i) => s + Number(i.sellingPrice || 0) * Number(i.quantity || 1), 0);
  const itemName = (i) => (i.brandName && !String(i.modelName || "").toLowerCase().startsWith(i.brandName.toLowerCase()) ? [i.brandName, i.modelName] : [i.modelName || i.brandName]).filter(Boolean).join(" ") || "Item";
  const itemLines = items.map((i) => `• ${itemName(i)} × ${i.quantity || 1}`);
  const head = [intro, `📦 *${t.order} ${order.orderid}*`, line(t.date, fmtDate(order.orderDate)), line(t.status, order.status && `*${order.status}*`)].filter(Boolean);

  let trackLines = [];
  if (order.courierPartner || order.trackingId) {
    const tpl = order.trackingId ? await trackingLinkTemplateFor(order.companyGuid, order.courierPartner).catch(() => null) : null;
    let link = tpl ? buildTrackingLink(tpl, order.trackingId) : "";
    let linkLabel = t.track;
    if (!link) {
      // no link set for this courier in the company settings: use the courier's public tracking website
      const d = defaultTrackingLink(order.courierPartner, order.trackingId);
      if (d) { link = d.url; linkLabel = d.prefilled ? t.track : t.trackSite; }
    }
    trackLines = [line(t.courier, order.courierPartner), line(t.trackingId, order.trackingId), line(t.deliveryStatus, order.logisticsStatus),
      line(t.dispatchedOn, fmtDate(order.logisticsDispatchDate)), /deliver/i.test(order.logisticsStatus || "") && !/out for|in transit|undeliver/i.test(order.logisticsStatus) ? line(t.deliveredOn, fmtDate(order.lastDeliveryDate)) : "", link && `${linkLabel}: ${link}`].filter(Boolean);
  }
  const noTrack = t.noTrack;

  let body;
  if (kind === "order_tracking") {
    body = trackLines.length ? [t.trackingH, ...trackLines] : [noTrack];
  } else if (kind === "order_warranty") {
    const w = items.map((i) => `• ${itemName(i)}${i.serialNumber ? ` (S/N ${i.serialNumber})` : ""} — ${t.warrantyWord}: ${i.warranty ? i.warranty : t.noWarranty}`);
    body = [t.warrantyH, ...w, line(t.warrantyStart, fmtDate(order.warrantyStartDate || order.invoiceDate)), t.warrantyCert].filter(Boolean);
  } else if (kind === "order_payment") {
    const due = Math.max(total - Number(pay.paid || 0), 0);
    body = [t.paymentH, line(t.invoiceNo, order.invoiceNumber), line(t.invoiceDate, fmtDate(order.invoiceDate)), total ? `${t.orderValue}: ${money(total)}` : "",
      `${t.received}: ${money(pay.paid)}`, pay.lastPaymentDate ? `${t.lastPayment}: ${fmtDate(pay.lastPaymentDate)}${pay.utrId ? ` (UTR ${pay.utrId})` : ""}` : "",
      total && Number(pay.paid || 0) < total ? `${t.pending}: ${money(due)}` : total ? t.paidFull : ""].filter(Boolean);
  } else if (kind === "order_installation") {
    if (order.installationRequired === 0 || order.installationRequired === false) body = [t.installNotReq];
    else {
      const st = order.installationStatus;
      body = st || order.scheduledDate || order.technicianName
        ? [t.installH, line(t.status, st), line(t.scheduled, fmtDate(order.scheduledDate)), line(t.doneOn, fmtDate(order.installationDate)),
          line(t.technician, order.technicianName), line(t.techContact, order.technicianContact)].filter(Boolean)
        : [t.installNone];
    }
  } else {
    // order_status: full summary
    body = [...(itemLines.length ? ["", ...itemLines] : []), ...(trackLines.length ? ["", ...trackLines] : []), "", t.more];
  }
  return [...head, "", ...body].filter((l, idx, arr) => !(l === "" && (arr[idx - 1] === "" || idx === arr.length - 1))).join("\n");
}

function renderOrderList(orders, t) {
  const rows = orders.map((o, i) => `${i + 1}. *${o.orderid}* — ${o.status || "—"}${o.orderDate ? ` (${fmtDate(o.orderDate)})` : ""}`);
  return [t.listHead(orders.length), ...rows, "", t.listFoot].join("\n");
}

// The answer text of a Q&A row in the customer's language (falls back to whatever exists).
function pickAnswer(f, lang) {
  const en = f.answerEn, hl = f.answer, hi = f.answerHi;
  return (lang === "en" ? en || hl : lang === "hi" ? hi || hl || en : hl || en) || "";
}

// ------------------------------------------------------------------ menu & FAQ

export async function loadFaq() {
  await ensureWhatsappTables();
  const [rows] = await mysqlPool.query("SELECT * FROM whatsapp_faq WHERE isActive = 1");
  return rows.map((r) => ({ ...r, kw: String(r.keywords || "").split(",").map((k) => normalize(k)).filter(Boolean) }));
}

// The menu: the greeting, the numbered lines (edited per language in the Messages & settings tab) and the closing line.
export function menuText(faqs, lang, company, t) {
  const labels = MENU_LABELS[lang] || MENU_LABELS.en;
  const col = lang === "en" ? "labelEn" : lang === "hi" ? "labelHi" : "labelHl";
  const items = faqs.filter((f) => f.menuNo).sort((a, b) => a.menuNo - b.menuNo);
  return [fillGreeting(t.greet, company), t.pick, "", ...items.map((f) => `*${f.menuNo}*. ${f[col] || labels[f.menuNo] || f.question}`), "", t.menuFoot].join("\n");
}

function bestFaq(faqs, text) {
  const tokens = text.split(" ");
  let best = null, bestScore = 0;
  for (const f of faqs) {
    const s = scoreFaq(text, tokens, f.kw);
    if (s > bestScore) { best = f; bestScore = s; }
  }
  return bestScore >= 2 ? best : null;
}

// ------------------------------------------------------------------ conversation

// What the bot was last waiting for in a chat (e.g. "which order?"). In memory only - a restart just re-asks.
const g = globalThis;
const STATE = g.__waBotState || (g.__waBotState = new Map());
const STATE_TTL = 15 * 60 * 1000;
// Language of each chat's last message (the reply follows it; a chat starts in English).
const LANG = g.__waBotLang || (g.__waBotLang = new Map());
const getState = (key) => { const s = STATE.get(key); if (s && Date.now() - s.at < STATE_TTL) return s; STATE.delete(key); return null; };

// The reply for a photo / document / voice note: the customer gets an acknowledgement and the chat is flagged for a person.
export async function mediaAck(chatKey, text) {
  const detected = detectLang(text);
  if (detected) LANG.set(chatKey, detected);
  return (await textsFor(LANG.get(chatKey) || "en")).mediaAck;
}

// Returns { reply, orderGuid, matchedBy, faqId, unanswered, handoff, lang }.
export async function handleIncoming({ chatKey, phone, text }) {
  const faqs = await loadFaq();
  const detected = detectLang(text);
  if (detected) LANG.set(chatKey, detected);
  const lang = LANG.get(chatKey) || "en";
  const L = await textsFor(lang);
  const t = normalize(text);
  const state = getState(chatKey);
  const idCands = extractOrderIdCandidates(text);
  const reply = (r, extra = {}) => ({ reply: r, orderGuid: null, matchedBy: null, faqId: null, unanswered: false, handoff: false, lang, ...extra });

  // 1. Greeting / menu
  if (!t || MENU_WORDS.includes(t) || /^(hi|hello|hey|namaste)\b.{0,10}$/.test(t)) {
    STATE.delete(chatKey);
    return reply(menuText(faqs, lang, await companyNameFor(chatKey, phone), L));
  }

  // 2. Which FAQ / menu entry does this message mean?
  let faq = null;
  if (/^[1-9]$/.test(t)) faq = faqs.find((f) => f.menuNo === Number(t)) || null;
  else faq = bestFaq(faqs, t);

  // A bare order id (nothing else) while we were waiting for one -> continue what they were asking.
  if ((!faq || faq.answerType === "static") && state?.kind && idCands.length && t.split(" ").length <= 4) faq = { answerType: state.kind, id: state.faqId, answer: "" };
  // A bare order id and nothing else -> show its status.
  if (!faq && idCands.length) faq = { answerType: "order_status", id: null, answer: "" };

  if (!faq) {
    return reply(L.unknown + "\n\n" + menuText(faqs, lang, "", L).split("\n").slice(3).join("\n"), { unanswered: true });
  }

  // 3. Static / hand-off answers
  if (faq.answerType === "static") return reply(pickAnswer(faq, lang), { faqId: faq.id });
  if (faq.answerType === "handoff") return reply(pickAnswer(faq, lang), { faqId: faq.id, handoff: true });

  // 4. Order answers: an id the customer typed wins, otherwise the order(s) on their phone number.
  const kind = faq.answerType;
  let orders = [], matchedBy = null;
  if (idCands.length) { orders = await findOrdersByIds(idCands); if (orders.length) matchedBy = "orderid"; }
  if (!orders.length && !idCands.length) {
    // the order the customer asked about a moment ago keeps answering "2", "3" ... of the menu
    const last = await rememberedOrder(chatKey);
    if (last) { orders = [last]; matchedBy = "chat"; }
    else { orders = await findOrdersByPhone(phone); if (orders.length) matchedBy = "phone"; }
  }
  if (!orders.length && idCands.length) {
    STATE.set(chatKey, { kind, faqId: faq.id, at: Date.now() });
    return reply(L.idMiss(idCands[0]), { faqId: faq.id, matchedBy: "orderid-miss" });
  }
  if (!orders.length) {
    STATE.set(chatKey, { kind, faqId: faq.id, at: Date.now() });
    return reply(L.noOrderPhone, { faqId: faq.id, matchedBy: "none" });
  }
  if (orders.length > 1 && matchedBy === "phone") {
    STATE.set(chatKey, { kind, faqId: faq.id, at: Date.now() });
    return reply(renderOrderList(orders, L), { faqId: faq.id, matchedBy });
  }
  STATE.delete(chatKey);
  const order = orders[0];
  await rememberOrder(chatKey, order.guid);
  return reply(await renderOrder(kind, order, pickAnswer(faq, lang), lang), { faqId: faq.id, orderGuid: order.guid, matchedBy });
}

// Used by the "send order update" box on the WhatsApp page.
export async function previewOrderMessage(orderId, kind = "order_status", lang = "en") {
  const orders = await findOrdersByIds([String(orderId).trim()]);
  if (!orders.length) return null;
  const order = orders[0];
  return { order, phone: last10(order.contactNumber), text: await renderOrder(kind, order, (await textsFor(lang)).previewIntro(order.customerName || ""), lang) };
}
