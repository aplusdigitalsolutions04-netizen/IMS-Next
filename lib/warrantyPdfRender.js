import path from "node:path";
import fs from "node:fs";
import { loadPdfjs } from "@/lib/pdfjsLoad";

// Turns the first page of an uploaded letterhead PDF into a PNG and crops the empty space under the header band.
// Takes and returns Buffers (the PDF and the PNG both live in Google Drive, not on local disk).
//
// It no longer needs Chrome: the page is drawn with pdf.js onto an @napi-rs/canvas picture (the same two packages the
// E-commerce label reader already uses). A host that cannot load that canvas library gets a clear message.
const interop = (mod, probe) => (mod && typeof mod[probe] === "function" ? mod : mod?.default ?? mod);

// pdf.js ships the metrics of the standard PDF fonts (Helvetica, Times ...) as files; they are given by path so a PDF that
// uses them without embedding draws its text.
function standardFontsDir() {
  const dir = path.join(process.cwd(), "node_modules", "pdfjs-dist", "standard_fonts");
  return fs.existsSync(dir) ? `${dir.split(path.sep).join("/")}/` : undefined; // forward slashes: pdf.js builds the file names with "/"
}

export async function renderPdfFirstPageToPng(pdfBuffer) {
  let canvasLib;
  try {
    canvasLib = interop(await import("@napi-rs/canvas"), "createCanvas");
  } catch (e) {
    throw new Error(`This server cannot draw a PDF into a picture (${String(e.message).slice(0, 120)}). Please upload the letterhead as a PNG or JPG picture instead of a PDF.`);
  }
  globalThis.DOMMatrix ??= canvasLib.DOMMatrix;
  globalThis.Path2D ??= canvasLib.Path2D;
  const { createCanvas } = canvasLib;
  const factory = {
    create(w, h) { const canvas = createCanvas(w, h); return { canvas, context: canvas.getContext("2d") }; },
    reset(cc, w, h) { cc.canvas.width = w; cc.canvas.height = h; },
    destroy(cc) { cc.canvas.width = 0; cc.canvas.height = 0; },
  };

  const pdfjs = await loadPdfjs();
  const doc = await pdfjs.getDocument({
    data: new Uint8Array(pdfBuffer), verbosity: 0, canvasFactory: factory,
    ...(standardFontsDir() ? { standardFontDataUrl: standardFontsDir() } : {}),
  }).promise;
  const page = await doc.getPage(1);
  const viewport = page.getViewport({ scale: 2.0 }); // 2.0 for a crisp picture
  const cc = factory.create(Math.ceil(viewport.width), Math.ceil(viewport.height));
  // a white page, so transparent areas of the PDF do not come out black
  cc.context.fillStyle = "#ffffff";
  cc.context.fillRect(0, 0, cc.canvas.width, cc.canvas.height);
  await page.render({ canvasContext: cc.context, viewport, canvasFactory: factory }).promise;

  const width = cc.canvas.width;
  const height = cc.canvas.height;
  const data = cc.context.getImageData(0, 0, width, height).data;

  // Which rows have content? The outer 6% on each side is ignored so the page border does not count.
  const startX = Math.floor(width * 0.06);
  const endX = Math.floor(width * 0.94);
  const rowHasContent = new Array(height).fill(false);
  for (let y = 0; y < height; y++) {
    for (let x = startX; x < endX; x++) {
      const i = (y * width + x) * 4;
      if (data[i + 3] > 10 && (data[i] < 250 || data[i + 1] < 250 || data[i + 2] < 250)) { rowHasContent[y] = true; break; }
    }
  }
  let headerStart = 0;
  for (let y = 0; y < height; y++) if (rowHasContent[y]) { headerStart = y; break; }

  // The header ends at the first big white gap after it starts (70 rows = about 35 px at this scale), plus a 15 px margin.
  let headerEnd = height;
  let blank = 0;
  const GAP_THRESHOLD = 70;
  for (let y = headerStart; y < height; y++) {
    if (!rowHasContent[y]) {
      blank++;
      if (blank >= GAP_THRESHOLD) { headerEnd = y - blank + 15; break; }
    } else blank = 0;
  }
  // Never keep more than 28% of the page, and never less than a safe minimum.
  let cropHeight = Math.min(headerEnd, Math.round(height * 0.28));
  if (cropHeight < 150) cropHeight = Math.min(height, 350);

  if (cropHeight < height) {
    const out = createCanvas(width, cropHeight);
    out.getContext("2d").drawImage(cc.canvas, 0, 0);
    const png = out.toBuffer("image/png");
    factory.destroy(cc);
    return png;
  }
  const png = cc.canvas.toBuffer("image/png");
  factory.destroy(cc);
  return png;
}
