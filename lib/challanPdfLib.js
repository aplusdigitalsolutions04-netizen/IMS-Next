import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { calcTotals, amountInWords } from "@/lib/challanCalc";

// The challan as an A4 PDF, drawn directly with pdf-lib (pure JavaScript). It needs no Chrome, no native library and no
// font file, so it works on a plain shared host. It mirrors the layout of buildChallanHtml (lib/challanHtml.js):
// letterhead, order / transport block, billed-to + shipped-to, the item table filling the page, then the HSN tax table,
// amount in words, declaration, bank details, terms and the signature box at the bottom.

const W = 595.28, H = 841.89, M = 23; // page and margin in points (8 mm)
const L = M, R = W - M;
const PAD = 5;

// The built-in PDF fonts only have Latin characters; the rupee sign and anything else outside them is replaced.
const clean = (s) => String(s ?? "").replace(/₹/g, "Rs.").replace(/[•·]/g, "-").replace(/[\r\t]/g, " ").replace(/[^\n\x20-\x7E -ÿ]/g, "?");
const money = (n) => Number(n || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).replace(/₹/g, "");
const fmtDate = (d) => {
  if (!d) return "";
  const x = new Date(d);
  if (isNaN(x)) return clean(d);
  const p = (n) => String(n).padStart(2, "0");
  return `${p(x.getDate())}-${p(x.getMonth() + 1)}-${x.getFullYear()}`;
};

