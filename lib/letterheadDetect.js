import path from "node:path";
import fs from "node:fs";
import { loadPdfjs } from "@/lib/pdfjsLoad";

// Finds where the empty "body" area of a full-page letterhead is, so the quotation text is written between the header and the
// footer and never over them. The page (PDF page 1, or a PNG / JPG) is drawn at the size of an A4 page (595 x 842 points) and
// scanned row by row: a row has "content" when it holds a dark-enough pixel. Very pale things (a watermark) and the outer 5%
// on each side (a coloured edge strip) are ignored. Returns { top, bottom } in points, or null when the page cannot be drawn
// on this server (the Admin then types the two numbers).
const A4_W = 595;
const A4_H = 842;
const interop = (mod, probe) => (mod && typeof mod[probe] === "function" ? mod : mod?.default ?? mod);

function standardFontsDir() {
  const dir = path.join(process.cwd(), "node_modules", "pdfjs-dist", "standard_fonts");
  return fs.existsSync(dir) ? `${dir.split(path.sep).join("/")}/` : undefined;
}

/** Pure part (testable): rows -> margins. `ink[y]` is true when row y (0 = top) has content. Heights are in points. */
export function marginsFromRows(ink, height = A4_H) {
  const GAP = 22; // a blank band at least this tall (points) separates the header / footer from the body
  const first = ink.indexOf(true);
  if (first < 0) return null; // an empty page
  const last = ink.lastIndexOf(true);
  // header: from the first content row down to the first big blank band
  let headerEnd = first;
  let blank = 0;
  for (let y = first; y <= last; y++) {
    if (ink[y]) { headerEnd = y; blank = 0; } else { blank++; if (blank >= GAP) break; }
  }
  // footer: from the last content row up to the first big blank band
  let footerStart = last;
  blank = 0;
  for (let y = last; y >= first; y--) {
    if (ink[y]) { footerStart = y; blank = 0; } else { blank++; if (blank >= GAP) break; }
  }
  const hasHeader = headerEnd < height * 0.4;
  const hasFooter = footerStart > height * 0.6;
  const top = hasHeader ? Math.min(headerEnd + 16, height * 0.4) : 40;
  const bottom = hasFooter ? Math.min(height - footerStart + 12, height * 0.35) : 40;
  return { top: Math.round(top), bottom: Math.round(bottom) };
}

/** Draws the letterhead (PDF page 1, or a PNG / JPG) stretched over an A4 canvas of A4_W x A4_H points times `scale`. Returns the canvas, or throws. */
async function drawLetterhead(buffer, mime, scale) {
  const canvasLib = interop(await import("@napi-rs/canvas"), "createCanvas");
  globalThis.DOMMatrix ??= canvasLib.DOMMatrix;
  globalThis.Path2D ??= canvasLib.Path2D;
  const { createCanvas } = canvasLib;
  const w = Math.round(A4_W * scale), h = Math.round(A4_H * scale);
  const canvas = createCanvas(w, h);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, w, h);
  if (mime === "application/pdf") {
    const factory = {
      create(cw, ch) { const c = createCanvas(cw, ch); return { canvas: c, context: c.getContext("2d") }; },
      reset(cc, cw, ch) { cc.canvas.width = cw; cc.canvas.height = ch; },
      destroy(cc) { cc.canvas.width = 0; cc.canvas.height = 0; },
    };
    const pdfjs = await loadPdfjs();
    const doc = await pdfjs.getDocument({ data: new Uint8Array(buffer), verbosity: 0, canvasFactory: factory, ...(standardFontsDir() ? { standardFontDataUrl: standardFontsDir() } : {}) }).promise;
    const page = await doc.getPage(1);
    const base = page.getViewport({ scale: 1 });
    // the page is stretched to A4, the same way it is drawn into the quotation / challan
    await page.render({ canvasContext: ctx, viewport: base, transform: [w / base.width, 0, 0, h / base.height, 0, 0], canvasFactory: factory }).promise;
  } else {
    const img = await canvasLib.loadImage(buffer);
    ctx.drawImage(img, 0, 0, w, h);
  }
  return { canvas, ctx, w, h };
}

export async function detectLetterheadMargins(buffer, mime) {
  try {
    const { ctx } = await drawLetterhead(buffer, mime, 1);
    const data = ctx.getImageData(0, 0, A4_W, A4_H).data;
    const x0 = Math.floor(A4_W * 0.05);
    const x1 = Math.floor(A4_W * 0.95);
    const ink = new Array(A4_H).fill(false);
    for (let y = 0; y < A4_H; y++) {
      for (let x = x0; x < x1; x++) {
        const i = (y * A4_W + x) * 4;
        const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
        if (lum < 215) { ink[y] = true; break; }
      }
    }
    return marginsFromRows(ink, A4_H);
  } catch (err) {
    console.error("[letterhead] could not measure the letterhead:", String(err?.message || err).slice(0, 200));
    return null;
  }
}

/** The whole letterhead as one A4 PNG (about 1190 x 1684 px), for the Warranty certificate which is an HTML page. null when it cannot be drawn on this server. */
export async function renderLetterheadPng(buffer, mime) {
  try {
    const { canvas } = await drawLetterhead(buffer, mime, 2);
    return canvas.toBuffer("image/png");
  } catch (err) {
    console.error("[letterhead] could not draw the letterhead as a picture:", String(err?.message || err).slice(0, 200));
    return null;
  }
}
