import { loadPdfjs } from "@/lib/pdfjsLoad";

// A PDF made from a scan or a photo has no text layer, so reading its text finds nothing. This draws its first pages
// as one tall PNG picture (pages stacked top to bottom), which the AI can then read like any uploaded image.
// Same pdf.js + @napi-rs/canvas pair the label reader (lib/ecom/ocr.js) already uses; loaded with import() so Next does not bundle them.
const interop = (mod, probe) => (mod && typeof mod[probe] === "function" ? mod : mod?.default ?? mod);
const STEP_MS = 60000;
const withTimeout = (promise, label) => {
  let timer;
  const limit = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`${label} did not finish in time`)), STEP_MS); });
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
};

/** Returns { base64, pages } of a PNG made from the first `maxPages` pages, or throws if the PDF cannot be drawn. */
export async function pdfToPngBase64(buffer, { maxPages = 3, scale = 2 } = {}) {
  const canvasLib = interop(await import("@napi-rs/canvas"), "createCanvas");
  globalThis.DOMMatrix ??= canvasLib.DOMMatrix;
  globalThis.Path2D ??= canvasLib.Path2D;
  const { createCanvas } = canvasLib;
  const factory = {
    create(w, h) { const canvas = createCanvas(w, h); return { canvas, context: canvas.getContext("2d") }; },
    reset(cc, w, h) { cc.canvas.width = w; cc.canvas.height = h; },
    destroy(cc) { cc.canvas.width = 0; cc.canvas.height = 0; },
  };
  const pdfjs = await loadPdfjs();
  const doc = await withTimeout(pdfjs.getDocument({ data: new Uint8Array(buffer), verbosity: 0, useSystemFonts: true, canvasFactory: factory }).promise, "Opening the PDF");
  const total = Math.min(doc.numPages, maxPages);
  const drawn = [];
  for (let n = 1; n <= total; n++) {
    const page = await withTimeout(doc.getPage(n), `Opening page ${n}`);
    const viewport = page.getViewport({ scale });
    const c = factory.create(Math.ceil(viewport.width), Math.ceil(viewport.height));
    c.context.fillStyle = "#ffffff";
    c.context.fillRect(0, 0, c.canvas.width, c.canvas.height);
    await withTimeout(page.render({ canvasContext: c.context, viewport, canvasFactory: factory }).promise, `Drawing page ${n}`);
    drawn.push(c);
  }
  if (!drawn.length) throw new Error("The PDF has no pages");
  const width = Math.max(...drawn.map((c) => c.canvas.width));
  const height = drawn.reduce((a, c) => a + c.canvas.height, 0);
  const out = createCanvas(width, height);
  const ctx = out.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);
  let y = 0;
  for (const c of drawn) { ctx.drawImage(c.canvas, 0, y); y += c.canvas.height; }
  const base64 = out.toBuffer("image/png").toString("base64");
  drawn.forEach((c) => factory.destroy(c));
  return { base64, pages: drawn.length };
}
