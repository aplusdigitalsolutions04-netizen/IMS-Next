import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { computeQuotation, inr } from "./quotationMath";

// Draws a quotation as a PDF (A4) with the firm's letterhead on every page. No browser / Chromium needed: pure pdf-lib.
// layout "letter":  To / Subject / price table (Item, Qty, Unit rate, GST, Total) / Terms & Conditions / signature.
// layout "invoice": Sales-Quotation style with HSN, CGST / SGST columns, tax summary and amount in words.

const W = 595.28;
const H = 841.89;
const MX = 42;
const INK = rgb(0.06, 0.07, 0.09);
const GREY = rgb(0.4, 0.43, 0.48);

// Standard PDF fonts cannot print everything (for example the rupee sign): map or drop what they cannot.
const MAP = { "₹": "Rs.", "≥": ">=", "≤": "<=", "→": "->", "✓": "", " ": " ", "−": "-", "‑": "-", "​": "" };
export function safeText(s) {
  return String(s ?? "").replace(/[\u0000-\u0008\u000B-\u001F]/g, "").replace(/./gu, (ch) => {
    if (MAP[ch] !== undefined) return MAP[ch];
    const c = ch.codePointAt(0);
    if ((c >= 0x20 && c <= 0x7e) || (c >= 0xa1 && c <= 0xff) || [0x2013, 0x2014, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2026, 0x20ac, 0x2122, 0x0a, 0x09].includes(c)) return ch;
    return "?";
  });
}

async function embed(pdf, asset) {
  if (!asset?.data) return null;
  try {
    const img = asset.mime === "image/png" ? await pdf.embedPng(asset.data) : await pdf.embedJpg(asset.data);
    return img;
  } catch {
    return null; // a damaged image must not stop the quotation
  }
}

// The whole letterhead as one background: a PDF page (kept as it is, fonts and all) or a full-page picture, stretched to A4.
// A PDF the library cannot read must not stop the quotation: it is then simply left out (the header / footer pictures are used).
async function embedLetterhead(pdf, asset) {
  if (!asset?.data) return null;
  try {
    if (asset.mime === "application/pdf") {
      const [pg] = await pdf.embedPdf(asset.data, [0]);
      return pg ? { draw: (page) => page.drawPage(pg, { x: 0, y: 0, width: W, height: H }) } : null;
    }
    const img = asset.mime === "image/png" ? await pdf.embedPng(asset.data) : await pdf.embedJpg(asset.data);
    return { draw: (page) => page.drawImage(img, { x: 0, y: 0, width: W, height: H }) };
  } catch {
    return null;
  }
}

