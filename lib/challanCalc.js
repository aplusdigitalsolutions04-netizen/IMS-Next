// Pure helpers shared by the server (draft building) and the browser (live preview / print).
// A challan's `data` is one JSON object (see buildChallanDraft in app/api/challan): letterhead, parties, items.

export const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
export const money = (n) => Number(n || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// Indian financial year of a date: 1 Apr (yy) – 31 Mar (yy+1)  ->  "26-27"
export function fyOf(dateLike) {
  const d = dateLike ? new Date(dateLike) : new Date();
  const y = d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1;
  const p = (n) => String(n % 100).padStart(2, "0");
  return `${p(y)}-${p(y + 1)}`;
}

// Per item: price is per unit; `priceIncludesTax` says whether that price already has GST in it.
export function calcItem(it, priceIncludesTax) {
  const qty = Number(it.qty) || 0;
  const rate = Number(it.rate) || 0;
  const taxRate = Number(it.taxRate) || 0;
  const gross = qty * rate;
  const taxable = priceIncludesTax ? gross / (1 + taxRate / 100) : gross;
  const tax = taxable * (taxRate / 100);
  return { taxable: r2(taxable), cgst: r2(tax / 2), sgst: r2(tax / 2), tax: r2(tax), amount: r2(taxable + tax) };
}

export function calcTotals(data) {
  const inc = data.priceIncludesTax !== false;
  const lines = (data.items || []).map((it) => ({ ...it, ...calcItem(it, inc) }));
  const hsn = {};
  for (const l of lines) {
    const key = `${l.hsn || "-"}|${Number(l.taxRate) || 0}`;
    const h = (hsn[key] ||= { hsn: l.hsn || "-", taxRate: Number(l.taxRate) || 0, taxable: 0, cgst: 0, sgst: 0, tax: 0 });
    h.taxable += l.taxable; h.cgst += l.cgst; h.sgst += l.sgst; h.tax += l.tax;
  }
  const hsnRows = Object.values(hsn).map((h) => ({ ...h, taxable: r2(h.taxable), cgst: r2(h.cgst), sgst: r2(h.sgst), tax: r2(h.tax) }));
  const sum = (k) => r2(lines.reduce((s, l) => s + l[k], 0));
  return {
    lines, hsnRows,
    qty: lines.reduce((s, l) => s + (Number(l.qty) || 0), 0),
    taxable: sum("taxable"), cgst: sum("cgst"), sgst: sum("sgst"), tax: sum("tax"),
    grandTotal: sum("amount"),
  };
}

const ONES = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
const below100 = (n) => (n < 20 ? ONES[n] : `${TENS[Math.floor(n / 10)]}${n % 10 ? " " + ONES[n % 10] : ""}`);
const below1000 = (n) => (n >= 100 ? `${ONES[Math.floor(n / 100)]} Hundred${n % 100 ? " " + below100(n % 100) : ""}` : below100(n));

export function amountInWords(amount) {
  const total = Math.round(Number(amount || 0) * 100);
  let rupees = Math.floor(total / 100);
  const paise = total % 100;
  if (rupees === 0 && paise === 0) return "Rupees Zero Only";
  const parts = [];
  const crore = Math.floor(rupees / 10000000); rupees %= 10000000;
  const lakh = Math.floor(rupees / 100000); rupees %= 100000;
  const thousand = Math.floor(rupees / 1000); rupees %= 1000;
  if (crore) parts.push(`${below1000(crore)} Crore`);
  if (lakh) parts.push(`${below100(lakh)} Lakh`);
  if (thousand) parts.push(`${below100(thousand)} Thousand`);
  if (rupees) parts.push(below1000(rupees));
  let words = `Rupees ${parts.join(" ") || "Zero"}`;
  if (paise) words += ` and ${below100(paise)} Paise`;
  return `${words} Only`;
}
