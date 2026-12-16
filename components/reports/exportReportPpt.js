"use client";
import { buildInsights } from "./ReportAnalysis";

const SLATE = "1E293B";
const GREY = "64748B";
const LINE = "E2E8F0";
const RED = "DC2626";
const GREEN = "16A34A";

const money = (n) => `₹${Math.round(Number(n) || 0).toLocaleString("en-IN")}`;
const short = (t, n = 22) => (String(t || "").length > n ? `${String(t).slice(0, n - 1)}…` : String(t || ""));
const pct = (cur, old) => (old ? `${cur >= old ? "▲" : "▼"} ${Math.abs(((cur - old) / Math.abs(old)) * 100).toFixed(1)}%` : "-");

// ---------------------------------------------------------------------------------------------------------------------
// Brand: the company logo (as PNG) and the colours found in it. No logo -> neutral charcoal + amber (never a default blue).
// ---------------------------------------------------------------------------------------------------------------------
const toRgb = (hex) => [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)];
const toHex = (r, g, b) => [r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("").toUpperCase();
const mix = (hex, to, t) => { const a = toRgb(hex); const b = toRgb(to); return toHex(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t); };
const darken = (hex, t) => mix(hex, "000000", t);
const lighten = (hex, t) => mix(hex, "FFFFFF", t);
const luminance = (hex) => { const [r, g, b] = toRgb(hex); return (0.299 * r + 0.587 * g + 0.114 * b) / 255; };

function hueOf(r, g, b) {
  const max = Math.max(r, g, b); const min = Math.min(r, g, b); const d = max - min;
  if (d === 0) return { h: 0, s: 0, v: max / 255 };
  let h;
  if (max === r) h = ((g - b) / d) % 6; else if (max === g) h = (b - r) / d + 2; else h = (r - g) / d + 4;
  return { h: (h * 60 + 360) % 360, s: d / max, v: max / 255 };
}

// Most common saturated colour in the logo = primary; the most common clearly different hue = accent;
// dark lettering (black / charcoal) = ink, used for text and dark backgrounds.
function pickColors(data) {
  const bins = Array.from({ length: 24 }, () => ({ n: 0, r: 0, g: 0, b: 0, h: 0 }));
  let opaque = 0; let dn = 0; let dr = 0; let dg = 0; let db = 0;
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i]; const g = data[i + 1]; const b = data[i + 2]; const a = data[i + 3];
    if (a < 200) continue;
    if (r > 235 && g > 235 && b > 235) continue; // white background
    opaque += 1;
    const { h, s, v } = hueOf(r, g, b);
    if (v < 0.28) { dn += 1; dr += r; dg += g; db += b; continue; }
    if (s < 0.3) continue;
    const bin = bins[Math.floor(h / 15) % 24];
    bin.n += 1; bin.r += r; bin.g += g; bin.b += b; bin.h = Math.floor(h / 15) * 15 + 7;
  }
  const ranked = bins.filter((b) => b.n > 0).sort((a, b) => b.n - a.n);
  const ink = opaque && dn / opaque > 0.05 ? toHex(dr / dn, dg / dn, db / dn) : null;
  if (!ranked.length) return ink ? { primary: null, accent: null, ink } : null;
  const avg = (b) => toHex(b.r / b.n, b.g / b.n, b.b / b.n);
  const hueDist = (x, y) => { const d = Math.abs(x - y) % 360; return Math.min(d, 360 - d); };
  const first = ranked[0];
  const second = ranked.find((b) => hueDist(b.h, first.h) >= 40 && b.n >= first.n * 0.12);
  return { primary: avg(first), accent: second ? avg(second) : null, ink };
}

const brandCache = new Map();
async function loadBrand(company) {
  const key = company?.logoFilename || "none";
  if (brandCache.has(key)) return brandCache.get(key);
  let logo = null; let colors = null;
  if (company?.logoFilename && typeof document !== "undefined") {
    try {
      const res = await fetch(`/uploads/${company.logoFilename}`);
      if (res.ok) {
        const url = URL.createObjectURL(await res.blob());
        const img = await new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = bad; i.src = url; });
        const w0 = img.naturalWidth || 400; const h0 = img.naturalHeight || 200;
        const scale = Math.min(1, 700 / Math.max(w0, h0));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(w0 * scale)); canvas.height = Math.max(1, Math.round(h0 * scale));
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        logo = { data: canvas.toDataURL("image/png"), w: canvas.width, h: canvas.height };
        colors = pickColors(ctx.getImageData(0, 0, canvas.width, canvas.height).data);
        URL.revokeObjectURL(url);
      }
    } catch (err) { console.warn("PPT: could not load the company logo", company?.logoFilename, err); }
  }
  let primary = colors?.primary || "0FA58B"; // no usable logo colour: a fresh teal-green, never dark navy / charcoal
  while (luminance(primary) > 0.72) primary = darken(primary, 0.12); // must stay readable on white
  while (luminance(primary) < 0.42) primary = lighten(primary, 0.12); // and never gloomy
  // soft black from the logo's lettering (or a very dark shade of the main colour) for text and dark backgrounds
  let ink = darken(primary, 0.32); // text colour: a medium-deep shade of the brand colour, not black / navy
  while (luminance(ink) < 0.26) ink = lighten(ink, 0.08);
  const theme = { logo, primary, ink, logoSecond: colors?.accent || null, hasColors: !!colors?.primary };
  brandCache.set(key, theme);
  return theme;
}

