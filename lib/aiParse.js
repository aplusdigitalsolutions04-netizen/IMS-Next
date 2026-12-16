import { mysqlPool } from "@/lib/db";

const EXTRACTION_PROMPT = `You are an order-data extractor for an Indian inventory system.
Extract the following fields from the provided order text/document and return ONLY a valid JSON object.
If a field is not found, return null for that field.

Fields to extract:
- platform: one of "GeM", "Amazon", "Flipkart", "Other" (guess from context)
- orderId: Order ID / customer name / GeM order number (the main identifier)
- gemOrderType: one of "Direct Order", "Bid", "PBP" (default "Direct Order")
- gemBidNo: Bid number / contract number / GeM order number
- gemOrderDate: Order date in YYYY-MM-DD format
- gemLastDate: Last delivery date / supply date in YYYY-MM-DD format
- gemAddress: the BUYER's delivery address: "Ship To" / "Deliver To" / "Consignee" address (full multi-line is fine). NEVER the seller's / supplier's address: that is the company that ISSUED the document ("From", "Sold By", "Supplier", the letterhead / logo address at the top, or the address next to the seller's GSTIN). If only a "Bill To" / buyer address is printed, use it. If you cannot tell which address is the buyer's, return null.
- gemBuyerAddress: the BUYER's "Bill To" / buyer address if different from shipping. Never the seller's address.
- sellerAddress: the address of the seller / supplier / invoice issuer (letterhead or "From" / "Sold By" address). It is only used to avoid mixing it up with the buyer's addresses.
- sellerContact: the seller's phone / mobile number(s) (only to avoid mixing them up with the buyer's)
- consigneeName: Consignee / delivery person / organization name
- gemGst: GST number of the BUYER / consignee (never the seller's; the seller's goes in invoiceGst)
- gemContact: the BUYER's / consignee's contact / phone number (never the seller's)
- gemAltContact: Alternate contact number
- gemBuyerEmail: Buyer email
- gemConsigneeEmail: Consignee email
- paymentAuthorityEmail: Payment authority email
- invoiceNo: Invoice number
- invoiceDate: Invoice date in YYYY-MM-DD format
- invoiceGst: Seller GST number
- ewayBillNumber: E-Way Bill number (usually a 12-digit number, may be labeled "E-Way Bill No." or "EWB No.")
- warranty: Warranty period e.g. "1 Year", "3 Years"
- modelName: Product model name / part number
- companyName: Manufacturer / brand name (e.g. HP, Dell, Canon)
- sellingPrice: Unit price as a number (no currency symbol)
- quantity: Quantity as a number

Return ONLY JSON, no markdown, no explanation.`;

const CONTRACT_EXTRACTION_PROMPT = `You are a contract-data extractor for an Indian government procurement (GeM) contract document.
Extract the following fields from the provided contract text/document and return ONLY a valid JSON object.
If a field is not found, return null for that field. Dates must be in YYYY-MM-DD format.

Fields to extract:
- bidNumber: Bid Number
- contractNumber: Contract Number / GeM Contract No.
- generatedDate: Contract Generated Date
- buyerContact: Buyer's phone / mobile number(s) ONLY. If the buyer's contact number is blank, "-" or not printed, return null: NEVER copy the seller's or the consignee's number into it. Give digits (with STD code or +91 if shown). If there are several numbers, separate them with a comma. Do NOT include the buyer's name, designation, email, labels like "Contact No.", or any text after a "|" separator (the contract often prints "<number> | <Designation>" — return just the number).
- products: An ARRAY of product line-item objects (one per product/row in the contract's product table), each with:
  - productName: Full product name / description
  - brand: Brand name
  - model: Model name / number
  - categoryQuadrant: Category & Quadrant (e.g. "A4 and Legal Size Multifunction Printer (MFP) (Q2)")
  - hsnCode: HSN code (or "HSN not specified by seller" if absent)
  - quantity: Ordered quantity as a number
  - unitPrice: the price the buyer actually pays per unit, as a number (no currency symbol). In a GeM product table the unit price column has two values, "MRP" and "Offer Price": use the OFFER PRICE, never the MRP. quantity * unitPrice must equal the line's total.
  - totalValue: the line's own total ("Price (Inclusive of all Duties and Taxes)" column) as a number. If it is not printed, quantity * unitPrice.
  Return [] if no products are found.
- totalOrderValue: the "Total Order Value (in INR)" printed under the product table, as a number
- buyerEmail: Buyer's email address
- buyerGstin: Buyer's GSTIN
- buyerAddress: Buyer's full address
- deliveryStartAfter: Delivery Start After date
- deliveryCompletedBy: Delivery To Be Completed By date
- deliveryInstructions: Delivery Instructions / special instructions to the seller for delivery (free text, if present)
- ministry: Ministry name
- department: Department name
- organisation: Organisation name
- officeZone: Office Zone
- sellerCompany: Seller / Consignor company name
- sellerContact: Seller's phone / mobile number(s) ONLY (digits, comma-separated if several) — no name, designation or labels
- sellerGstin: Seller's GSTIN
- consigneeDesignation: Consignee's designation
- consigneeEmail: Consignee's email address
- consigneeContact: Consignee's phone / mobile number(s) ONLY (digits, comma-separated if several) — no name, designation or labels
- consigneeAddress: Consignee's full address
- paymentAuthorityEmail: the Paying Authority's (Payment Authority / "Paying Authority Details") email address. NEVER the buyer's or the consignee's email.

Return ONLY JSON, no markdown, no explanation.`;