const hexRgb = (hex) => { const m = /^#([0-9a-f]{6})$/i.exec(hex || ""); const n = m ? parseInt(m[1], 16) : 0x2563a8; return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => v / 255); };

export async function buildQuotationPdf(q, firm, assets = {}) {
  // the colour chosen for this quotation: table headers get a light tint of it, headings and table borders a darker shade
  const [cr, cg, cb] = hexRgb(q.accent);
  const BLUE_BG = rgb(1 - (1 - cr) * 0.16, 1 - (1 - cg) * 0.16, 1 - (1 - cb) * 0.16);
  const ACCENT = rgb(cr * 0.8, cg * 0.8, cb * 0.8);
  const LINE = rgb(cr * 0.55, cg * 0.55, cb * 0.55);
  const pdf = await PDFDocument.create();
  pdf.setTitle(`Quotation ${q.quotationNo}`);
  pdf.setCreator("IMS");
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const italic = await pdf.embedFont(StandardFonts.HelveticaOblique);
  const letterhead = await embedLetterhead(pdf, assets.letterhead);
  // with a full letterhead the separate header / footer pictures are not used
  const headerImg = letterhead ? null : await embed(pdf, assets.header);
  const footerImg = letterhead ? null : await embed(pdf, assets.footer);
  const signImg = await embed(pdf, assets.signature);
  const stampImg = await embed(pdf, assets.stamp);

  const headerH = headerImg ? Math.min((headerImg.height / headerImg.width) * W, 190) : 0;
  const footerH = footerImg ? Math.min((footerImg.height / footerImg.width) * W, 110) : 0;
  // empty space the full letterhead keeps at the top / bottom of each page (measured when it was uploaded, or typed by the Admin)
  const lhTop = Number.isFinite(Number(assets.margins?.top)) && assets.margins?.top != null ? Number(assets.margins.top) : 130;
  const lhBottom = Number.isFinite(Number(assets.margins?.bottom)) && assets.margins?.bottom != null ? Number(assets.margins.bottom) : 90;
  const top = letterhead ? H - lhTop : H - headerH - 22;
  const bottom = letterhead ? lhBottom : footerH + 34;
  const pageNoY = letterhead ? Math.max(lhBottom - 9, 6) : footerH + 14; // just above the letterhead footer line

  let page;
  let y;
  const newPage = () => {
    page = pdf.addPage([W, H]);
    if (letterhead) letterhead.draw(page);
    if (headerImg) page.drawImage(headerImg, { x: 0, y: H - headerH, width: W, height: headerH });
    if (footerImg) page.drawImage(footerImg, { x: 0, y: 0, width: W, height: footerH });
    y = top;
  };
  newPage();

  const ensure = (h) => { if (y - h < bottom) newPage(); };

  // ---- text helpers
  const widthOf = (s, font, size) => font.widthOfTextAtSize(safeText(s), size);
  /** words -> lines that fit maxW. runs: [{ t, bold }] or a plain string ("**x**" marks bold). */
  const toRuns = (v) => {
    if (Array.isArray(v)) return v;
    return String(v ?? "").split(/(\*\*[^*]+\*\*)/).filter(Boolean).map((p) => (p.startsWith("**") ? { t: p.slice(2, -2), b: true } : { t: p }));
  };
  const wrap = (v, maxW, size, baseBold = false) => {
    const lines = [];
    for (const para of Array.isArray(v) ? [v] : String(v ?? "").split("\n")) {
      const words = [];
      for (const r of toRuns(para)) for (const w of safeText(r.t).split(/(\s+)/)) if (w !== "") words.push({ t: w, b: baseBold || r.b });
      let line = [];
      let lw = 0;
      for (const w of words) {
        const ww = widthOf(w.t, w.b ? bold : regular, size);
        if (lw + ww > maxW && line.length && w.t.trim() !== "") { lines.push(line); line = []; lw = 0; }
        if (!line.length && w.t.trim() === "") continue;
        line.push(w); lw += ww;
      }
      lines.push(line);
    }
    return lines;
  };
  const drawLine = (line, x, yy, size, color = INK, align = "left", boxW = 0) => {
    const total = line.reduce((a, w) => a + widthOf(w.t, w.b ? bold : regular, size), 0);
    let cx = align === "right" ? x + boxW - total : align === "center" ? x + (boxW - total) / 2 : x;
    for (const w of line) {
      const f = w.b ? bold : regular;
      const s = safeText(w.t);
      if (s) page.drawText(s, { x: cx, y: yy, size, font: f, color });
      cx += widthOf(w.t, f, size);
    }
  };
  /** A paragraph; breaks pages as needed. Returns nothing; moves y. */
  const para = (v, { size = 10, x = MX, maxW = W - 2 * MX, lead = 1.32, gap = 4, bold: b = false, align = "left", color = INK } = {}) => {
    const lines = wrap(v, maxW, size, b);
    for (const l of lines) {
      ensure(size * lead);
      y -= size * lead;
      drawLine(l, x, y, size, color, align, maxW);
    }
    y -= gap;
  };
  const heading = (t, size = 11.5) => { ensure(size + 16); y -= 4; para(t, { size, bold: true, gap: 3, color: ACCENT }); };

  // ---- table helper: cols [{ w, align }], rows [[cell]] where cell = { lines: [{ v, size, bold, align, color }] } | string
  const cellLines = (cell, w, defaultSize, defaultBold) => {
    const items = typeof cell === "string" || typeof cell === "number" ? [{ v: String(cell) }] : cell.lines || [];
    const out = [];
    for (const it of items) {
      const size = it.size || defaultSize;
      const bld = it.bold ?? defaultBold;
      for (const l of wrap(it.v, w - 10, size, bld)) out.push({ line: l, size, align: it.align, color: it.color });
      if (it.gapAfter) out.push({ line: [], size: it.gapAfter, blank: true });
    }
    return out;
  };
  const drawRow = (cols, cells, { header = false, fill, boldAll = false, minH = 0 } = {}) => {
    const size = 9.2;
    const prepared = cells.map((c, i) => cellLines(c, cols[i].w, size, header || boldAll));
    const rowH = Math.max(minH, 8 + Math.max(...prepared.map((ls) => ls.reduce((a, l) => a + (l.blank ? l.size : l.size * 1.3), 0))));
    ensure(Math.min(rowH, top - bottom));
    const yTop = y;
    const yBot = y - rowH;
    let x = MX;
    for (let i = 0; i < cols.length; i++) {
      page.drawRectangle({ x, y: yBot, width: cols[i].w, height: rowH, borderColor: LINE, borderWidth: 0.8, color: fill, });
      // number columns (S.N., qty, rate, GST, total) sit in the middle of a tall row; text columns (description) start at the top
      const ownH = prepared[i].reduce((a, l) => a + (l.blank ? l.size : l.size * 1.3), 0);
      let cy = yTop - 5 - (cols[i].align ? Math.max(0, (rowH - 8 - ownH) / 2) : 0);
      for (const l of prepared[i]) {
        if (l.blank) { cy -= l.size; continue; }
        cy -= l.size * 1.3;
        drawLine(l.line, x + 5, cy + l.size * 0.28, l.size, l.color || INK, l.align || cols[i].align || "left", cols[i].w - 10);
      }
      x += cols[i].w;
    }
    y = yBot;
  };

  const calc = computeQuotation(q.items, q.gstMode);
  const money = (n) => inr(n);
  const dateText = (d) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d || ""); return m ? `${m[3]}-${m[2]}-${m[1]}` : d || ""; };

  // a format made on the Formats tab ("custom") is a set of choices; the four built-in layouts keep their own fixed look
  const cfg = q.layout === "custom" && q.format ? q.format : null;
  const boxes = q.layout === "invoice" || cfg?.toStyle === "boxes";
  const showSubject = cfg ? cfg.showSubject : true;
  const showReference = cfg ? cfg.showReference : true;
  const showIntro = cfg ? cfg.showIntro : true;

  // ---- title block
  if (boxes) {
    para("Sales Quotation", { size: 15, bold: true, align: "center", maxW: W - 2 * MX, gap: 2 });
    para(`**Quotation No.:** ${q.quotationNo}          **Date:** ${dateText(q.quotationDate)}`, { size: 10, gap: 8 });
    // two boxes: Quotation to / Shipped to
    const bw = (W - 2 * MX) / 2;
    const toLines = wrap(`**Quotation to:**\n${q.buyerName}\n${q.buyerAddress}${q.buyerGstin ? `\nGSTIN: ${q.buyerGstin}` : ""}`, bw - 12, 9.5);
    const shipLines = wrap(`**Shipped to:**\n${q.shipTo || q.buyerName}\n${q.shipTo ? "" : q.buyerAddress}`, bw - 12, 9.5);
    const bh = 10 + Math.max(toLines.length, shipLines.length) * 9.5 * 1.3;
    ensure(bh);
    page.drawRectangle({ x: MX, y: y - bh, width: bw, height: bh, borderColor: LINE, borderWidth: 0.8 });
    page.drawRectangle({ x: MX + bw, y: y - bh, width: bw, height: bh, borderColor: LINE, borderWidth: 0.8 });
    let yy = y - 6;
    for (const l of toLines) { yy -= 9.5 * 1.3; drawLine(l, MX + 6, yy + 2.5, 9.5); }
    yy = y - 6;
    for (const l of shipLines) { yy -= 9.5 * 1.3; drawLine(l, MX + bw + 6, yy + 2.5, 9.5); }
    y -= bh + 10;
    if (q.subject && showSubject) para(`**Subject:** ${q.subject}`, { size: 10, gap: 2 });
    if (q.reference && showReference) para(`**Reference:** ${q.reference}`, { size: 10, gap: 6 });
  } else {
    para(`**Date:** ${dateText(q.quotationDate)}`, { size: 10.5, gap: 0 });
    para(`**Quotation No.:** ${q.quotationNo}`, { size: 10.5, gap: 10 });
    para("**To,**", { size: 10.5, gap: 0 });
    para(`**${q.buyerName}**`, { size: 10.5, gap: 0 });
    if (q.buyerAddress) para(q.buyerAddress.split("\n").map((l) => `**${l}**`).join("\n"), { size: 10.5, gap: 8 });
    if (q.subject && showSubject) para(`**Subject: ${q.subject}**`, { size: 10.5, gap: 2 });
    if (q.reference && showReference) para(`**Reference:** ${q.reference}`, { size: 10, gap: 6 });
    para("Dear Sir/Madam,", { size: 10.5, gap: 4 });
    if (q.intro && showIntro) para(q.intro, { size: 10.5, gap: 8 });
  }

  // ---- price table
  const style = cfg ? { table: "customtable", spec: "spec", text: "plain", invoice: "invoice" }[cfg.itemsStyle] : q.layout;
  if (q.layout === "invoice") heading("Goods");
  else if (q.layout === "letter") heading(q.showPrice ? "A. Price Quotation" : "A. Items");
  else if ((style === "customtable" || style === "invoice") && cfg.itemsHeading) heading(cfg.itemsHeading);
  if (style === "customtable") {
    // one table, the columns the format asks for (price columns are left out when this quotation shows no prices)
    const W_OF = { sn: 28, hsn: 56, qty: 54, rate: 78, gst: 66, total: 82, spec: 190 };
    const keys = cfg.columns.filter((k) => q.showPrice || !["rate", "gst", "total"].includes(k));
    const cols = keys.map((k) => ({ key: k, w: W_OF[k] || 0, align: k === "sn" || k === "qty" ? "center" : ["rate", "gst", "total"].includes(k) ? "right" : "left" }));
    const fixed = cols.reduce((a, c) => a + c.w, 0);
    const nameCol = cols.find((c) => c.key === "name");
    nameCol.w = Math.max(120, W - 2 * MX - fixed);
    const total = cols.reduce((a, c) => a + c.w, 0);
    if (total > W - 2 * MX) cols.filter((c) => c.key === "spec").forEach((c) => { c.w -= total - (W - 2 * MX); });
    const labels = { sn: "S.N.", name: "Item Description", spec: "Specification", hsn: "HSN/SAC", qty: "Qty.", rate: "Unit Rate (without taxes)", gst: "GST (in %)", total: "Total (with taxes)" };
    drawRow(cols, cols.map((c) => labels[c.key]), { header: true, fill: BLUE_BG });
    q.items.forEach((it, i) => {
      const l = calc.lines[i];
      const cell = {
        sn: String(i + 1),
        name: { lines: [{ v: it.name, bold: true, size: 10 }, ...(keys.includes("spec") || !it.spec.length ? [] : [{ v: "Technical Specification:", bold: true, size: 9, gapAfter: 1 }]), ...(keys.includes("spec") ? [] : it.spec.map((s) => ({ v: s, size: 8.8 })))] },
        spec: { lines: it.spec.length ? it.spec.map((s) => ({ v: s, size: 8.8 })) : [{ v: "-", size: 8.8 }] },
        hsn: it.hsn || "", qty: `${l.qty} ${it.unit}`, rate: money(l.unitRateEx), gst: { lines: [{ v: `${l.gstPct}%`, align: "right" }, { v: `(${money(l.gstPerUnit)} per unit)`, size: 7.6, color: GREY, align: "right" }] }, total: { lines: [{ v: money(l.total), bold: true, align: "right", size: 10 }] },
      };
      drawRow(cols, cols.map((c) => cell[c.key]));
    });
    if (q.showPrice && cfg.showGrandTotal) {
      const last = cols[cols.length - 1];
      const lastW = keys.includes("total") ? last.w : 110;
      drawRow([{ w: W - 2 * MX - lastW, align: "center" }, { w: lastW, align: "right" }], ["Grand Total", money(calc.totals.grand)], { boldAll: true, minH: 20 });
    }
    y -= 4;
    if (q.showPrice && cfg.showWords) para(`**${calc.words}**`, { size: 9.5, gap: 8 });
  } else if (style === "invoice") {
    const cols = [{ w: 24, align: "center" }, { w: 170 }, { w: 48, align: "center" }, { w: 36, align: "right" }, { w: 55, align: "right" }, { w: 36, align: "center" }, { w: 53, align: "right" }, { w: 36, align: "center" }, { w: 53, align: "right" }];
    const sum = cols.reduce((a, c) => a + c.w, 0);
    cols[1].w += W - 2 * MX - sum;
    drawRow(cols, ["S.N.", "Description of Goods", "HSN/SAC", "Qty.", "Rate", "CGST %", "CGST Amt.", "SGST %", "SGST Amt."], { header: true, fill: BLUE_BG });
    q.items.forEach((it, i) => {
      const l = calc.lines[i];
      const desc = { lines: [{ v: it.name, bold: true }, ...it.spec.map((s) => ({ v: s, size: 8.4, color: GREY }))] };
      drawRow(cols, [String(i + 1), desc, it.hsn || "", `${l.qty} ${it.unit}`, money(l.unitRateEx), `${(l.gstPct / 2).toFixed(2)}%`, money(l.cgst), `${(l.gstPct / 2).toFixed(2)}%`, money(l.sgst)]);
      // line total under the row
    });
    drawRow([{ w: W - 2 * MX - 90, align: "right" }, { w: 90, align: "right" }], ["Taxable value", money(calc.totals.taxable)], { boldAll: true });
    drawRow([{ w: W - 2 * MX - 90, align: "right" }, { w: 90, align: "right" }], ["CGST + SGST", money(calc.totals.gst)], { boldAll: true });
    drawRow([{ w: W - 2 * MX - 90, align: "right" }, { w: 90, align: "right" }], ["Grand Total (Rs.)", money(calc.totals.grand)], { boldAll: true, fill: BLUE_BG });
    y -= 8;
    para("**Tax summary**", { size: 9.5, gap: 2 });
    const tcols = [{ w: 70 }, { w: 110, align: "right" }, { w: 100, align: "right" }, { w: 100, align: "right" }, { w: 100, align: "right" }];
    drawRow(tcols, ["Tax rate", "Taxable amt.", "CGST amt.", "SGST amt.", "Total tax"], { header: true, fill: BLUE_BG });
    for (const t of calc.taxSummary) drawRow(tcols, [`${t.gstPct}%`, money(t.taxable), money(t.cgst), money(t.sgst), money(t.gst)]);
    y -= 8;
    para(`**${calc.words}**`, { size: 10.5, gap: 8 });
  } else if (style === "spec") {
    // Particulars / Specification table, then (optionally) a compact price box
    if (!cfg || cfg.itemsHeading) heading(cfg ? cfg.itemsHeading : "Particulars & Specification");
    const cols = [{ w: 170 }, { w: W - 2 * MX - 170 }];
    drawRow(cols, ["Particulars", "Specification"], { header: true, fill: BLUE_BG });
    q.items.forEach((it, i) => {
      const l = calc.lines[i];
      drawRow(cols, [
        { lines: [{ v: it.name, bold: true, size: 10 }, { v: `Qty: ${l.qty} ${it.unit}`, size: 8.8, color: GREY }, ...(it.hsn ? [{ v: `HSN/SAC: ${it.hsn}`, size: 8.2, color: GREY }] : [])] },
        { lines: it.spec.length ? it.spec.map((s) => ({ v: `- ${s}`, size: 9 })) : [{ v: "-", size: 9 }] },
      ]);
    });
    y -= 8;
    if (q.showPrice && (!cfg || cfg.priceBox)) {
      heading("Price Details", 10.5);
      const pc = [{ w: 215 }, { w: 44, align: "center" }, { w: 82, align: "right" }, { w: 70, align: "right" }, { w: W - 2 * MX - (215 + 44 + 82 + 70), align: "right" }];
      drawRow(pc, ["Item", "Qty.", "Unit Rate (without taxes)", "GST (in %)", "Total (with taxes)"], { header: true, fill: BLUE_BG });
      q.items.forEach((it, i) => {
        const l = calc.lines[i];
        drawRow(pc, [it.name, `${l.qty} ${it.unit}`, money(l.unitRateEx), `${l.gstPct}%`, money(l.total)]);
      });
      drawRow([{ w: W - 2 * MX - pc[4].w, align: "center" }, { w: pc[4].w, align: "right" }], ["Grand Total", money(calc.totals.grand)], { boldAll: true, minH: 20 });
      y -= 4;
      para(`**${calc.words}**`, { size: 9.5, gap: 8 });
    }
  } else if (style === "plain") {
    // no table at all: items written out as text
    if (!cfg || cfg.itemsHeading) heading(cfg ? cfg.itemsHeading : "Details");
    q.items.forEach((it, i) => {
      const l = calc.lines[i];
      para(`**${i + 1}. ${it.name}**  (Qty: ${l.qty} ${it.unit})`, { size: 10.5, gap: 1 });
      for (const s of it.spec) para(`-  ${s}`, { size: 9.8, x: MX + 14, maxW: W - 2 * MX - 14, gap: 0 });
      if (q.showPrice) para(`Rate: ${money(l.unitRateEx)} + GST ${l.gstPct}%   |   Amount (with taxes): **${money(l.total)}**`, { size: 9.8, x: MX + 14, maxW: W - 2 * MX - 14, gap: 0 });
      y -= 6;
    });
    if (q.showPrice && (!cfg || cfg.showGrandTotal)) para(`**Grand Total: ${money(calc.totals.grand)}**`, { size: 11, gap: 2 });
    if (q.showPrice && (!cfg || cfg.showWords)) para(`**${calc.words}**`, { size: 9.5, gap: 8 });
  } else if (!q.showPrice) {
    // letter style without prices
    const cols = [{ w: 28, align: "center" }, { w: W - 2 * MX - 28 - 70 }, { w: 70, align: "center" }];
    drawRow(cols, ["S.N.", "Item Description", "Qty."], { header: true, fill: BLUE_BG });
    q.items.forEach((it, i) => {
      const l = calc.lines[i];
      const desc = { lines: [{ v: it.name, bold: true, size: 10 }, ...(it.spec.length ? [{ v: "Technical Specification:", bold: true, size: 9, gapAfter: 1 }] : []), ...it.spec.map((s) => ({ v: s, size: 8.8 }))] };
      drawRow(cols, [String(i + 1), desc, { lines: [{ v: `${l.qty} ${it.unit}`, bold: true, align: "center" }] }]);
    });
    y -= 8;
  } else {
    const cols = [{ w: 215 }, { w: 44, align: "center" }, { w: 82, align: "right" }, { w: 70, align: "right" }, { w: 0, align: "right" }];
    cols[4].w = W - 2 * MX - (215 + 44 + 82 + 70);
    drawRow(cols, ["Item Description", "Qty.", q.gstMode === "inclusive" ? "Unit Rate (without taxes)" : "Unit Rate (without taxes)", "GST (in %)", "Total Amount (with taxes)"], { header: true, fill: BLUE_BG });
    q.items.forEach((it, i) => {
      const l = calc.lines[i];
      const desc = { lines: [{ v: it.name, bold: true, size: 10 }, ...(it.spec.length ? [{ v: "Technical Specification:", bold: true, size: 9, gapAfter: 1 }] : []), ...it.spec.map((s) => ({ v: s, size: 8.8 }))] };
      drawRow(cols, [desc, { lines: [{ v: `${l.qty} ${it.unit}`, bold: true, align: "center" }] }, money(l.unitRateEx),
        { lines: [{ v: `${l.gstPct}%`, align: "right" }, { v: `(${money(l.gstPerUnit)} per unit)`, size: 7.6, color: GREY, align: "right" }] }, { lines: [{ v: money(l.total), bold: true, align: "right", size: 10 }] }]);
    });
    drawRow([{ w: W - 2 * MX - cols[4].w, align: "center" }, { w: cols[4].w, align: "right" }], ["Grand Total", money(calc.totals.grand)], { boldAll: true, minH: 20 });
    y -= 4;
    para(`**${calc.words}**`, { size: 9.5, gap: 8 });
  }

  // ---- extra free sections, then terms (a format can reorder or leave either out)
  const drawExtras = () => {
    for (const e of q.extras || []) {
      if (e.title) heading(e.title, 11);
      if (e.text) para(e.text, { size: 9.8, gap: 6 });
    }
  };
  const drawTerms = () => {
  if (q.terms.length) {
    const termsHeading = cfg ? cfg.termsHeading : q.layout === "letter" ? "B. Terms & Conditions" : "Terms & Conditions";
    if (termsHeading) heading(termsHeading);
    q.terms.forEach((t, i) => {
      const txt = t.title ? `**${t.title}:** ${t.text}` : t.text;
      const size = 9.8;
      const lines = wrap(txt, W - 2 * MX - 18, size);
      lines.forEach((l, li) => {
        ensure(size * 1.32);
        y -= size * 1.32;
        if (li === 0) page.drawText(`${i + 1}.`, { x: MX + 2, y, size, font: regular, color: INK });
        drawLine(l, MX + 18, y, size);
      });
      y -= 2.5;
    });
  }
  };
  for (const s of cfg ? cfg.sections : ["extras", "terms"]) (s === "extras" ? drawExtras : drawTerms)();
  y -= 4;
  if (q.closing) para(q.closing, { size: 10.2, gap: 10 });

  // ---- signature block
  ensure(150);
  y -= 6;
  para(`**For ${firm.name}**`, { size: 10.5, gap: 4 });
  const sigTop = y;
  let sx = MX;
  const place = (img, maxH, maxW) => {
    if (!img) return;
    const s = Math.min(maxH / img.height, maxW / img.width, 1.5);
    const w = img.width * s; const h = img.height * s;
    page.drawImage(img, { x: sx, y: sigTop - h, width: w, height: h });
    sx += w + 14;
  };
  place(signImg, 48, 150);
  place(stampImg, 70, 100);
  y = sigTop - Math.max(signImg ? 50 : 0, stampImg ? 72 : 0, 22) - 4;
  if (q.signatoryName) para(`**${q.signatoryName}**`, { size: 10.2, gap: 0 });
  para(q.signatoryTitle || "Authorized Signatory", { size: 10, gap: 0 });

  // ---- page numbers (after we know how many pages there are)
  const pages = pdf.getPages();
  pages.forEach((p, i) => {
    const label = `Page ${i + 1} of ${pages.length}`;
    p.drawText(label, { x: W - MX - regular.widthOfTextAtSize(label, 8), y: pageNoY, size: 8, font: italic, color: GREY });
  });
  return Buffer.from(await pdf.save());
}
