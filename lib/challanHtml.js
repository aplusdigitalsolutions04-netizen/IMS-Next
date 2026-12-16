import { calcTotals, amountInWords, money } from "@/lib/challanCalc";

const esc = (s) =>
  String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const nl = (s) => esc(s).replace(/\n/g, "<br/>");
const fmtDate = (d) => {
  if (!d) return "";
  const x = new Date(d);
  if (isNaN(x)) return esc(d);
  const p = (n) => String(n).padStart(2, "0");
  return `${p(x.getDate())}-${p(x.getMonth() + 1)}-${x.getFullYear()}`;
};

// Printable A4 challan, laid out like the company's challan PDF: the item table stretches to fill the page, so the
// totals, HSN tax table, amount in words, declaration, bank details and terms always sit at the bottom of ONE page.
export function buildChallanHtml(data, { autoPrint = false } = {}) {
  const c = data.company || {};
  const t = calcTotals(data);
  const kv = (label, value, w = 92) =>
    `<div class="kv"><span class="k" style="width:${w}px">${label}</span><span class="col">:</span><span class="v">${esc(value)}</span></div>`;
  const party = (title, p = {}) => `
    <div class="pt">${title}</div>
    <div class="pn">${esc(p.name)}</div>
    <div class="pa">${nl(p.address)}</div>
    ${kv("Party PAN", p.pan, 88)}${kv("Party E-Mail ID", p.email, 88)}${kv("Party Mobile No", p.mobile, 88)}${kv("Party Pincode", p.pincode, 88)}${kv("GSTIN / UIN", p.gstin, 88)}`;

  const rows = t.lines
    .map(
      (l, i) => `<tr class="it">
      <td class="c">${i + 1}</td>
      <td>${nl(l.desc)}</td>
      <td class="c">${esc(l.hsn)}</td>
      <td class="c">${esc(l.qty)}${l.unit ? " " + esc(l.unit) : ""}</td>
      <td class="r">${money(l.rate)}</td>
      <td class="r">${money(l.amount)}</td></tr>`
    )
    .join("");
  const hsnRows = t.hsnRows
    .map((h) => `<tr><td class="c">${esc(h.hsn)}</td><td class="c">${h.taxRate}%</td><td class="r">${money(h.taxable)}</td><td class="r">${money(h.cgst)}</td><td class="r">${money(h.sgst)}</td><td class="r">${money(h.tax)}</td></tr>`)
    .join("");
  const terms = String(c.terms || "").split("\n").map((s) => s.trim()).filter(Boolean).map((s) => `<div>${esc(s)}</div>`).join("");

  return `<!DOCTYPE html><html><head><meta charset="UTF-8"/><title>${esc(data.challanNo || "Challan")}</title>
<style>
  @page { size: A4; margin: 8mm; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; background: #fff; }
  body { font-family: Arial, Helvetica, sans-serif; font-size: 10.5px; line-height: 1.35; color: #111; }
  .sheet { border: 1px solid #000; height: 280mm; display: flex; flex-direction: column; }
  table { width: 100%; border-collapse: collapse; }
  td, th { border: 1px solid #000; padding: 3px 6px; vertical-align: top; }
  th { background: #f1f1f1; font-weight: 700; }
  .c { text-align: center; } .r { text-align: right; }
  .row { border-bottom: 1px solid #000; }
  .top { display: flex; justify-content: space-between; padding: 4px 8px; }
  .head { position: relative; text-align: center; padding: 4px 8px 6px; min-height: 64px; }
  .head .logo { position: absolute; right: 8px; top: 50%; transform: translateY(-50%); max-height: 56px; max-width: 150px; object-fit: contain; }
  .head h2 { margin: 0; font-size: 12px; letter-spacing: 1px; }
  .head h1 { margin: 1px 0 2px; font-size: 17px; }
  .two { display: flex; } .two > div { flex: 1; padding: 5px 8px; } .two > div + div { border-left: 1px solid #000; }
  .kv { display: flex; } .kv .k { flex: none; } .kv .col { width: 10px; flex: none; } .kv .v { flex: 1; }
  .pt { font-weight: 700; } .pn { font-weight: 700; } .pa { margin-bottom: 2px; }
  .items { flex: 1; display: flex; flex-direction: column; min-height: 0; }
  .items table { height: 100%; }
  .items tr.it td, .items tr.fill td { border-top: 0; border-bottom: 0; }
  .items tr.fill td { height: 100%; border-top: 0; border-bottom: 0; }
  .items tr.fill td { padding: 0; }
  .ctr { text-align: center; }
  .foot { display: flex; border-top: 1px solid #000; }
  .foot > div { padding: 5px 8px; flex: 1; }
  .foot > div + div { border-left: 1px solid #000; }
  .sig { height: 38px; }
</style></head><body><div class="sheet">
  <div class="top"><span></span><span>Original Copy</span></div>
  <div class="head row">${c.logo ? `<img class="logo" src="${esc(c.logo)}" alt=""/>` : ""}
    <h2>Challan</h2><h1>${esc(c.name)}</h1>
    <div>${nl(c.address)}</div><div>PAN : ${esc(c.pan)} &nbsp;&nbsp; GSTIN : <b>${esc(c.gstin)}</b></div>
    <div>Tel. : ${esc(c.phone)} &nbsp; email : ${esc(c.email)}</div></div>
  <div class="two row">
    <div>${kv("<b>Order No.</b>", data.challanNo, 70)}${kv("<b>Date</b>", fmtDate(data.date), 70)}${kv("<b>Transport</b>", data.transport, 70)}</div>
    <div>${kv("<b>Vehicle No.</b>", data.vehicleNo, 80)}${kv("<b>Station</b>", data.station, 80)}${kv("<b>E-Way Bill No.</b>", data.ewayBillNo, 80)}</div>
  </div>
  <div class="two row">
    <div>${party("Billed to :", data.orderTo)}</div>
    <div>${party("Shipped to :", data.shippedTo)}</div>
  </div>
  <div class="row" style="padding:4px 8px"><b>Order ID :</b> ${esc(data.orderRef)} &nbsp;&nbsp;&nbsp;&nbsp; <b>Order Date :</b> ${fmtDate(data.orderDate)}</div>
  <div class="items"><table>
    <thead><tr><th style="width:5%">S.N.</th><th>Description of Goods</th><th style="width:11%">HSN/SAC<br/>Code</th><th style="width:9%">Qty.</th><th style="width:13%">Unit Price</th><th style="width:14%">Amount (₹)</th></tr></thead>
    <tbody>${rows}
      <tr class="fill"><td></td><td></td><td></td><td></td><td></td><td></td></tr>
      <tr><td colspan="3" class="r"><b>Grand Total</b></td><td class="c"><b>${t.qty}</b></td><td></td><td class="r"><b>${money(t.grandTotal)}</b></td></tr>
    </tbody></table></div>
  <table style="border-top:0"><thead><tr><th>HSN/SAC</th><th>Tax Rate</th><th>Taxable Amt.</th><th>CGST Amt.</th><th>SGST Amt.</th><th>Total Tax</th></tr></thead>
    <tbody>${hsnRows}
      <tr><td colspan="2" class="r"><b>Total</b></td><td class="r"><b>${money(t.taxable)}</b></td><td class="r"><b>${money(t.cgst)}</b></td><td class="r"><b>${money(t.sgst)}</b></td><td class="r"><b>${money(t.tax)}</b></td></tr>
    </tbody></table>
  <div class="row" style="padding:4px 8px"><b>${esc(amountInWords(t.grandTotal))}</b></div>
  <div class="row ctr" style="padding:4px 8px"><b>Declaration</b><br/>${nl(c.declaration)}</div>
  <div class="row" style="padding:4px 8px">${nl(c.bankDetails)}</div>
  <div class="foot" style="border-top:0">
    <div><b>Terms &amp; Conditions</b><br/>E.&amp; O.E.${terms}</div>
    <div class="r">For <b>${esc(c.name)}</b><div class="sig"></div>Authorised Signatory</div>
  </div>
</div>${autoPrint ? "<script>setTimeout(function(){window.print()},400)</script>" : ""}</body></html>`;
}
