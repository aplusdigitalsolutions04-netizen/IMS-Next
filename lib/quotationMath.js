// Quotation numbers, GST maths and "Rupees ... Only". Pure functions (no database): the server uses them for the PDF and the screen uses
// them for the live totals, so both always show the same figures.

const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);

/** "1,23,456.70" (Indian digit grouping). */
export function inr(n, decimals = 2) {
  const v = r2(num(n));
  const [whole, frac = ""] = Math.abs(v).toFixed(decimals).split(".");
  let head = whole;
  if (whole.length > 3) {
    const last3 = whole.slice(-3);
    const rest = whole.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",");
    head = `${rest},${last3}`;
  }
  return `${v < 0 ? "-" : ""}${head}${decimals ? `.${frac}` : ""}`;
}

const ONES = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
const below100 = (n) => (n < 20 ? ONES[n] : `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ""}`);
const below1000 = (n) => (n >= 100 ? `${ONES[Math.floor(n / 100)]} Hundred${n % 100 ? ` ${below100(n % 100)}` : ""}` : below100(n));

/** 250000 -> "Rupees Two Lakh Fifty Thousand Only"; 1234.5 -> "Rupees One Thousand Two Hundred Thirty Four and Fifty Paise Only". */
export function amountInWords(amount) {
  const v = Math.round(Math.abs(num(amount)) * 100);
  let rupees = Math.floor(v / 100);
  const paise = v % 100;
  if (rupees === 0 && paise === 0) return "Rupees Zero Only";
  const parts = [];
  const crore = Math.floor(rupees / 10000000); rupees %= 10000000;
  const lakh = Math.floor(rupees / 100000); rupees %= 100000;
  const thousand = Math.floor(rupees / 1000); rupees %= 1000;
  if (crore) parts.push(`${below1000(crore)} Crore`);
  if (lakh) parts.push(`${below100(lakh)} Lakh`);
  if (thousand) parts.push(`${below100(thousand)} Thousand`);
  if (rupees) parts.push(below1000(rupees));
  const rupeeText = parts.join(" ");
  const paiseText = paise ? `${below100(paise)} Paise` : "";
  return `Rupees ${[rupeeText, paiseText].filter(Boolean).join(" and ")} Only`;
}

/** Indian financial year of a date: 2026-11-15 -> "2026-27"; 2027-02-10 -> "2026-27". */
export function financialYear(dateLike) {
  const d = new Date(dateLike);
  const y = Number.isNaN(d.getTime()) ? new Date().getFullYear() : d.getFullYear();
  const m = Number.isNaN(d.getTime()) ? new Date().getMonth() : d.getMonth(); // 0 = January
  const start = m >= 3 ? y : y - 1;
  return `${start}-${String(start + 1).slice(-2)}`;
}

/**
 * items: [{ qty, rate, gstPct }]; gstMode:
 *   "exclusive" - rate is the price WITHOUT GST; GST is added on top.
 *   "inclusive" - rate is the final price WITH GST (the quotation states the base rate and the GST inside it).
 * Returns each line (unit rate without tax, GST per unit, taxable value, GST, CGST/SGST halves, line total), the totals and a tax summary per rate.
 */
export function computeQuotation(items, gstMode = "exclusive") {
  const lines = (items || []).map((it) => {
    const qty = num(it.qty);
    const pct = num(it.gstPct);
    const rate = num(it.rate);
    let unitEx;
    let lineTotal;
    if (gstMode === "inclusive") {
      lineTotal = r2(qty * rate);
      unitEx = r2(rate / (1 + pct / 100));
    } else {
      unitEx = r2(rate);
      lineTotal = r2(qty * unitEx * (1 + pct / 100));
    }
    const taxable = gstMode === "inclusive" ? r2(lineTotal / (1 + pct / 100)) : r2(qty * unitEx);
    const gst = r2(lineTotal - taxable);
    const cgst = r2(gst / 2);
    return { qty, gstPct: pct, unitRateEx: unitEx, gstPerUnit: qty ? r2(gst / qty) : 0, taxable, gst, cgst, sgst: r2(gst - cgst), total: lineTotal };
  });
  const sum = (k) => r2(lines.reduce((a, l) => a + l[k], 0));
  const byRate = new Map();
  for (const l of lines) {
    const e = byRate.get(l.gstPct) || { gstPct: l.gstPct, taxable: 0, cgst: 0, sgst: 0, gst: 0 };
    e.taxable = r2(e.taxable + l.taxable); e.cgst = r2(e.cgst + l.cgst); e.sgst = r2(e.sgst + l.sgst); e.gst = r2(e.gst + l.gst);
    byRate.set(l.gstPct, e);
  }
  const totals = { qty: sum("qty"), taxable: sum("taxable"), gst: sum("gst"), cgst: sum("cgst"), sgst: sum("sgst"), grand: sum("total") };
  return { lines, totals, taxSummary: [...byRate.values()], words: amountInWords(totals.grand) };
}