const INVOICE_EXTRACTION_PROMPT = `You are an invoice-data extractor for an Indian business (GST tax invoice).
Extract the following fields from the provided invoice text/document and return ONLY a valid JSON object.
If a field is not found, return null for that field. Dates must be in YYYY-MM-DD format. Numbers must be plain numbers (no currency symbol, no commas).

Fields to extract:
- invoiceNumber: the invoice number
- invoiceDate: the invoice date
- sellerName: the name of the company that ISSUED the invoice (seller / supplier / "from")
- sellerGstin: the seller's GSTIN
- buyerName: the name of the company the invoice is ADDRESSED TO (buyer / "bill to" / recipient). If a separate "ship to" / consignee is given, still return the bill-to company here.
- buyerGstin: the buyer's (bill-to) GSTIN
- shipToName: the "ship to" / consignee name, only if it is different from the buyer
- shipToGstin: the "ship to" GSTIN, only if different
- totalAmount: the grand total of the invoice
- items: an ARRAY with one object per product line, each with:
  - description: the product description / model exactly as printed
  - quantity: quantity as a number
  - unitPrice: price per unit BEFORE tax as a number (rate); if only a line amount is printed, line amount divided by quantity
  - serials: an array of serial numbers printed for this line (empty array if none)
  Return [] if no lines are found.

Return ONLY JSON, no markdown, no explanation.`;

export const MODEL = "gpt-4o-mini";

// gpt-4o-mini's published per-token pricing (USD per 1M tokens). Used only to
// estimate cost for the usage log — OpenAI's actual bill may differ slightly
// (rounding, batch discounts, etc.), this is an estimate, not an invoice.
export const PRICE_USD_PER_1M_INPUT = 0.15;
export const PRICE_USD_PER_1M_OUTPUT = 0.6;
// Fallback when no admin-configured rate exists yet — kept intentionally
// approximate; admins should set the real rate in AI Settings.
const DEFAULT_USD_INR_RATE = 88;

