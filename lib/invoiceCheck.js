import { isSameCompany, extractGstins } from "./companyMatch.js";

// Checks for the C-S Transfer billing step, on what the AI read from the uploaded invoice:
//   checkParty         is the invoice addressed to the right company (and issued by the right one)?
//   matchInvoiceItems  which invoice line belongs to which transferred item, with its price
//   normalizeInvoice   cleans the AI answer into dates / numbers the form can use

const num = (v) => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(String(v).replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
};
const clean = (v) => { const s = String(v ?? "").trim(); return s ? s : null; };

/** The AI answer as the form needs it: trimmed texts, a YYYY-MM-DD date, numeric lines. */
export function normalizeInvoice(x = {}) {
  const date = String(x.invoiceDate || "").slice(0, 10);
  return {
    invoiceNumber: clean(x.invoiceNumber),
    invoiceDate: /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null,
    sellerName: clean(x.sellerName), sellerGstin: clean(x.sellerGstin),
    buyerName: clean(x.buyerName), buyerGstin: clean(x.buyerGstin),
    shipToName: clean(x.shipToName), shipToGstin: clean(x.shipToGstin),
    totalAmount: num(x.totalAmount),
    items: (Array.isArray(x.items) ? x.items : []).map((i) => ({
      description: String(i?.description ?? "").trim(),
      quantity: num(i?.quantity), unitPrice: num(i?.unitPrice),
      serials: (Array.isArray(i?.serials) ? i.serials : []).map((s) => String(s).trim()).filter(Boolean),
    })).filter((i) => i.description),
  };
}

/**
 * Is the party printed on the invoice the expected company?
 *   status "match"    the GSTIN (or, failing that, the name) is the expected company's
 *   status "mismatch" something was read but it is not the expected company; `other` names another company of ours when it is one
 *   status "unknown"  no name or GSTIN could be read, so nothing can be said
 * `expected` and the entries of `companies` look like { guid, name, gstNumber, additionalGstNumbers }.
 */
export function checkParty({ name, gstin }, expected, companies = []) {
  const hasGst = extractGstins(gstin).length > 0;
  if (!hasGst && !clean(name)) return { status: "unknown", found: { name: null, gstin: null } };
  const found = { name: clean(name), gstin: hasGst ? extractGstins(gstin).join(", ") : null };

  // The GSTIN is the reliable identifier: when one was read it must be the expected company's, whatever the name says.
  if (hasGst) {
    const gstOk = isSameCompany(null, gstin, expected);
    if (gstOk) return { status: "match", found, by: "gstin" };
    const other = companies.find((c) => c.guid !== expected.guid && isSameCompany(null, gstin, c));
    return { status: "mismatch", found, other: other ? other.name : null };
  }
  if (isSameCompany(name, null, expected)) return { status: "match", found, by: "name" };
  const other = companies.find((c) => c.guid !== expected.guid && isSameCompany(name, null, c));
  return { status: "mismatch", found, other: other ? other.name : null };
}

// Model codes (letters + digits, like "1008a" or "px-100") are the reliable part of a product name.
const words = (t) => String(t || "").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
const codes = (t) => words(t).filter((w) => w.length >= 3 && /\d/.test(w) && /[a-z]/.test(w));

function score(item, line) {
  const text = ` ${words(line.description).join(" ")} `;
  const variant = words(item.variantName);
  const full = variant.length > 0 && text.includes(` ${variant.join(" ")} `);
  const vcodes = codes(item.variantName);
  const codeHit = vcodes.length > 0 && vcodes.every((c) => text.includes(c));
  const nameWords = words(item.itemName).filter((w) => w.length >= 3);
  const nameHit = nameWords.length > 0 && nameWords.every((w) => text.includes(w));
  if (full || codeHit) return 2;
  if (nameHit) return 1;
  return 0;
}

/**
 * Pairs each transferred item with an invoice line: the line that names its model (or, weaker, its item name).
 * A line is used for one item only and only when the choice is clear. Returns one entry per item:
 *   { itemGuid, matched, price, invoiceQty, qtyDiffers }
 * `qtyDiffers` is true when the invoice quantity is not the quantity being transferred.
 */
export function matchInvoiceItems(items, lines) {
  const taken = new Set();
  const out = [];
  for (const item of items) {
    const ranked = lines
      .map((line, idx) => ({ line, idx, s: score(item, line) }))
      .filter((r) => r.s > 0 && !taken.has(r.idx))
      .sort((a, b) => b.s - a.s);
    const best = ranked[0];
    const clear = best && (ranked.length === 1 || ranked[1].s < best.s);
    if (!clear) { out.push({ itemGuid: item.guid, matched: false, price: null, invoiceQty: null, qtyDiffers: false }); continue; }
    taken.add(best.idx);
    const qty = best.line.quantity;
    out.push({ itemGuid: item.guid, matched: true, price: best.line.unitPrice, invoiceQty: qty, qtyDiffers: qty !== null && Number(qty) !== Number(item.qty) });
  }
  return out;
}