// `lh` = the company's full letterhead ({ mime, data, top, bottom } from lib/letterhead.js) or null. With it, the letterhead is drawn as
// the background of every page, the challan is kept between its header and footer, and the company name / address / logo block is
// left out (the letterhead already carries it).
export async function renderChallanPdfLib(data, lh = null) {
  const c = data.company || {};
  const t = calcTotals(data);
  const doc = await PDFDocument.create();
  let lhPage = null;
  if (lh?.data) {
    try {
      if (lh.mime === "application/pdf") [lhPage] = await doc.embedPdf(lh.data, [0]);
      else lhPage = lh.mime === "image/png" ? await doc.embedPng(lh.data) : await doc.embedJpg(lh.data);
    } catch { lhPage = null; /* an unreadable letterhead must not stop the challan: the plain layout is used */ }
  }
  const T = lhPage ? H - lh.top : H - M;
  const B = lhPage ? lh.bottom : M;
  const addPage = () => {
    const p = doc.addPage([W, H]);
    if (lhPage) { if (lh.mime === "application/pdf") p.drawPage(lhPage, { x: 0, y: 0, width: W, height: H }); else p.drawImage(lhPage, { x: 0, y: 0, width: W, height: H }); }
    return p;
  };
  const reg = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const black = rgb(0, 0, 0);
  const grey = rgb(0.945, 0.945, 0.945);

  const width = (s, size, f = reg) => f.widthOfTextAtSize(s, size);
  // wraps text (with its own line breaks) to a width
  const wrap = (text, size, maxW, f = reg) => {
    const out = [];
    for (const para of clean(text).split("\n")) {
      let line = "";
      for (const word of para.split(" ")) {
        const test = line ? `${line} ${word}` : word;
        if (width(test, size, f) <= maxW || !line) {
          // a single very long word is broken by characters
          if (width(test, size, f) > maxW && !line) {
            let chunk = "";
            for (const ch of word) { if (width(chunk + ch, size, f) > maxW) { out.push(chunk); chunk = ch; } else chunk += ch; }
            line = chunk;
          } else line = test;
        } else { out.push(line); line = word; }
      }
      out.push(line);
    }
    return out;
  };

  let page = addPage();
  const hline = (y, x1 = L, x2 = R) => page.drawLine({ start: { x: x1, y }, end: { x: x2, y }, thickness: 0.7, color: black });
  const vline = (x, y1, y2) => page.drawLine({ start: { x, y: y1 }, end: { x, y: y2 }, thickness: 0.7, color: black });
  const txt = (s, x, y, size = 8.5, f = reg, align = "left", maxW = 0) => {
    const str = clean(s);
    const w = width(str, size, f);
    const px = align === "center" ? x + (maxW - w) / 2 : align === "right" ? x + maxW - w : x;
    page.drawText(str, { x: px, y, size, font: f, color: black });
  };
  const LH = 11; // line height of 8.5pt text

  // ---- letterhead
  let y = T - 2;
  txt("Original Copy", L, y - 8, 8, reg, "right", R - L - PAD);
  y -= 14;
  let logo = null;
  if (!lhPage && c.logo && /^data:image\/(png|jpe?g);base64,/i.test(c.logo)) {
    try {
      const bytes = Buffer.from(c.logo.split(",")[1], "base64");
      logo = /png/i.test(c.logo.slice(0, 20)) ? await doc.embedPng(bytes) : await doc.embedJpg(bytes);
    } catch { logo = null; /* an unreadable logo: the challan is still made, without it */ }
  }
  const headTop = y;
  txt("Challan", L, y - 9, 9, bold, "center", R - L);
  y -= 24;
  if (lhPage) {
    y += 6; // the company block is on the letterhead
  } else {
    txt(c.name, L, y, 14, bold, "center", R - L);
    y -= 15;
    for (const ln of wrap(c.address, 8.5, R - L - 190)) { txt(ln, L, y, 8.5, reg, "center", R - L); y -= LH; }
    txt(`PAN : ${c.pan || ""}     GSTIN : ${c.gstin || ""}`, L, y, 8.5, reg, "center", R - L); y -= LH;
    txt(`Tel. : ${c.phone || ""}     email : ${c.email || ""}`, L, y, 8.5, reg, "center", R - L); y -= 7;
  }
  if (logo) {
    const sc = Math.min(130 / logo.width, 52 / logo.height, 1);
    const lw = logo.width * sc, lh2 = logo.height * sc;
    page.drawImage(logo, { x: R - lw - PAD, y: headTop - (headTop - y) / 2 - lh2 / 2, width: lw, height: lh2 });
  }
  hline(y);

  // ---- two columns of label : value
  const mid = L + (R - L) / 2;
  const kvBlock = (rows, x, top, labelW, colW) => {
    let yy = top - 12;
    for (const [k, v] of rows) {
      txt(k, x + PAD, yy, 8.5, bold);
      txt(":", x + PAD + labelW, yy, 8.5, reg);
      const lines = wrap(v, 8.5, colW - labelW - 16 - PAD * 2);
      lines.forEach((ln, i) => txt(ln, x + PAD + labelW + 8, yy - i * LH, 8.5, reg));
      yy -= Math.max(1, lines.length) * LH;
    }
    return yy + LH - 3;
  };
  let top = y;
  const a1 = kvBlock([["Order No.", data.challanNo], ["Date", fmtDate(data.date)], ["Transport", data.transport]], L, top, 56, mid - L);
  const a2 = kvBlock([["Vehicle No.", data.vehicleNo], ["Station", data.station], ["E-Way Bill No.", data.ewayBillNo]], mid, top, 70, R - mid);
  y = Math.min(a1, a2) - 4;
  vline(mid, top, y); hline(y);

  // ---- parties
  const partyBlock = (title, p = {}, x, topY, colW) => {
    let yy = topY - 12;
    txt(title, x + PAD, yy, 8.5, bold); yy -= LH;
    txt(p.name, x + PAD, yy, 8.5, bold); yy -= LH;
    for (const ln of wrap(p.address, 8.5, colW - PAD * 2)) { txt(ln, x + PAD, yy, 8.5, reg); yy -= LH; }
    for (const [k, v] of [["Party PAN", p.pan], ["Party E-Mail ID", p.email], ["Party Mobile No", p.mobile], ["Party Pincode", p.pincode], ["GSTIN / UIN", p.gstin]]) {
      txt(k, x + PAD, yy, 8.5, reg); txt(":", x + PAD + 76, yy, 8.5, reg);
      const lines = wrap(v, 8.5, colW - 76 - 16 - PAD * 2);
      lines.forEach((ln, i) => txt(ln, x + PAD + 84, yy - i * LH, 8.5, reg));
      yy -= Math.max(1, lines.length) * LH;
    }
    return yy + LH - 3;
  };
  top = y;
  const p1 = partyBlock("Billed to :", data.orderTo, L, top, mid - L);
  const p2 = partyBlock("Shipped to :", data.shippedTo, mid, top, R - mid);
  y = Math.min(p1, p2) - 4;
  vline(mid, top, y); hline(y);

  // ---- order id line
  txt("Order ID :", L + PAD, y - 12, 8.5, bold);
  txt(data.orderRef, L + PAD + 46, y - 12, 8.5, reg);
  txt("Order Date :", L + 250, y - 12, 8.5, bold);
  txt(fmtDate(data.orderDate), L + 250 + 54, y - 12, 8.5, reg);
  y -= 18; hline(y);

  // ---- blocks that sit at the bottom (measured first so the item table can fill what is left)
  const hsnRowsH = 14 * (t.hsnRows.length + 2);
  const wordsLines = wrap(amountInWords(t.grandTotal), 8.5, R - L - PAD * 2, bold);
  const wordsH = wordsLines.length * LH + 8;
  const declLines = wrap(c.declaration, 8, R - L - PAD * 2);
  const declH = c.declaration ? (declLines.length + 1) * 10 + 8 : 0;
  const bankLines = wrap(c.bankDetails, 8, R - L - PAD * 2);
  const bankH = c.bankDetails ? bankLines.length * 10 + 8 : 0;
  const termLines = String(c.terms || "").split("\n").map((s) => s.trim()).filter(Boolean).flatMap((s) => wrap(s, 8, mid - L - PAD * 2));
  const footH = Math.max(60, (termLines.length + 3) * 10 + 8);
  const bottomH = hsnRowsH + wordsH + declH + bankH + footH + 16;

  // ---- items table
  const cols = [0.05, 0.50, 0.11, 0.09, 0.12, 0.13].map((f) => f * (R - L));
  const xs = [L];
  cols.forEach((w) => xs.push(xs[xs.length - 1] + w));
  const heads = ["S.N.", "Description of Goods", "HSN/SAC Code", "Qty.", "Unit Price", "Amount (Rs.)"];
  const drawHead = () => {
    page.drawRectangle({ x: L, y: y - 22, width: R - L, height: 22, color: grey, borderColor: black, borderWidth: 0.7 });
    heads.forEach((h, i) => {
      const lines = i === 2 ? ["HSN/SAC", "Code"] : [h];
      lines.forEach((ln, k) => txt(ln, xs[i], y - 9 - k * 9, 8, bold, "center", cols[i]));
      if (i) vline(xs[i], y, y - 22);
    });
    y -= 22;
  };
  const frame = (yTop, yBottom) => { vline(L, yTop, yBottom); vline(R, yTop, yBottom); hline(yBottom); };
  const closeCols = (yTop, yBottom) => xs.slice(1, -1).forEach((x) => vline(x, yTop, yBottom));

  drawHead();
  let bodyTop = y;
  for (let i = 0; i < t.lines.length; i++) {
    const l = t.lines[i];
    const descLines = wrap(l.desc, 8.5, cols[1] - PAD * 2);
    const rowH = Math.max(1, descLines.length) * LH + 6;
    if (y - rowH < B + (i === t.lines.length - 1 ? bottomH : 30)) {
      // not enough room: finish this page's table and continue on a new one
      closeCols(bodyTop, y); frame(bodyTop, y);
      page.drawRectangle({ x: L, y: B, width: R - L, height: T - B, borderColor: black, borderWidth: 0.7 });
      page = addPage();
      y = T - 4;
      drawHead();
      bodyTop = y;
    }
    txt(String(i + 1), xs[0], y - 12, 8.5, reg, "center", cols[0]);
    descLines.forEach((ln, k) => txt(ln, xs[1] + PAD, y - 12 - k * LH, 8.5, reg));
    txt(l.hsn, xs[2], y - 12, 8.5, reg, "center", cols[2]);
    txt(`${l.qty}${l.unit ? " " + l.unit : ""}`, xs[3], y - 12, 8.5, reg, "center", cols[3]);
    txt(money(l.rate), xs[4], y - 12, 8.5, reg, "right", cols[4] - PAD);
    txt(money(l.amount), xs[5], y - 12, 8.5, reg, "right", cols[5] - PAD);
    y -= rowH;
  }
  // the empty space of the item table, down to where the bottom blocks start
  const gTop = B + bottomH - 16 + 20; // grand-total row sits on top of the bottom blocks
  const fillBottom = Math.min(y, gTop);
  closeCols(bodyTop, fillBottom);
  y = fillBottom;
  hline(y);
  txt("Grand Total", L, y - 12, 8.5, bold, "right", xs[3] - L - PAD);
  txt(String(t.qty), xs[3], y - 12, 8.5, bold, "center", cols[3]);
  txt(money(t.grandTotal), xs[5], y - 12, 8.5, bold, "right", cols[5] - PAD);
  y -= 18;
  vline(xs[3], y + 18, y); vline(xs[5], y + 18, y);
  frame(bodyTop, y);

  // ---- HSN tax table
  const hx = [L, 0.18, 0.36, 0.56, 0.72, 0.86, 1].map((f, i) => (i === 0 ? L : L + f * (R - L)));
  const hh = ["HSN/SAC", "Tax Rate", "Taxable Amt.", "CGST Amt.", "SGST Amt.", "Total Tax"];
  const hsnRow = (cells, f, grey_ = false) => {
    if (grey_) page.drawRectangle({ x: L, y: y - 14, width: R - L, height: 14, color: grey });
    cells.forEach((v, i) => txt(v, hx[i], y - 10, 8, f, i < 2 ? "center" : "right", hx[i + 1] - hx[i] - (i < 2 ? 0 : PAD)));
    hx.slice(1, -1).forEach((x) => vline(x, y, y - 14));
    y -= 14; hline(y);
  };
  hsnRow(hh, bold, true);
  for (const h of t.hsnRows) hsnRow([String(h.hsn), `${h.taxRate}%`, money(h.taxable), money(h.cgst), money(h.sgst), money(h.tax)], reg);
  hsnRow(["Total", "", money(t.taxable), money(t.cgst), money(t.sgst), money(t.tax)], bold);
  vline(L, y + 14 * (t.hsnRows.length + 2), y); vline(R, y + 14 * (t.hsnRows.length + 2), y);

  // ---- words, declaration, bank details
  wordsLines.forEach((ln, i) => txt(ln, L + PAD, y - 11 - i * LH, 8.5, bold));
  y -= wordsH; hline(y);
  if (c.declaration) {
    txt("Declaration", L, y - 10, 8, bold, "center", R - L);
    declLines.forEach((ln, i) => txt(ln, L + PAD, y - 20 - i * 10, 8, reg, "center", R - L - PAD * 2));
    y -= declH; hline(y);
  }
  if (c.bankDetails) {
    bankLines.forEach((ln, i) => txt(ln, L + PAD, y - 10 - i * 10, 8, reg));
    y -= bankH; hline(y);
  }
  // ---- terms | signature
  txt("Terms & Conditions", L + PAD, y - 10, 8, bold);
  txt("E.& O.E.", L + PAD, y - 20, 8, reg);
  termLines.forEach((ln, i) => txt(ln, L + PAD, y - 30 - i * 10, 8, reg));
  txt(`For ${c.name || ""}`, mid, y - 10, 8.5, bold, "right", R - mid - PAD);
  txt("Authorised Signatory", mid, y - footH + 8, 8, reg, "right", R - mid - PAD);
  vline(mid, y, y - footH);
  y -= footH;
  vline(L, y + footH, y); vline(R, y + footH, y);
  hline(y);

  // outer border of the last page (a page that was filled and left got its full border when the table moved on)
  const onFirst = doc.getPageCount() === 1;
  page.drawRectangle({ x: L, y: Math.max(y, B), width: R - L, height: (onFirst ? T : T) - Math.max(y, B), borderColor: black, borderWidth: 0.7 });
  doc.setTitle(clean(data.challanNo || "Challan"));
  return Buffer.from(await doc.save());
}