// Tables are created lazily on first use instead of via a one-off migration
// script — a manual "run this script against the live DB" step is exactly
// what caused the GeM-fields-missing-on-live incident earlier, so every new
// table this app adds from here on self-heals on whatever environment hits
// it first instead of depending on someone remembering a deploy step.
let tablesEnsured = false;
export async function ensureAiTables() {
  if (tablesEnsured) return;
  await mysqlPool.query(`
    CREATE TABLE IF NOT EXISTS ai_settings (
      id INT PRIMARY KEY AUTO_INCREMENT,
      apiKey VARCHAR(255) NOT NULL,
      updatedBy VARCHAR(150),
      updatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);
  await mysqlPool.query(`
    CREATE TABLE IF NOT EXISTS ai_usage_log (
      id INT PRIMARY KEY AUTO_INCREMENT,
      source VARCHAR(50) NOT NULL,
      model VARCHAR(50),
      promptTokens INT DEFAULT 0,
      completionTokens INT DEFAULT 0,
      totalTokens INT DEFAULT 0,
      username VARCHAR(150),
      companyGuid CHAR(36),
      createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_ai_usage_createdAt (createdAt),
      INDEX idx_ai_usage_source (source)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);
  // "ADD COLUMN IF NOT EXISTS" isn't actually accepted by this MySQL version
  // despite being 8.0.29+ (tested against 8.0.45 — syntax error), so instead
  // add the column and swallow the "column already exists" error (1060) on
  // every subsequent boot. costInr is computed once at insert time using
  // whatever usdInrRate was configured then — a snapshot of what that call
  // actually cost, not something that should silently change if the admin
  // updates the rate later.
  const addColumnIfMissing = async (table, columnDdl) => {
    try {
      await mysqlPool.query(`ALTER TABLE ${table} ADD COLUMN ${columnDdl}`);
    } catch (err) {
      if (err.code !== "ER_DUP_FIELDNAME") throw err;
    }
  };
  await addColumnIfMissing("ai_settings", `usdInrRate DECIMAL(10,4) DEFAULT ${DEFAULT_USD_INR_RATE}`);
  await addColumnIfMissing("ai_usage_log", `costInr DECIMAL(10,4) DEFAULT 0`);
  tablesEnsured = true;
}

// Cached for 30s so every AI-parse request doesn't hit the DB just to read
// the key — same tradeoff as getAuthenticatedUser's user cache elsewhere in
// this codebase. Invalidated immediately on save (see saveOpenAIKey) so a
// key rotation takes effect on the very next request, not up to 30s later.
let keyCache = { value: undefined, expiresAt: 0 };

export async function getOpenAIKeyRow() {
  await ensureAiTables();
  const [[row]] = await mysqlPool.query("SELECT apiKey, updatedBy, updatedAt, usdInrRate FROM ai_settings ORDER BY id DESC LIMIT 1");
  return row || null;
}

// Cached the same way as the API key — a rate change should take effect on
// the next AI call, not wait up to 30s, but doesn't need a DB hit per call.
let rateCache = { value: undefined, expiresAt: 0 };

async function resolveUsdInrRate() {
  if (Date.now() < rateCache.expiresAt) return rateCache.value;
  await ensureAiTables();
  const [[row]] = await mysqlPool.query("SELECT usdInrRate FROM ai_settings ORDER BY id DESC LIMIT 1");
  const value = Number(row?.usdInrRate) || DEFAULT_USD_INR_RATE;
  rateCache = { value, expiresAt: Date.now() + 30_000 };
  return value;
}

export async function saveUsdInrRate(rate, updatedBy) {
  await ensureAiTables();
  const [[existing]] = await mysqlPool.query("SELECT id FROM ai_settings ORDER BY id DESC LIMIT 1");
  if (existing) {
    await mysqlPool.query("UPDATE ai_settings SET usdInrRate=?, updatedBy=? WHERE id=?", [rate, updatedBy, existing.id]);
  } else {
    // No row yet (no API key saved either) — still record the rate so it's
    // ready once a key is added.
    await mysqlPool.query("INSERT INTO ai_settings (apiKey, usdInrRate, updatedBy) VALUES ('', ?, ?)", [rate, updatedBy]);
  }
  rateCache = { value: undefined, expiresAt: 0 };
}

async function resolveOpenAIKey() {
  if (Date.now() < keyCache.expiresAt) return keyCache.value;
  const row = await getOpenAIKeyRow();
  const value = row?.apiKey || process.env.OPENAI_API_KEY || null;
  keyCache = { value, expiresAt: Date.now() + 30_000 };
  return value;
}

export async function saveOpenAIKey(apiKey, updatedBy) {
  await ensureAiTables();
  const [[existing]] = await mysqlPool.query("SELECT id FROM ai_settings ORDER BY id DESC LIMIT 1");
  if (existing) {
    await mysqlPool.query("UPDATE ai_settings SET apiKey=?, updatedBy=? WHERE id=?", [apiKey, updatedBy, existing.id]);
  } else {
    await mysqlPool.query("INSERT INTO ai_settings (apiKey, updatedBy) VALUES (?, ?)", [apiKey, updatedBy]);
  }
  keyCache = { value: undefined, expiresAt: 0 };
}

export async function checkOpenAIKey() {
  const key = await resolveOpenAIKey();
  return !!key && key !== "REPLACE_WITH_NEW_KEY";
}

// Fire-and-forget, same as lib/apiRequestLog.js's logApiRequest — a usage-log
// insert failing must never break the actual AI parse the user is waiting on.
async function logUsage({ source, model, usage, user }) {
  if (!usage) return;
  try {
    await ensureAiTables();
    const rate = await resolveUsdInrRate();
    const costUsd = ((usage.promptTokens || 0) / 1_000_000) * PRICE_USD_PER_1M_INPUT
      + ((usage.completionTokens || 0) / 1_000_000) * PRICE_USD_PER_1M_OUTPUT;
    const costInr = costUsd * rate;
    await mysqlPool.query(
      `INSERT INTO ai_usage_log (source, model, promptTokens, completionTokens, totalTokens, costInr, username, companyGuid)
       VALUES (?,?,?,?,?,?,?,?)`,
      [source, model, usage.promptTokens || 0, usage.completionTokens || 0, usage.totalTokens || 0, costInr, user?.username || null, user?.companyId || null]
    );
  } catch (err) {
    console.error("[aiParse] Failed to record AI usage log:", err.message);
  }
}

// Returns { data, usage } — usage is OpenAI's token count for this single
// request (prompt/completion/total). meta ({ source, user }) identifies which
// page/feature made the call, for the Manage AI Settings usage log.
async function openAiRequest(body, meta = {}) {
  const apiKey = await resolveOpenAIKey();
  const res = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body,
  });
  const parsed = await res.json();
  if (parsed.error) throw new Error(parsed.error.message);
  const content = parsed.choices?.[0]?.message?.content || "{}";
  const cleaned = content.replace(/^```json\s*/i, "").replace(/^```\s*/i, "").replace(/\s*```$/i, "").trim();
  const usage = parsed.usage
    ? {
        promptTokens: parsed.usage.prompt_tokens || 0,
        completionTokens: parsed.usage.completion_tokens || 0,
        totalTokens: parsed.usage.total_tokens || 0,
      }
    : null;

  logUsage({ source: meta.source || "unknown", model: MODEL, usage, user: meta.user });

  try {
    return { data: JSON.parse(cleaned), usage };
  } catch (e) {
    throw new Error("Failed to parse OpenAI response: " + e.message);
  }
}

export function callOpenAI(userText, meta) {
  const body = JSON.stringify({
    model: MODEL,
    temperature: 0,
    messages: [
      { role: "system", content: EXTRACTION_PROMPT },
      { role: "user", content: userText },
    ],
  });
  return openAiRequest(body, meta).then(dropSellerFromOrder);
}

export function callOpenAIVision(base64, mimeType, meta) {
  const body = JSON.stringify({
    model: MODEL,
    temperature: 0,
    messages: [
      {
        role: "user",
        content: [
          { type: "text", text: EXTRACTION_PROMPT },
          { type: "image_url", image_url: { url: `data:${mimeType};base64,${base64}`, detail: "high" } },
        ],
      },
    ],
  });
  return openAiRequest(body, meta).then(dropSellerFromOrder);
}

// Asks the model which existing Item Master variant (if any) is the SAME
// product as each contract product, even when the two are named differently
// (word order, spacing, "LaserJet" vs "Laser Jet", extra marketing text).
// products: [{ index, productName, model }], candidates: [{ id, name }].
// Returns { data: { matches: [{ index, candidateId|null }] }, usage }.
export function callOpenAIMatchProducts(products, candidates, meta) {
  const system = "You match product names from a purchase contract against an inventory catalogue. "
    + "For each contract product, decide whether one catalogue item is exactly the same physical product "
    + "(same brand AND same model number/variant), even if written differently (spacing, word order, "
    + "punctuation, extra descriptive words like 'with 1 year warranty'). Being the same brand or product "
    + "family is NOT enough - a different model number, capacity, size or colour variant is a different product. "
    + "When unsure, answer null. Reply with JSON only: {\"matches\":[{\"index\":<number>,\"candidateId\":<string|null>}]} "
    + "with one entry per contract product.";
  const body = JSON.stringify({
    model: MODEL,
    temperature: 0,
    response_format: { type: "json_object" },
    messages: [
      { role: "system", content: system },
      { role: "user", content: JSON.stringify({ contractProducts: products, catalogue: candidates }) },
    ],
  });
  return openAiRequest(body, meta);
}

// Suggests the Indian GST HSN code for products whose contract carries none. products: [{ index, productName, brand, model, category }].
// Returns { data: { items: [{ index, hsn }] } }. This is the model's own knowledge (it cannot browse); the UI marks it "please check".
export function callOpenAIHsn(products, meta) {
  const system = "You give the Indian GST HSN code (4 to 8 digits, digits only) for products sold to government buyers on GeM. "
    + "Use the most specific code you are sure of (e.g. laser printers 84433219, laptops 84713010, UPS 85044090, toner cartridges 84439959). "
    + "If you are not reasonably sure for a product, give null for it. Reply with JSON only: {\"items\":[{\"index\":<number>,\"hsn\":<string|null>}]} one entry per product.";
  const body = JSON.stringify({
    model: MODEL,
    temperature: 0,
    response_format: { type: "json_object" },
    messages: [
      { role: "system", content: system },
      { role: "user", content: JSON.stringify({ products }) },
    ],
  });
  return openAiRequest(body, meta);
}

// The model sometimes returns a contact field as "9876543210 | Deputy Manager"
// (the contract prints number and designation together). Contact fields must
// hold phone numbers only, so keep just the number(s).
const PHONE_RE = /\+?\d[\d\s\-()]{5,}\d/g;
export function cleanContactNumber(value) {
  if (value === null || value === undefined) return value;
  const text = String(value).trim();
  if (!text) return null;
  const numbers = (text.match(PHONE_RE) || [])
    .map((n) => n.replace(/\s+/g, " ").trim())
    .filter((n) => { const digits = n.replace(/\D/g, "").length; return digits >= 8 && digits <= 15; });
  if (numbers.length > 0) return [...new Set(numbers)].join(", ");
  return null; // no phone number in it (e.g. only a designation) — leave the field empty rather than store text
}

// GeM contracts print the buyer block as "Designation : X ... Contact No. : Y
// ... Email ID : Z". When the contact number is blank ("Contact No. : -") or
// the text is garbled, the model sometimes grabs the Designation instead.
// The field is labelled in the text, so read it straight from there rather
// than trusting the model:
//   undefined -> the text has no recognisable buyer contact line (leave the AI value)
//   null      -> the line is there but holds no phone number (store nothing)
//   "0112…"   -> the number(s)
export function extractBuyerContactFromText(text) {
  const t = String(text || "").replace(/\s+/g, " ");
  const start = t.search(/Buyer Details/i);
  if (start < 0) return undefined;
  let block = t.slice(start, start + 1500);
  const end = block.search(/Financial Approval|Consignee Details|Paying Authority/i);
  if (end > 0) block = block.slice(0, end);
  const m = block.match(/Contact No\.?\s*:\s*(.*?)\s*(?:\u0908\u092e\u0947\u0932|Email ID|GSTIN|Address\s*:|$)/i);
  if (!m) return undefined;
  return cleanContactNumber(m[1]);
}

// GeM contracts print a "Paying Authority" block with its own "Email ID". The model often misses it or copies the buyer's email,
// so it is read from the text: the first email address after the words "Paying Authority" (up to the next section).
//   undefined -> the text has no Paying Authority block (leave the model's answer)
export function extractPayingAuthorityEmailFromText(text) {
  const t = String(text || "").replace(/\s+/g, " ");
  const start = t.search(/Pay(?:ing|ment) Authority/i);
  if (start < 0) return undefined;
  let block = t.slice(start, start + 900);
  const end = block.slice(20).search(/Consignee Details|Seller Details|Buyer Details|Product Details|Terms and Conditions/i);
  if (end >= 0) block = block.slice(0, end + 20);
  const m = block.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/);
  if (m) return m[0];
  return /e-?mail|\u0908\u092e\u0947\u0932/i.test(block) ? null : undefined; // a Paying Authority block with an empty e-mail field
}

// ---- order documents (invoices / POs): the buyer's addresses and numbers must never be the seller's
const addrTokens = (a) => new Set(String(a || "").toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter((w) => w.length > 2));
function sameAddress(a, b) {
  const x = addrTokens(a), y = addrTokens(b);
  if (x.size < 3 || y.size < 3) return false;
  let hit = 0;
  for (const w of x) if (y.has(w)) hit += 1;
  return hit / Math.min(x.size, y.size) >= 0.6;
}
export function dropSellerFromOrder(result) {
  const d = result?.data;
  if (!d || typeof d !== "object") return result;
  for (const key of ["gemAddress", "gemBuyerAddress"]) if (d[key] && d.sellerAddress && sameAddress(d[key], d.sellerAddress)) d[key] = null;
  const banned = String(d.sellerContact || "").split(",").map((n) => String(n).replace(/\D/g, "").slice(-10)).filter((x) => x.length === 10);
  for (const key of ["gemContact", "gemAltContact"]) {
    if (!d[key]) continue;
    const kept = String(d[key]).split(",").filter((n) => !banned.includes(String(n).replace(/\D/g, "").slice(-10)));
    d[key] = kept.length ? kept.join(",").trim() : null;
  }
  if (d.gemGst && d.invoiceGst && String(d.gemGst).trim().toUpperCase() === String(d.invoiceGst).trim().toUpperCase()) d.gemGst = null; // that is the seller's GST
  delete d.sellerAddress; delete d.sellerContact; // only used for the checks above
  return result;
}

// The seller's own phone numbers (the "Seller Details" part of the contract text, plus what the model read as sellerContact).
// They must never end up as the buyer's or consignee's contact, whatever a blank field or a garbled layout made the model pick.
const last10 = (n) => String(n).replace(/\D/g, "").slice(-10);
function sellerNumbersFromText(text) {
  const t = String(text || "").replace(/\s+/g, " ");
  const start = t.search(/Seller Details/i);
  if (start < 0) return [];
  return (t.slice(start, start + 900).match(PHONE_RE) || []).map(last10).filter((d) => d.length === 10);
}
function withoutNumbers(value, banned) {
  if (!value || !banned.length) return value;
  const kept = String(value).split(",").map((n) => n.trim()).filter((n) => n && !banned.includes(last10(n)));
  return kept.length ? kept.join(", ") : null;
}
function dropSellerNumbers(result, text) {
  const d = result?.data;
  if (!d || typeof d !== "object") return result;
  const banned = [...new Set([...sellerNumbersFromText(text), ...String(d.sellerContact || "").split(",").map(last10).filter((x) => x.length === 10)])];
  for (const key of ["buyerContact", "consigneeContact"]) if (key in d) d[key] = withoutNumbers(d[key], banned);
  return result;
}

// Applies the label-based buyer contact on top of the model's answer.
function applyTextBuyerContact(result, text) {
  if (result?.data && typeof result.data === "object") {
    const fromText = extractBuyerContactFromText(text);
    if (fromText !== undefined) result.data.buyerContact = fromText;
  }
  return result;
}

// ---- the three contract e-mail addresses are read from their labelled blocks (the model mixes them up: it copies the buyer's
// address into the consignee or the paying authority, or the seller's into the buyer)
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/;
const cleanEmail = (v) => { const m = EMAIL_RE.exec(String(v || "").replace(/\s*[[(]\s*at\s*[\])]\s*/gi, "@").replace(/\s*[[(]\s*dot\s*[\])]\s*/gi, ".").replace(/\s+@\s+/g, "@")); return m ? m[0].toLowerCase() : null; };
// The e-mail inside the block that starts at `startRe` and stops at the next section heading in `endRe`.
//   undefined -> the block is not in the text, or it has no "Email" label at all (leave the model's answer)
//   null      -> the block has an Email field but it is empty ("-") (store nothing, whatever the model guessed)
//   "a@b.in"  -> the address
function emailInBlock(text, startRe, endRe, span = 1400) {
  const t = String(text || "").replace(/\s+/g, " ");
  const start = t.search(startRe);
  if (start < 0) return undefined;
  let block = t.slice(start, start + span);
  const end = block.slice(12).search(endRe);
  if (end >= 0) block = block.slice(0, end + 12);
  const found = cleanEmail(block);
  if (found) return found;
  return /e-?mail|\u0908\u092e\u0947\u0932/i.test(block) ? null : undefined;
}
const SECTION_END = /Buyer Details|Consignee Details|Paying Authority|Payment Authority|Seller Details|Financial Approval|Product Details|Terms and Conditions|Delivery Details/i;
export function extractBuyerEmailFromText(text) { return emailInBlock(text, /Buyer Details/i, SECTION_END); }
export function extractConsigneeEmailFromText(text) { return emailInBlock(text, /Consignee Details/i, SECTION_END); }
export function extractSellerEmailFromText(text) { return emailInBlock(text, /Seller Details/i, SECTION_END); }

function applyContractEmails(result, text) {
  const d = result?.data;
  if (!d || typeof d !== "object" || !text) return result;
  const seller = extractSellerEmailFromText(text) || cleanEmail(d.sellerEmail);
  const pick = (key, fromText) => {
    let v = fromText !== undefined ? fromText : cleanEmail(d[key]);
    if (v && seller && v === seller) v = null; // the seller's own address is never the buyer's / consignee's / payer's
    d[key] = v;
  };
  pick("buyerEmail", extractBuyerEmailFromText(text));
  pick("consigneeEmail", extractConsigneeEmailFromText(text));
  const pa = extractPayingAuthorityEmailFromText(text);
  pick("paymentAuthorityEmail", pa === undefined ? undefined : cleanEmail(pa));
  return result;
}

function sanitizeContractData(result, text) {
  if (result?.data && typeof result.data === "object" && text) applyContractEmails(result, text);
  if (result?.data && typeof result.data === "object") {
    for (const key of ["buyerContact", "sellerContact", "consigneeContact"]) {
      if (key in result.data) result.data[key] = cleanContactNumber(result.data[key]);
    }
  }
  return result;
}

// The unit price in a GeM table is often misread as the MRP column. The printed Total Order Value is the check: when it does not match the
// extracted line amounts, a single-product contract is corrected from it (unit price = total / quantity). Several products are left as read,
// because there is no safe way to tell which line is wrong.
const money = (v) => { const n = Number(String(v ?? "").replace(/[^0-9.]/g, "")); return Number.isFinite(n) && n > 0 ? n : null; };
export function fixContractAmounts(result, text = "") {
  const d = result?.data;
  if (!d || typeof d !== "object" || !Array.isArray(d.products) || !d.products.length) return result;
  let total = money(d.totalOrderValue);
  if (!total && text) { const m = /Total Order Value[^0-9]{0,40}([\d,]+(?:\.\d+)?)/i.exec(text); if (m) total = money(m[1]); }
  if (!total) return result;
  d.totalOrderValue = total; // the screen compares it with what the lines add up to and warns on a difference
  const lineSum = d.products.reduce((a, p) => a + (money(p.totalValue) ?? ((money(p.quantity) ?? 0) * (money(p.unitPrice) ?? 0))), 0);
  if (Math.abs(lineSum - total) < 1) return result;
  if (d.products.length === 1) {
    const p = d.products[0];
    const qty = money(p.quantity);
    p.totalValue = total;
    if (qty) p.unitPrice = Math.round((total / qty) * 100) / 100;
  }
  return result;
}

export function callOpenAIContract(userText, meta) {
  const body = JSON.stringify({
    model: MODEL,
    temperature: 0,
    messages: [
      { role: "system", content: CONTRACT_EXTRACTION_PROMPT },
      { role: "user", content: userText },
    ],
  });
  return openAiRequest(body, meta).then((res) => applyTextBuyerContact(res, userText)).then((res) => sanitizeContractData(res, userText)).then((res) => dropSellerNumbers(res, userText)).then((res) => fixContractAmounts(res, userText));
}

export function callOpenAIVisionContract(base64, mimeType, meta) {
  const body = JSON.stringify({
    model: MODEL,
    temperature: 0,
    messages: [
      {
        role: "user",
        content: [
          { type: "text", text: CONTRACT_EXTRACTION_PROMPT },
          { type: "image_url", image_url: { url: `data:${mimeType};base64,${base64}`, detail: "high" } },
        ],
      },
    ],
  });
  return openAiRequest(body, meta).then(sanitizeContractData).then((res) => dropSellerNumbers(res, "")).then((res) => fixContractAmounts(res, ""));
}

// Reads a tax invoice (the C-S Transfer billing step): who issued it, who it is addressed to, number, date and lines.
export function callOpenAIInvoice(userText, meta) {
  const body = JSON.stringify({
    model: MODEL,
    temperature: 0,
    messages: [
      { role: "system", content: INVOICE_EXTRACTION_PROMPT },
      { role: "user", content: userText },
    ],
  });
  return openAiRequest(body, meta);
}

export function callOpenAIVisionInvoice(base64, mimeType, meta) {
  const body = JSON.stringify({
    model: MODEL,
    temperature: 0,
    messages: [
      {
        role: "user",
        content: [
          { type: "text", text: INVOICE_EXTRACTION_PROMPT },
          { type: "image_url", image_url: { url: `data:${mimeType};base64,${base64}`, detail: "high" } },
        ],
      },
    ],
  });
  return openAiRequest(body, meta);
}

// A free-form JSON answer for features that are not extraction (e.g. Quotation wording). userPayload is sent as JSON text.
// temperature: 0 = always the same answer; higher = more varied wording.
export function callOpenAIJson(system, userPayload, meta, { temperature = 0.2 } = {}) {
  const body = JSON.stringify({
    model: MODEL,
    temperature,
    response_format: { type: "json_object" },
    messages: [
      { role: "system", content: system },
      { role: "user", content: typeof userPayload === "string" ? userPayload : JSON.stringify(userPayload) },
    ],
  });
  return openAiRequest(body, meta);
}

// Web search through the Responses API (chat completions cannot browse). Returns { text, urls } where urls are the real pages the
// search cited, so nothing depends on addresses the model made up.
export async function callOpenAIWebSearch(prompt, meta = {}) {
  const apiKey = await resolveOpenAIKey();
  if (!apiKey || apiKey === "REPLACE_WITH_NEW_KEY") throw new Error("No OpenAI key is set.");
  let parsed;
  for (let attempt = 0; attempt < 2; attempt++) { // OpenAI sometimes answers "an error occurred": one more try
    const res = await fetch("https://api.openai.com/v1/responses", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ model: process.env.AI_SEARCH_MODEL || "gpt-4.1-mini", tools: [{ type: "web_search_preview" }], input: prompt }),
      signal: AbortSignal.timeout(60000),
    });
    parsed = await res.json();
    if (!parsed.error || !/error occurred|overloaded|try again/i.test(parsed.error.message || "")) break;
  }
  if (parsed.error) throw new Error(parsed.error.message);
  let text = "";
  const urls = [];
  for (const o of parsed.output || []) {
    if (o.type !== "message") continue;
    for (const c of o.content || []) {
      if (c.type !== "output_text") continue;
      text += c.text || "";
      for (const a of c.annotations || []) if (a.type === "url_citation" && a.url && !urls.includes(a.url)) urls.push(a.url);
    }
  }
  const u = parsed.usage;
  logUsage({ source: meta.source || "web-search", model: MODEL, // (priced as gpt-4o-mini; the search fee itself is not in this log)
     usage: u ? { promptTokens: u.input_tokens || 0, completionTokens: u.output_tokens || 0, totalTokens: u.total_tokens || 0 } : null, user: meta.user });
  return { text, urls };
}

// Looks at one picture and answers a question about it as JSON.
export function callOpenAIImageJson(question, base64, mimeType, meta) {
  const body = JSON.stringify({
    model: MODEL,
    temperature: 0,
    response_format: { type: "json_object" },
    messages: [{ role: "user", content: [
      { type: "text", text: question },
      { type: "image_url", image_url: { url: `data:${mimeType};base64,${base64}`, detail: "low" } },
    ] }],
  });
  return openAiRequest(body, meta);
}

// The E-Way Bill number (12 digits) on an uploaded E-Way Bill picture. Returns { data: { ewayBillNo }, usage }.
export function callOpenAIVisionEway(base64, mimeType, meta) {
  const body = JSON.stringify({
    model: MODEL,
    temperature: 0,
    response_format: { type: "json_object" },
    messages: [{
      role: "user",
      content: [
        { type: "text", text: 'This is an Indian E-Way Bill. Read its E-Way Bill number (12 digits, printed after "E-Way Bill No"). Answer only JSON: {"ewayBillNo": "<12 digits or empty string if not visible>"}.' },
        { type: "image_url", image_url: { url: `data:${mimeType};base64,${base64}`, detail: "high" } },
      ],
    }],
  });
  return openAiRequest(body, meta);
}
