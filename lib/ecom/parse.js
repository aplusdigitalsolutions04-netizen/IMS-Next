// Extract AWB, Order ID, products, quantity, ASIN, SKU and date from label/invoice text.
// A PDF may hold many pages (one Amazon invoice or label per page): parsePage() works on one page.

const ORDER_RE = /\b(\d{3}-\d{7}-\d{7})\b/;
const ASIN_RE = /\b(B0[A-Z0-9]{8})\b/;

export function normalizeKey(desc) {
  return String(desc || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().slice(0, 250);
}

function findAwb(text) {
  const labelled = text.match(/(?:AWB|Waybill|Way\s*bill|Tracking)\s*(?:No\.?|Number|ID|#)?\s*[:\-#]?\s*([A-Z0-9]{8,20})\b/i);
  if (labelled && /\d/.test(labelled[1])) return labelled[1].toUpperCase();
  const amazon = text.match(/\b(TBA\d{9,14})\b/);
  return amazon ? amazon[1].toUpperCase() : null;
}

const splitLines = (text) => text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

// Lines of an invoice table that carry prices/tax, not product text.
const NOISE_LINE = /^(\d+|IGST|CGST|SGST|UTGST|HSN:.*)$/i;

/**
 * Amazon tax invoice table: every item ends with "| ASIN ( SKU )"; price rows, serial numbers and
 * tax labels are interleaved with it, so they are stripped before splitting the text per ASIN.
 */
const money = (v) => Number(String(v).replace(/,/g, ''));

function findInvoiceItems(text) {
  const lines = splitLines(text);
  let start = lines.findIndex((l) => /Rate\s+Type\s+Amount/i.test(l));
  start = start >= 0 ? start + 1 : lines.findIndex((l) => /^description\b/i.test(l)) + 1;
  let end = lines.findIndex((l, i) => i >= start && /^TOTAL:/i.test(l));
  if (end < 0) end = lines.length;
  const region = lines.slice(start, end);
  if (!region.some((l) => /B0[A-Z0-9]{8}/.test(l))) return [];

  // One price row per item: unit price [discount] qty net amount tax% [IGST] tax amount total amount.
  const rows = [];
  const rowRe = /₹([\d,.]+)\s+(?:-₹[\d,.]+\s+)?(\d{1,4})\s+₹([\d,.]+)\s+\d+%\s+(?:(?:IGST|CGST|SGST|UTGST)\s+)?₹([\d,.]+)\s+₹([\d,.]+)/g;
  for (const m of region.join(' ').matchAll(rowRe)) {
    rows.push({ quantity: Number(m[2]), unit_price: money(m[1]), net_amount: money(m[3]), tax_amount: money(m[4]), total_amount: money(m[5]) });
  }

  // Strip price/tax tokens (they can share a line with the ASIN/SKU text) and tax-label lines.
  const cleaned = region
    .filter((l) => !NOISE_LINE.test(l))
    .map((l) => {
      if (!l.includes('₹')) return l.replace(/\s+(IGST|CGST|SGST|UTGST)\s*$/i, '');
      return l.replace(/-?₹[\d,.]+/g, ' ').replace(/\b\d+%/g, ' ').replace(/\b(IGST|CGST|SGST|UTGST)\b/gi, ' ')
        .replace(/(^|\s)\d{1,4}(?=\s|$)/g, ' ');
    })
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join(' ');

  const items = [];
  let prev = 0;
  for (const m of cleaned.matchAll(/\|?\s*(B0[A-Z0-9]{8})\s*\(\s*([^)]*?)\s*\)/g)) {
    const description = cleaned.slice(prev, m.index).replace(/\|\s*$/, '').replace(/\s+/g, ' ').trim();
    prev = m.index + m[0].length;
    if (!description) continue;
    items.push({ description: description.slice(0, 500), asin: m[1], sku: m[2] || null, quantity: 1, ...(rows[items.length] || {}) });
  }
  return items;
}

/** Shipping charge (total incl. tax) and invoice grand total from an Amazon invoice page. */
function findInvoiceAmounts(text) {
  const out = { shipping_charges: null, invoice_total: null };
  const ship = text.match(/Shipping Charges([\s\S]{0,120})/i);
  if (ship) {
    const a = [...ship[1].matchAll(/₹([\d,.]+)/g)].map((m) => money(m[1]));
    if (a.length >= 4) out.shipping_charges = a[3];
  }
  const tot = text.match(/TOTAL:\s*₹([\d,.]+)\s+₹([\d,.]+)/i);
  if (tot) out.invoice_total = money(tot[2]);
  return out;
}

function findDescription(text) {
  const lines = splitLines(text);
  const labelled = text.match(/(?:Product(?:\s*(?:Name|Description))?|Item(?:\s*Description)?|Description)\s*[:\-]\s*(.+)/i);
  if (labelled && labelled[1].trim().length > 3) return labelled[1].trim().slice(0, 500);
  const i = lines.findIndex((l) => /^description\b/i.test(l) || /\bdescription\b.*\bqty\b/i.test(l));
  if (i >= 0 && lines[i + 1] && !/Rate\s+Type|Unit\s+Net|^No\b/i.test(lines[i + 1])) {
    return lines[i + 1].replace(/\s+\d+(\.\d+)?\s*$/g, '').replace(/^\d+\s+/, '').slice(0, 500);
  }
  return null;
}

function findQty(text) {
  const m = text.match(/\b(?:Qty|Quantity)\s*[:\-]?\s*(\d{1,4})\b/i);
  return m ? Math.max(1, Number(m[1])) : null;
}

/**
 * The customer's name. The invoice has a text layer, so its "Shipping Address :" heading followed by the name is
 * reliable; the label is OCR and often garbles the name, so it is only the fallback ("Ship To:" + the next line).
 */
function cleanName(v) {
  const name = String(v || "").replace(/[^\p{L}\p{N}\s.,&'()-]/gu, " ").replace(/\s+/g, " ").trim();
  if (!/\p{L}{2,}/u.test(name) || name.length < 3) return null;
  return name.slice(0, 100);
}

function findCustomer(text) {
  const lines = splitLines(text);
  let i = lines.findIndex((l) => /^Shipping Address\s*:?$/i.test(l));
  if (i >= 0) {
    for (const line of lines.slice(i + 1, i + 7)) {
      if (line.includes(":") || /^(IN|\*)$/i.test(line) || /^(GST|PAN|State|Place of|Dynamic|Sold By|Billing|Tax Invoice)/i.test(line)) continue;
      const n = cleanName(line);
      if (n) return n;
    }
  }
  const same = text.match(/Shipping Address\s*:\s*([^\n]{3,60})/i);
  if (same && cleanName(same[1])) return cleanName(same[1]);
  i = lines.findIndex((l) => /^Ship\s*To\s*:/i.test(l));
  if (i >= 0) {
    const rest = lines[i].replace(/^Ship\s*To\s*:?/i, "").trim();
    const candidate = rest && !/\d/.test(rest) ? rest : lines[i + 1];
    return cleanName(candidate);
  }
  return null;
}

/** Order IDs on scanned labels come back as "404 – 3439739 – 8785164": allow spaces and any dash. */
function findOrderId(text) {
  const m = text.match(/Order\s*(?:Number|ID|No\.?)\s*[:\-]?\s*(\d{3})\s*[-–—]\s*(\d{7})\s*[-–—]\s*(\d{7})/i)
    || text.match(/(\d{3})\s*[-–—]\s*(\d{7})\s*[-–—]\s*(\d{7})/);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

function findDate(text) {
  let m = text.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = text.match(/Ship Date\s*:?\s*(\d{2})[./-](\d{2})[./-](\d{4})/i) || text.match(/Invoice Date\s*:\s*(\d{2})[./-](\d{2})[./-](\d{4})/i) || text.match(/\b(\d{2})[./-](\d{2})[./-](\d{4})\b/);
  if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  return null;
}

/** Parse the text of one page. Returns { orderId, awb, date, items:[{description,quantity,asin,sku}] }. */
export function parsePage(text) {
  const t = text || '';
  let items = findInvoiceItems(t);
  if (!items.length) {
    const description = findDescription(t);
    if (description) items = [{ description, quantity: findQty(t) || 1, asin: (t.match(ASIN_RE) || [])[1] || null, sku: null }];
  }
  const first = items[0] || {};
  return {
    orderId: findOrderId(t),
    awb: findAwb(t) || (items.length ? null : (t.match(/(\d{12,14})/) || [])[1] || null),
    date: findDate(t),
    customer: findCustomer(t),
    items,
    ...findInvoiceAmounts(t),
    // single-item convenience fields
    description: first.description || null,
    quantity: first.quantity || null,
    asin: first.asin || null,
    sku: first.sku || null,
  };
}

export const parseLabelText = parsePage;