const fit = (logo, maxW, maxH) => {
  const r = Math.min(maxW / logo.w, maxH / logo.h);
  return { w: logo.w * r, h: logo.h * r };
};

const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

function rotateHue(hex, deg) {
  const [r, g, b] = toRgb(hex);
  const { h, s, v } = hueOf(r, g, b);
  const nh = (h + deg + 360) % 360;
  const c = v * s; const x = c * (1 - Math.abs(((nh / 60) % 2) - 1)); const m = v - c;
  const [r1, g1, b1] = nh < 60 ? [c, x, 0] : nh < 120 ? [x, c, 0] : nh < 180 ? [0, c, x] : nh < 240 ? [0, x, c] : nh < 300 ? [x, 0, c] : [c, 0, x];
  return toHex((r1 + m) * 255, (g1 + m) * 255, (b1 + m) * 255);
}

// Every export picks a fresh look: layout, how the second colour is chosen, animation and transitions.
// The main colour always stays the logo's colour, so it is still recognisably the company's deck.
const ENTRANCES = [
  { name: "fade", preset: 'presetID="10" presetClass="entr" presetSubtype="0"', kind: "fade" },
  { name: "wipe-left", preset: 'presetID="22" presetClass="entr" presetSubtype="8"', kind: "wipe", filter: "wipe(left)" },
  { name: "wipe-up", preset: 'presetID="22" presetClass="entr" presetSubtype="1"', kind: "wipe", filter: "wipe(up)" },
  { name: "wipe-right", preset: 'presetID="22" presetClass="entr" presetSubtype="2"', kind: "wipe", filter: "wipe(right)" },
  { name: "fly-bottom", preset: 'presetID="2" presetClass="entr" presetSubtype="4"', kind: "fly", from: "bottom" },
  { name: "fly-left", preset: 'presetID="2" presetClass="entr" presetSubtype="8"', kind: "fly", from: "left" },
];
const CONTENT_TRANSITIONS = ['<p:fade/>', '<p:push dir="l"/>', '<p:push dir="u"/>', '<p:wipe dir="r"/>', '<p:cover dir="l"/>', '<p:split orient="horz" dir="out"/>', '<p:zoom dir="in"/>'];
const HERO_TRANSITIONS = ['<p:fade/>', '<p:push dir="u"/>', '<p:wipe dir="d"/>', '<p:zoom dir="in"/>', '<p:cover dir="d"/>', '<p:split orient="vert" dir="out"/>'];

function makeVariant() {
  // remember the last export (per browser) so two downloads in a row never use the same animation / transition
  let last = {};
  try { last = JSON.parse(window.localStorage.getItem("ims_ppt_last") || "{}"); } catch { last = {}; }
  const fresh = (list, key, name) => { const o = list.filter((x) => name(x) !== last[key]); return pick(o.length ? o : list); };
  const entrance = fresh(ENTRANCES, "entrance", (e) => e.name);
  const contentTransition = fresh(CONTENT_TRANSITIONS, "content", (t) => t);
  const heroTransition = fresh(HERO_TRANSITIONS, "hero", (t) => t);
  try { window.localStorage.setItem("ims_ppt_last", JSON.stringify({ entrance: entrance.name, content: contentTransition, hero: heroTransition })); } catch { /* ignore */ }
  return {
    hero: pick(["bold", "light", "soft"]),
    header: pick(["top", "side"]),
    second: pick(["analogous", "analogousBack", "complement", "warm", "tint", "logo"]),
    entrance,
    // text arrives in a different motion from the charts / tables so the slide feels layered
    entranceAlt: pick(ENTRANCES.filter((e) => e.name !== entrance.name)),
    stagger: pick([110, 160, 220]),
    contentTransition,
    heroTransition,
  };
}

