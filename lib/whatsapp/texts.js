import { mysqlPool } from "@/lib/db";
import { T } from "./i18n";

// The texts the bot and the dispatch message use are EDITED on the WhatsApp page (Messages & settings tab) and stored in
// whatsapp_settings; the strings in i18n.js are only the starting defaults. A key is "txt.<field>.<lang>" (lang: en | hl | hi).

export const LANGS = [["en", "English"], ["hl", "Hindi (Roman letters)"], ["hi", "Hindi (Devanagari)"]];

// The texts that can be edited. `defaults` come from i18n.js unless given here.
export const TEXT_FIELDS = [
  { key: "greet", label: "Greeting (first line of the menu)", help: "{{Company}} is replaced by the company of the customer's order.", rows: 2 },
  { key: "pick", label: "Line above the menu list", rows: 2 },
  { key: "menuFoot", label: "Line below the menu list", rows: 2 },
  { key: "unknown", label: "When the bot does not understand", rows: 3 },
  { key: "noOrderPhone", label: "No order found for the customer's mobile number", rows: 3 },
  { key: "mediaAck", label: "Reply when the customer sends a photo / file", rows: 3 },
  { key: "more", label: "Line at the end of an order status", rows: 2 },
  { key: "idMiss", label: "Order ID not found", help: "{{OrderId}} is the ID the customer typed.", rows: 3, fn: "OrderId" },
  { key: "listHead", label: "Heading when the number has several orders", help: "{{Count}} is the number of orders.", rows: 2, fn: "Count" },
  { key: "listFoot", label: "Line under that list of orders", rows: 2 },
  { key: "trackingH", label: "Heading of the tracking details", rows: 1 },
  { key: "noTrack", label: "Tracking is not available yet", rows: 2 },
  { key: "warrantyH", label: "Heading of the warranty details", rows: 1 },
  { key: "warrantyCert", label: "Line about the warranty certificate", rows: 2 },
  { key: "paymentH", label: "Heading of the payment details", rows: 1 },
  { key: "paidFull", label: "Payment received in full", rows: 1 },
  { key: "installH", label: "Heading of the installation details", rows: 1 },
  { key: "installNotReq", label: "Installation is not required", rows: 2 },
  { key: "installNone", label: "Installation is not scheduled yet", rows: 2 },
  { key: "previewIntro", label: "First line of an order update you send from the page", help: "{{Name}} is the customer's name.", rows: 2, fn: "Name" },
];

// The short words (labels) used in the order details the bot sends. group: "words" -> shown as one-line boxes.
const WORDS = [
  ["order", "Order"], ["date", "Date"], ["status", "Status"], ["courier", "Courier"], ["trackingId", "Tracking ID"], ["deliveryStatus", "Delivery status"],
  ["dispatchedOn", "Dispatched on"], ["deliveredOn", "Delivered on"], ["track", "Track (link text)"], ["trackSite", "Track on the courier website (link text)"],
  ["warrantyWord", "Warranty (word)"], ["noWarranty", "Warranty details not found"], ["warrantyStart", "Warranty start"], ["invoiceNo", "Invoice no."], ["invoiceDate", "Invoice date"],
  ["orderValue", "Order value"], ["received", "Received"], ["lastPayment", "Last payment"], ["pending", "Pending"], ["scheduled", "Scheduled"], ["doneOn", "Done on"],
  ["technician", "Technician"], ["techContact", "Technician contact"],
];
for (const [key, label] of WORDS) TEXT_FIELDS.push({ key, label, rows: 1, short: true });