function applyVariant(base, v) {
  const { primary, ink } = base;
  let second;
  if (v.second === "analogous") second = rotateHue(primary, 38);
  else if (v.second === "analogousBack") second = rotateHue(primary, -38);
  else if (v.second === "complement") second = rotateHue(primary, 180);
  else if (v.second === "warm") second = "F59E0B";
  else if (v.second === "logo" && base.logoSecond) second = base.logoSecond;
  else second = lighten(primary, 0.35);
  // never drift into blue / navy: such a second colour is swapped for a light tint of the main colour
  { const [r, g, b] = toRgb(second); const hh = hueOf(r, g, b); if (hh.s > 0.25 && hh.h >= 190 && hh.h <= 265) second = lighten(primary, 0.35); }
  // keep it light and friendly: not too dark, not washed out
  while (luminance(second) < 0.48) second = lighten(second, 0.15);
  while (luminance(second) > 0.8) second = darken(second, 0.1);
  const palettes = [
    [primary, second, lighten(primary, 0.45), lighten(second, 0.4), darken(primary, 0.2), "9CA3AF", darken(second, 0.2), "CBD5E1"],
    [second, primary, lighten(second, 0.45), lighten(primary, 0.4), darken(second, 0.2), "9CA3AF", darken(primary, 0.2), "CBD5E1"],
  ];
  return {
    ...base, accent: primary, second, dark: ink,
    tint: lighten(primary, 0.92),
    palette: pick(palettes),
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Charts: values are scaled to ₹ Lakh / Crore so every bar can carry a readable label, and the unit is printed on the chart.
// ---------------------------------------------------------------------------------------------------------------------
function enhanceChart(pptx, type, data, opts, B) {
  const isDoughnut = type === pptx.charts.DOUGHNUT;
  const all = data.flatMap((d) => d.values.map((v) => Math.abs(Number(v) || 0)));
  const max = Math.max(0, ...all);
  const unit = max >= 1e7 ? { div: 1e7, label: "₹ in Crore", fmt: "#,##0.00" } : max >= 1e5 ? { div: 1e5, label: "₹ in Lakh", fmt: "#,##0.0" } : { div: 1, label: "₹", fmt: "#,##0" };
  const scaled = data.map((d) => ({ ...d, values: d.values.map((v) => Math.round(((Number(v) || 0) / unit.div) * 100) / 100) }));
  const o = { ...opts };
  if (isDoughnut) {
    return { data: scaled, opts: { ...o, showPercent: true, showValue: false, dataLabelFontSize: 10, dataLabelColor: "FFFFFF", dataLabelFormatCode: "0%", showTitle: true, title: "Share of revenue", titleFontSize: 10, titleColor: GREY } };
  }
  return {
    data: scaled,
    opts: {
      ...o,
      showValue: true, dataLabelFormatCode: unit.fmt, dataLabelFontSize: 8, dataLabelColor: SLATE, dataLabelPosition: "outEnd",
      valAxisHidden: true, valGridLine: { style: "none" },
      showTitle: true, title: unit.label, titleFontSize: 9, titleColor: GREY, titleFontFace: "Calibri",
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Animation: pptxgenjs cannot animate, so the finished file (a zip) is opened and every slide gets a transition plus a
// staggered entrance for its content, in the style picked for this export.
// ---------------------------------------------------------------------------------------------------------------------
const setVisible = (id, spid) => `<p:set><p:cBhvr><p:cTn id="${id}" dur="1" fill="hold"><p:stCondLst><p:cond delay="0"/></p:stCondLst></p:cTn><p:tgtEl><p:spTgt spid="${spid}"/></p:tgtEl><p:attrNameLst><p:attrName>style.visibility</p:attrName></p:attrNameLst></p:cBhvr><p:to><p:strVal val="visible"/></p:to></p:set>`;
const flyAnim = (id, spid, attr, from, to) => `<p:anim calcmode="lin" valueType="num"><p:cBhvr additive="base"><p:cTn id="${id}" dur="550" fill="hold"/><p:tgtEl><p:spTgt spid="${spid}"/></p:tgtEl><p:attrNameLst><p:attrName>${attr}</p:attrName></p:attrNameLst></p:cBhvr><p:tavLst><p:tav tm="0"><p:val><p:strVal val="${from}"/></p:val></p:tav><p:tav tm="100000"><p:val><p:strVal val="${to}"/></p:val></p:tav></p:tavLst></p:anim>`;

function effectXml(e, spid, cidStart) {
  let cid = cidStart;
  let inner = setVisible(cid++, spid);
  if (e.kind === "fade") inner += `<p:animEffect transition="in" filter="fade"><p:cBhvr><p:cTn id="${cid++}" dur="500"/><p:tgtEl><p:spTgt spid="${spid}"/></p:tgtEl></p:cBhvr></p:animEffect>`;
  else if (e.kind === "wipe") inner += `<p:animEffect transition="in" filter="${e.filter}"><p:cBhvr><p:cTn id="${cid++}" dur="600"/><p:tgtEl><p:spTgt spid="${spid}"/></p:tgtEl></p:cBhvr></p:animEffect>`;
  else if (e.from === "bottom") inner += flyAnim(cid++, spid, "ppt_x", "#ppt_x", "#ppt_x") + flyAnim(cid++, spid, "ppt_y", "1+#ppt_h/2", "#ppt_y");
  else inner += flyAnim(cid++, spid, "ppt_x", "0-#ppt_w/2", "#ppt_x") + flyAnim(cid++, spid, "ppt_y", "#ppt_y", "#ppt_y");
  return { inner, cid };
}

function animateSlideXml(xml, skip, kind, v) {
  // pptxgenjs does not always give unique shape ids (tables reuse id 2), so number every object again.
  const objs = [];
  let next = 2;
  let out = xml.replace(/<p:(sp|graphicFrame|pic)>(\s*<p:nv(?:Sp|GraphicFrame|Pic)Pr>\s*<p:cNvPr id=")\d+(")/g, (m, tag, mid, end) => {
    objs.push({ id: next, tag });
    return `<p:${tag}>${mid}${next++}${end}`;
  });

  const transition = kind === "hero"
    ? `<p:transition spd="slow">${v.heroTransition}</p:transition>`
    : `<p:transition spd="med">${v.contentTransition}</p:transition>`;

  const targets = objs.slice(skip);
  let timing = "";
  if (targets.length) {
    let cid = 5;
    const effects = targets.map((o, i) => {
      // charts / tables / pictures use the alternate motion, text and shapes the main one
      const e = o.tag === "sp" ? v.entrance : v.entranceAlt;
      const delay = Math.min(i * v.stagger, 2000);
      const grp = o.tag === "sp" ? ' grpId="0"' : "";
      const idStart = cid++;
      const eff = effectXml(e, o.id, cid);
      cid = eff.cid;
      return `<p:par><p:cTn id="${idStart}" ${e.preset}${grp} fill="hold" nodeType="${i === 0 ? "afterEffect" : "withEffect"}"><p:stCondLst><p:cond delay="${delay}"/></p:stCondLst><p:childTnLst>${eff.inner}</p:childTnLst></p:cTn></p:par>`;
    }).join("");
    timing = '<p:timing><p:tnLst><p:par><p:cTn id="1" dur="indefinite" restart="never" nodeType="tmRoot"><p:childTnLst>'
      + '<p:seq concurrent="1" nextAc="seek"><p:cTn id="2" dur="indefinite" nodeType="mainSeq"><p:childTnLst>'
      + '<p:par><p:cTn id="3" fill="hold"><p:stCondLst><p:cond delay="indefinite"/><p:cond evt="onBegin" delay="0"><p:tn val="2"/></p:cond></p:stCondLst><p:childTnLst>'
      + `<p:par><p:cTn id="4" fill="hold"><p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst>${effects}</p:childTnLst></p:cTn></p:par>`
      + "</p:childTnLst></p:cTn></p:par>"
      + '</p:childTnLst></p:cTn><p:prevCondLst><p:cond evt="onPrev" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:prevCondLst><p:nextCondLst><p:cond evt="onNext" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:nextCondLst></p:seq>'
      + "</p:childTnLst></p:cTn></p:par></p:tnLst>"
      + (targets.some((o) => o.tag === "sp") ? `<p:bldLst>${targets.filter((o) => o.tag === "sp").map((o) => `<p:bldP spid="${o.id}" grpId="0" animBg="1"/>`).join("")}</p:bldLst>` : "")
      + "</p:timing>";
  }
  out = out.replace("</p:sld>", `${transition}${timing}</p:sld>`);
  return out;
}

/**
 * sections: [{ title, company, isCombined, summary, prevSummary, analytics, aging }]
 * One deck: a title slide, then (for every section) its KPI, highlights and chart slides, coloured with that company's logo colours.
 * Charts are real PowerPoint charts, so colours / numbers can be edited in PowerPoint.
 */
export async function exportReportPpt({ sections, rangeLabel, filtersText, fileName, preparedBy }) {
  const PptxGenJS = (await import("pptxgenjs")).default;
  const JSZip = (await import("jszip")).default;
  const pptx = new PptxGenJS();
  pptx.layout = "LAYOUT_WIDE"; // 13.33 x 7.5 in
  pptx.title = "Business Report";

  const variant = makeVariant();
  for (const sec of sections) sec.brand = applyVariant(await loadBrand(sec.company), variant);
  const deck = sections[0].brand;
  const generated = new Date().toLocaleString("en-IN");
  const meta = []; // per slide: how many leading objects stay still (header / footer), and the transition kind
  const light = (hex) => luminance(hex) > 0.55;

  const base = (title, sub, sec) => {
    const B = sec.brand;
    const slide = pptx.addSlide();
    slide.background = { color: "FFFFFF" };
    // charts get readable data labels and a unit (Lakh / Crore) automatically
    const addChart = slide.addChart.bind(slide);
    slide.addChart = (type, data, opts = {}) => { const e = enhanceChart(pptx, type, data, opts, B); return addChart(type, e.data, e.opts); };
    let n = 0;
    const side = variant.header === "side";
    if (side) slide.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: 0.22, h: 7.5, fill: { color: B.primary }, line: { color: B.primary } });
    else slide.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: 13.33, h: 0.14, fill: { color: B.primary }, line: { color: B.primary } });
    n++;
    slide.addText(title, { x: 0.5, y: 0.3, w: 9.6, h: 0.5, fontSize: 24, bold: true, color: B.dark, fontFace: "Calibri" }); n++;
    if (sub) { slide.addText(sub, { x: 0.5, y: 0.78, w: 9.6, h: 0.3, fontSize: 12, color: GREY, fontFace: "Calibri" }); n++; }
    slide.addShape(pptx.ShapeType.rect, { x: 0.5, y: 1.12, w: 0.9, h: 0.05, fill: { color: B.second }, line: { color: B.second } }); n++;
    if (sec.useLogo && B.logo) {
      const f = fit(B.logo, 2.0, 0.65);
      slide.addImage({ data: B.logo.data, x: 12.83 - f.w, y: 0.3, w: f.w, h: f.h }); n++;
    }
    slide.addShape(pptx.ShapeType.line, { x: 0.5, y: 7.0, w: 12.33, h: 0, line: { color: LINE, width: 0.75 } }); n++;
    slide.addText(`${sec.title}  ·  ${rangeLabel}${preparedBy ? `  ·  Prepared by ${preparedBy}` : ""}`, { x: 0.5, y: 7.05, w: 11, h: 0.3, fontSize: 9, color: GREY }); n++;
    slide.slideNumber = { x: 12.0, y: 7.05, w: 0.83, h: 0.3, fontSize: 9, color: GREY, align: "right" };
    meta.push({ skip: n, kind: "content" });
    return slide;
  };

  const table = (slide, B, header, rows, opts) => {
    if (!rows.length) return;
    const head = header.map((h, i) => ({ text: h, options: { bold: true, fill: { color: B.primary }, color: light(B.primary) ? B.dark : "FFFFFF", fontSize: 9, align: i === 0 ? "left" : "right" } }));
    const body = rows.map((r, ri) => r.map((c, i) => ({ text: String(c), options: { fontSize: 9, color: SLATE, align: i === 0 ? "left" : "right", fill: { color: ri % 2 ? B.tint : "FFFFFF" } } })));
    slide.addTable([head, ...body], { x: opts.x, y: opts.y, w: opts.w, colW: opts.colW, border: { type: "solid", color: LINE, pt: 0.5 }, rowH: 0.27, fontFace: "Calibri" });
  };

  const barOpts = (extra = {}) => ({
    barGapWidthPct: 55, showLegend: false, catAxisLabelFontSize: 9, catAxisLabelColor: GREY, catGridLine: { style: "none" }, ...extra,
  });

  // ---- Title slide (three looks: dark, bold colour, light)
  {
    const s = pptx.addSlide();
    const hv = variant.hero;
    const bg = hv === "bold" ? deck.primary : hv === "soft" ? lighten(deck.primary, 0.88) : "FFFFFF";
    const fg = hv === "bold" ? (light(bg) ? deck.dark : "FFFFFF") : deck.dark;
    const sub = hv === "bold" ? (light(bg) ? "374151" : "F1F5F9") : GREY;
    s.background = { color: bg };
    if (hv === "light") {
      s.addShape(pptx.ShapeType.rect, { x: 8.7, y: 0, w: 4.63, h: 7.5, fill: { color: lighten(deck.primary, 0.78) }, line: { color: lighten(deck.primary, 0.78) } });
      s.addShape(pptx.ShapeType.ellipse, { x: 7.6, y: 3.9, w: 4.6, h: 4.6, fill: { color: deck.primary, transparency: 15 }, line: { color: deck.primary, transparency: 100 } });
      s.addShape(pptx.ShapeType.ellipse, { x: 10.6, y: -1.2, w: 3.6, h: 3.6, fill: { color: deck.second, transparency: 25 }, line: { color: deck.second, transparency: 100 } });
      s.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: 0.3, h: 7.5, fill: { color: deck.primary }, line: { color: deck.primary } });
    } else {
      s.addShape(pptx.ShapeType.ellipse, { x: 8.6, y: -1.6, w: 7, h: 7, fill: { color: hv === "bold" ? "FFFFFF" : deck.primary, transparency: hv === "bold" ? 78 : 70 }, line: { color: deck.primary, transparency: 100 } });
      s.addShape(pptx.ShapeType.ellipse, { x: 10.2, y: 3.4, w: 5.5, h: 5.5, fill: { color: deck.second, transparency: hv === "bold" ? 35 : 45 }, line: { color: deck.second, transparency: 100 } });
      s.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: 0.35, h: 7.5, fill: { color: hv === "bold" ? "FFFFFF" : deck.primary }, line: { color: hv === "bold" ? "FFFFFF" : deck.primary } });
    }
    s.addText("Business Report", { x: 0.9, y: 2.3, w: 7.6, h: 1, fontSize: 48, bold: true, color: fg, fontFace: "Calibri" });
    s.addShape(pptx.ShapeType.rect, { x: 0.95, y: 3.35, w: 1.4, h: 0.07, fill: { color: hv === "bold" ? "FFFFFF" : deck.second }, line: { color: hv === "bold" ? "FFFFFF" : deck.second } });
    s.addText(sections.length > 1 ? "All companies together and each company separately" : sections[0].title, { x: 0.9, y: 3.55, w: 7.6, h: 0.5, fontSize: 20, color: sub });
    s.addText(`Period: ${rangeLabel}`, { x: 0.9, y: 4.25, w: 7.6, h: 0.4, fontSize: 14, color: sub });
    if (filtersText) s.addText(`Filters: ${filtersText}`, { x: 0.9, y: 4.65, w: 7.6, h: 0.5, fontSize: 11, color: sub });
    if (preparedBy) s.addText([{ text: "Prepared by  ", options: { color: sub, fontSize: 12 } }, { text: preparedBy, options: { bold: true, color: fg, fontSize: 16 } }], { x: 0.9, y: 5.15, w: 7.6, h: 0.45 });
    s.addText(`Generated ${generated}`, { x: 0.9, y: 6.75, w: 7.6, h: 0.3, fontSize: 10, color: sub });
    // company logos on white cards (the combined section has none of its own)
    const logos = sections.filter((x, i, arr) => x.useLogo && x.brand.logo && arr.findIndex((y) => y.brand.logo?.data === x.brand.logo.data) === i).slice(0, 4);
    logos.forEach((x, i) => {
      const f = fit(x.brand.logo, 2.2, 0.85);
      const cx = 0.9 + i * 2.55;
      s.addShape(pptx.ShapeType.roundRect, { x: cx, y: 5.75, w: 2.35, h: 1.0, fill: { color: "FFFFFF" }, line: { color: LINE }, rectRadius: 0.08 });
      s.addImage({ data: x.brand.logo.data, x: cx + (2.35 - f.w) / 2, y: 5.75 + (1.0 - f.h) / 2, w: f.w, h: f.h });
    });
    meta.push({ skip: 3, kind: "hero" });
  }

  sections.forEach((sec, si) => {
    const { summary: sm, prevSummary: pv, analytics: an, aging } = sec;
    const T = sec.title;
    const B = sec.brand;
    const P = B.palette;

    if (sections.length > 1) {
      const d = pptx.addSlide();
      d.background = { color: B.tint };
      const dfg = B.dark;
      d.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: 0.35, h: 7.5, fill: { color: B.primary }, line: { color: B.primary } });
      d.addShape(pptx.ShapeType.ellipse, { x: 9.6, y: 3.2, w: 6.5, h: 6.5, fill: { color: B.second, transparency: 70 }, line: { color: B.second, transparency: 100 } });
      if (sec.useLogo && B.logo) {
        const f = fit(B.logo, 3.4, 1.3);
        d.addShape(pptx.ShapeType.roundRect, { x: 0.9, y: 1.7, w: f.w + 0.5, h: f.h + 0.4, fill: { color: "FFFFFF" }, line: { color: LINE }, rectRadius: 0.1 });
        d.addImage({ data: B.logo.data, x: 1.15, y: 1.9, w: f.w, h: f.h });
      }
      d.addText(T, { x: 0.9, y: 3.4, w: 11, h: 1, fontSize: 40, bold: true, color: dfg });
      d.addText(sec.isCombined ? "Combined view of every company" : `Company ${si} of ${sections.length - 1}`, { x: 0.9, y: 4.4, w: 11, h: 0.5, fontSize: 16, color: GREY });
      meta.push({ skip: 2, kind: "hero" });
    }

    // ---- KPIs
    const k = base("Summary", T, sec);
    const boxes = [
      ["Total revenue", money(sm.revenue), pv ? `${pct(sm.revenue, pv.revenue)} vs previous period` : `${sm.deliveredCount} items sold`, P[0]],
      ["Net profit", money(sm.netProfit), pv ? `${pct(sm.netProfit, pv.netProfit)} vs previous period` : `Margin ${sm.revenue > 0 ? ((sm.netProfit / sm.revenue) * 100).toFixed(1) : 0}%`, sm.netProfit >= 0 ? P[0] : RED, sm.netProfit >= 0 ? GREEN : RED],
      ["Available stock", money(sm.stockValue), "Current value in stock", P[1]],
      ["Order booking (active)", money(sm.bookingValue), `${sm.bookingCount} orders pending`, P[4]],
      ["Freight & charges", money(sm.freight + sm.packing + sm.commission), `Freight ${money(sm.freight)} · Commission ${money(sm.commission)}`, P[3]],
      ["Loss (damage & RTO)", money(sm.damageLoss), `Loss ratio ${sm.revenue > 0 ? ((sm.damageLoss / sm.revenue) * 100).toFixed(1) : 0}%`, RED, RED],
    ];
    boxes.forEach((b, i) => {
      const x = 0.5 + (i % 3) * 4.15;
      const y = 1.5 + Math.floor(i / 3) * 2.6;
      k.addShape(pptx.ShapeType.roundRect, { x, y, w: 3.95, h: 2.3, fill: { color: "FFFFFF" }, line: { color: LINE, width: 1 }, rectRadius: 0.08, shadow: { type: "outer", color: "000000", opacity: 0.12, blur: 6, offset: 2, angle: 90 } });
      k.addShape(pptx.ShapeType.rect, { x: x + 0.01, y: y + 0.01, w: 3.93, h: 0.1, fill: { color: b[3] }, line: { color: b[3] } });
      k.addText(b[0].toUpperCase(), { x: x + 0.25, y: y + 0.3, w: 3.5, h: 0.4, fontSize: 11, bold: true, color: GREY });
      k.addText(b[1], { x: x + 0.25, y: y + 0.75, w: 3.6, h: 0.8, fontSize: 30, bold: true, color: b[4] || B.dark });
      k.addText(b[2], { x: x + 0.25, y: y + 1.65, w: 3.6, h: 0.5, fontSize: 11, color: GREY });
    });

    // ---- Highlights
    const ins = buildInsights(an, aging);
    if (ins.length) {
      const h = base("Highlights", "What stands out in this period", sec);
      ins.slice(0, 7).forEach((i, idx) => {
        const y = 1.45 + idx * 0.78;
        h.addShape(pptx.ShapeType.roundRect, { x: 0.5, y, w: 12.3, h: 0.66, fill: { color: B.tint }, line: { color: B.tint }, rectRadius: 0.06 });
        h.addShape(pptx.ShapeType.rect, { x: 0.5, y, w: 0.09, h: 0.66, fill: { color: P[idx % 2 ? 1 : 0] }, line: { color: P[idx % 2 ? 1 : 0] } });
        h.addText(i.text, { x: 0.8, y, w: 11.9, h: 0.66, fontSize: 14, color: SLATE, valign: "middle" });
      });
    }

    // ---- Trend
    if (an.months.length) {
      const s = base("Month-wise trend", "Revenue and net profit of delivered orders", sec);
      s.addChart(pptx.charts.BAR, [
        { name: "Revenue", labels: an.months.map((m) => m.label), values: an.months.map((m) => Math.round(m.revenue)) },
        { name: "Net profit", labels: an.months.map((m) => m.label), values: an.months.map((m) => Math.round(m.profit)) },
      ], { x: 0.5, y: 1.4, w: 12.3, h: 5.4, ...barOpts({ showLegend: true, legendPos: "b", chartColors: [P[0], P[1]] }) });
    }

    // ---- Platform-wise
    if (an.platforms.length) {
      const s = base("Platform-wise", "Delivered / processed orders only", sec);
      const pl = an.platforms.slice(0, 8);
      s.addChart(pptx.charts.DOUGHNUT, [{ name: "Revenue", labels: pl.map((p) => p.name), values: pl.map((p) => Math.round(p.revenue)) }],
        { x: 0.4, y: 1.3, w: 4.6, h: 3.3, holeSize: 55, chartColors: P, showLegend: true, legendPos: "r", legendFontSize: 9, showPercent: true, showValue: false, dataLabelFontSize: 9, dataLabelColor: "FFFFFF" });
      s.addChart(pptx.charts.BAR, [
        { name: "Revenue", labels: pl.map((p) => p.name), values: pl.map((p) => Math.round(p.revenue)) },
        { name: "Profit", labels: pl.map((p) => p.name), values: pl.map((p) => Math.round(p.profit)) },
      ], { x: 5.2, y: 1.3, w: 7.7, h: 3.3, ...barOpts({ showLegend: true, legendPos: "b", chartColors: [P[0], P[1]] }) });
      table(s, B, ["Platform", "Orders", "Revenue", "Commission", "Freight", "Profit", "Margin"],
        an.platforms.slice(0, 6).map((p) => [short(p.name, 26), p.orders, money(p.revenue), money(p.commission), money(p.freight), money(p.profit), `${p.revenue > 0 ? ((p.profit / p.revenue) * 100).toFixed(1) : 0}%`]),
        { x: 0.5, y: 4.8, w: 12.3, colW: [3, 1.2, 1.9, 1.7, 1.5, 1.7, 1.3] });
    }

    // ---- Company-wise (only on the combined section)
    if (sec.isCombined && an.companies.length > 1) {
      const s = base("Company-wise", "Every company compared", sec);
      const co = an.companies.slice(0, 8);
      s.addChart(pptx.charts.BAR, [
        { name: "Revenue", labels: co.map((p) => short(p.name, 28)), values: co.map((p) => Math.round(p.revenue)) },
        { name: "Profit", labels: co.map((p) => short(p.name, 28)), values: co.map((p) => Math.round(p.profit)) },
      ], { x: 0.5, y: 1.3, w: 12.3, h: 3.3, ...barOpts({ showLegend: true, legendPos: "b", chartColors: [P[0], P[1]] }) });
      table(s, B, ["Company", "Orders", "Revenue", "Commission", "Freight", "Profit", "Margin"],
        co.slice(0, 6).map((p) => [short(p.name, 30), p.orders, money(p.revenue), money(p.commission), money(p.freight), money(p.profit), `${p.revenue > 0 ? ((p.profit / p.revenue) * 100).toFixed(1) : 0}%`]),
        { x: 0.5, y: 4.8, w: 12.3, colW: [3.4, 1.1, 1.9, 1.6, 1.4, 1.7, 1.2] });
    }

    // ---- Top items
    if (an.topRevenue.length) {
      const s = base("Top items", "By revenue, with the profit each one left", sec);
      const it = an.topRevenue.slice(0, 8);
      s.addChart(pptx.charts.BAR, [
        { name: "Revenue", labels: it.map((r) => short(r.modelName)), values: it.map((r) => Math.round(r.sRev)) },
        { name: "Profit", labels: it.map((r) => short(r.modelName)), values: it.map((r) => Math.round(r.sProfit)) },
      ], { x: 0.4, y: 1.3, w: 6.4, h: 5.5, barDir: "bar", catAxisOrientation: "maxMin", ...barOpts({ showLegend: true, legendPos: "b", chartColors: [P[0], P[1]] }) });
      table(s, B, ["Item", "Qty", "Revenue", "Profit"], an.topRevenue.map((r) => [short(r.modelName, 24), r.sQty, money(r.sRev), money(r.sProfit)]), { x: 7, y: 1.4, w: 5.9, colW: [2.6, 0.7, 1.4, 1.2] });
    }
    if (an.lossItems.length) {
      const s = base("Items selling at a loss", "Net profit below zero after landing, commission, freight and packing", sec);
      s.addChart(pptx.charts.BAR, [{ name: "Loss", labels: an.lossItems.map((r) => short(r.modelName)), values: an.lossItems.map((r) => Math.round(Math.abs(r.sProfit))) }],
        { x: 0.4, y: 1.3, w: 6.4, h: 5.5, barDir: "bar", catAxisOrientation: "maxMin", ...barOpts({ chartColors: [RED] }) });
      table(s, B, ["Item", "Qty", "Revenue", "Loss"], an.lossItems.map((r) => [short(r.modelName, 24), r.sQty, money(r.sRev), money(r.sProfit)]), { x: 7, y: 1.4, w: 5.9, colW: [2.6, 0.7, 1.4, 1.2] });
    }

    // ---- Courier
    if (an.couriers.length) {
      const s = base("Courier-wise freight", "Average freight per order shows which courier is costly", sec);
      const cr = an.couriers.slice(0, 8);
      s.addChart(pptx.charts.BAR, [{ name: "Total freight", labels: cr.map((c) => short(c.name)), values: cr.map((c) => Math.round(c.freight)) }],
        { x: 0.4, y: 1.3, w: 6.4, h: 5.5, barDir: "bar", catAxisOrientation: "maxMin", ...barOpts({ chartColors: [P[1]] }) });
      table(s, B, ["Courier", "Orders", "Freight", "Avg / order"], an.couriers.slice(0, 12).map((c) => [short(c.name, 24), c.orders, money(c.freight), money(c.avg)]), { x: 7, y: 1.4, w: 5.9, colW: [2.4, 0.9, 1.4, 1.2] });
    }

    // ---- Payment pending
    if (an.pending.count) {
      const s = base("Payment pending", `${an.pending.count} orders · ${money(an.pending.total)} still to receive`, sec);
      s.addChart(pptx.charts.BAR, [{ name: "Pending", labels: an.pending.buckets.map((b) => b.label), values: an.pending.buckets.map((b) => Math.round(b.amount)) }],
        { x: 0.4, y: 1.3, w: 6.2, h: 5.5, ...barOpts({ chartColors: [P[1]] }) });
      table(s, B, ["Oldest pending", "Platform", "Amount", "Days"], an.pending.list.map((r) => [short(r.order, 20), short(r.platform, 12), money(r.amount), r.days]), { x: 6.9, y: 1.4, w: 6, colW: [2.4, 1.3, 1.5, 0.8] });
    }

    // ---- Stock aging
    if (aging) {
      const s = base("Stock aging", "How long available stock has been lying in the godown", sec);
      s.addChart(pptx.charts.BAR, [{ name: "Value", labels: aging.buckets.map((b) => b.label), values: aging.buckets.map((b) => Math.round(b.value)) }],
        { x: 0.4, y: 1.3, w: 6.2, h: 5.5, ...barOpts({ chartColors: [P[0]] }) });
      table(s, B, ["Oldest stock", "Qty", "Value", "Days"], aging.oldest.slice(0, 12).map((r) => [short(r.name, 24), r.qty, money(r.value), r.oldestDays]), { x: 6.9, y: 1.4, w: 6, colW: [2.7, 0.8, 1.5, 0.9] });
    }

    // ---- Comparison
    if (an.compare) {
      const s = base("Compared with the previous period", an.compare.label, sec);
      const rows = an.compare.rows.filter((r) => ["Revenue", "Net profit", "Freight", "Commission"].includes(r.name));
      s.addChart(pptx.charts.BAR, [
        { name: "Previous", labels: rows.map((r) => r.name), values: rows.map((r) => Math.round(r.oldN)) },
        { name: "This period", labels: rows.map((r) => r.name), values: rows.map((r) => Math.round(r.curN)) },
      ], { x: 0.4, y: 1.3, w: 6.6, h: 5.5, ...barOpts({ showLegend: true, legendPos: "b", chartColors: ["CBD5E1", P[0]] }) });
      table(s, B, ["Metric", "This period", "Previous", "Change"], an.compare.rows.map((r) => [r.name, r.cur, r.old, pct(r.curN, r.oldN)]), { x: 7.2, y: 1.4, w: 5.7, colW: [1.9, 1.5, 1.4, 0.9] });
    }
  });

  // ---- animate + save
  const buf = await pptx.write({ outputType: "arraybuffer" });
  const zip = await JSZip.loadAsync(buf);
  for (let i = 0; i < meta.length; i++) {
    const path = `ppt/slides/slide${i + 1}.xml`;
    const f = zip.file(path);
    if (!f) continue;
    zip.file(path, animateSlideXml(await f.async("string"), meta[i].skip, meta[i].kind, variant));
  }
  const bytes = await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
  if (typeof document === "undefined") return bytes;
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.presentationml.presentation" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
  return bytes;
}