export const DISPATCH_PLACEHOLDERS = [
  ["{{Company}}", "company of the order"], ["{{Order}}", "order ID"], ["{{Items}}", "items, one per line"], ["{{Courier}}", "delivery partner"],
  ["{{TrackingId}}", "tracking ID"], ["{{DispatchDate}}", "dispatch date"], ["{{ExpectedDate}}", "expected delivery date"], ["{{TrackingLink}}", "tracking link"],
];
// A line that contains a placeholder with no value (no expected date, no link ...) is left out of the message.
export const DISPATCH_DEFAULTS = {
  en: "📦 *Your order has been dispatched!*\n{{Company}}\n\nOrder: *{{Order}}*\n{{Items}}\n\nDelivered via: *{{Courier}}*\nTracking ID: *{{TrackingId}}*\nDispatched on: {{DispatchDate}}\nExpected by: {{ExpectedDate}}\n\n🔗 Track your shipment (tap the link - your tracking ID is filled in or copied for you):\n{{TrackingLink}}\n\nReply *menu* if you need any help.",
  hl: "📦 *Aapka order dispatch ho gaya hai!*\n{{Company}}\n\nOrder: *{{Order}}*\n{{Items}}\n\nDelivery via: *{{Courier}}*\nTracking ID: *{{TrackingId}}*\nDispatch hua: {{DispatchDate}}\nExpected delivery: {{ExpectedDate}}\n\n🔗 Shipment track karein (link par click karein - tracking ID apne aap bhar jayegi ya copy ho jayegi):\n{{TrackingLink}}\n\nMadad ke liye *menu* likhein.",
  hi: "📦 *आपका ऑर्डर डिस्पैच हो गया है!*\n{{Company}}\n\nऑर्डर: *{{Order}}*\n{{Items}}\n\nकूरियर: *{{Courier}}*\nट्रैकिंग ID: *{{TrackingId}}*\nभेजा गया: {{DispatchDate}}\nअनुमानित डिलीवरी: {{ExpectedDate}}\n\n🔗 अपना शिपमेंट ट्रैक करें (लिंक पर क्लिक करें - ट्रैकिंग ID अपने आप भर जाएगी या कॉपी हो जाएगी):\n{{TrackingLink}}\n\nमदद के लिए *menu* लिखें।",
};

// A few of the starting texts are functions of a value (the order id, the number of orders, the customer's name): their editable form is the
// text with a {{Placeholder}} where the value goes.
export const defaultText = (key, lang) => {
  if (key === "dispatch") return DISPATCH_DEFAULTS[lang] ?? "";
  const v = T[lang]?.[key];
  if (typeof v === "function") return v(`{{${TEXT_FIELDS.find((f) => f.key === key)?.fn || "Value"}}}`);
  return v ?? "";
};

// ---- overrides, cached for a few seconds (every incoming message reads them)
const g = globalThis;
const CACHE = g.__waTextCache || (g.__waTextCache = { at: 0, map: null });
export const clearTextCache = () => { CACHE.at = 0; CACHE.map = null; };

async function overrides() {
  if (CACHE.map && Date.now() - CACHE.at < 15000) return CACHE.map;
  const map = {};
  try {
    const [rows] = await mysqlPool.query("SELECT k, v FROM whatsapp_settings WHERE k LIKE 'txt.%'");
    for (const r of rows) if (r.v !== "") map[r.k] = r.v;
  } catch { /* the settings table does not exist yet: defaults */ }
  CACHE.map = map; CACHE.at = Date.now();
  return map;
}

/** The bot's texts for one language: the defaults with the edited ones on top. */
export async function textsFor(lang) {
  const base = T[lang] || T.en;
  const o = await overrides();
  const out = { ...base };
  for (const f of TEXT_FIELDS) {
    const v = o[`txt.${f.key}.${lang}`];
    if (!v) continue;
    if (f.fn) {
      const re = new RegExp(`\\s*\\{\\{\\s*${f.fn}\\s*\\}\\}`, "gi");
      // a value that is empty (no customer name) leaves no stray space; a filled one keeps the space before it
      out[f.key] = (arg) => v.replace(re, (m) => (arg === "" || arg == null ? "" : `${m.match(/^\s*/)[0]}${arg}`));
    } else out[f.key] = v;
  }
  return out;
}

export async function dispatchTemplate(lang) {
  const o = await overrides();
  return o[`txt.dispatch.${lang}`] || DISPATCH_DEFAULTS[lang] || DISPATCH_DEFAULTS.en;
}

/** Fills {{Name}} placeholders (any letter case). Lines whose placeholder is empty are dropped, and blank-line runs are tidied. */
export function fillTemplate(template, values) {
  const lines = String(template || "").split("\n");
  const out = [];
  for (const line of lines) {
    let drop = false;
    const filled = line.replace(/\{\{\s*([A-Za-z]+)\s*\}\}/g, (m, name) => {
      const key = Object.keys(values).find((k) => k.toLowerCase() === name.toLowerCase());
      if (key === undefined) return m;
      const v = values[key];
      if (v == null || v === "") drop = true;
      return v == null ? "" : String(v);
    });
    if (!drop) out.push(filled);
  }
  return out.filter((l, i, a) => !(l.trim() === "" && (i === 0 || a[i - 1].trim() === "" || i === a.length - 1))).join("\n");
}

/** The greeting with the company filled in ("Assistant" when the company is not known). */
export const fillGreeting = (greet, company) => String(greet || "").replace(/\{\{\s*company\s*\}\}/gi, company || "our team");
