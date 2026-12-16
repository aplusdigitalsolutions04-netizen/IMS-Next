import path from "node:path";
import fs from "node:fs";
import { loadPdfjs } from "@/lib/pdfjsLoad";

// Page-by-page reader for marketplace label / invoice PDFs, ported from the
// Amazon Label Scanner (server/src/ocr.js). A page with a text layer (the
// invoice) is read directly; an image-only page (the label) is rendered, its
// AWB decoded from the barcode (exact) and the rest read with Tesseract OCR.
//
// The native / WASM packages are loaded with dynamic import() inside the
// functions (and listed in next.config.mjs serverExternalPackages) so Next.js
// never tries to bundle them.
const MAX_PAGES = 200;
// One step (starting OCR, rendering or reading a page) that takes longer than this is stuck, not slow. Without a limit a
// stuck step kept the file on "reading" for hours and blocked every file queued behind it.
const STEP_TIMEOUT_MS = 120000;

function withTimeout(promise, label, ms = STEP_TIMEOUT_MS) {
  let timer;
  const limit = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} did not finish within ${Math.round(ms / 1000)} seconds`)), ms);
  });
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}

// Closing a stuck OCR worker can itself hang, so never wait on it for long.
const closeWorker = (worker) => Promise.race([worker.terminate().catch(() => {}), new Promise((r) => setTimeout(r, 5000))]);
const MIN_TEXT = 25; // fewer characters than this on a page = no usable text layer (e.g. a scanned label)

// eng.traineddata ships with the project (and the Docker image) so OCR never downloads it at runtime.
const OCR_DATA_DIR = path.resolve(process.cwd(), "ocr-data");

// Dynamic import() of a CommonJS package gives { default: module.exports, ...named }; the named
// exports are not always all present, so prefer the one that actually has the wanted function.
const interop = (mod, probe) => (mod && typeof mod[probe] === "function" ? mod : mod?.default ?? mod);

async function tesseractWorker() {
  const { createWorker } = await import("tesseract.js");
  const local = fs.existsSync(path.join(OCR_DATA_DIR, "eng.traineddata"));
  return createWorker("eng", 1, local ? { langPath: OCR_DATA_DIR, cachePath: OCR_DATA_DIR, gzip: false } : {});
}

/** @napi-rs/canvas based factory so pdfjs can draw pages in Node. */
async function canvasFactory() {
  const canvasLib = interop(await import("@napi-rs/canvas"), "createCanvas");
  // pdfjs looks for these browser classes while drawing; without them it warns and may mis-render.
  globalThis.DOMMatrix ??= canvasLib.DOMMatrix;
  globalThis.Path2D ??= canvasLib.Path2D;
  const { createCanvas } = canvasLib;
  return {
    create(w, h) { const canvas = createCanvas(w, h); return { canvas, context: canvas.getContext("2d") }; },
    reset(cc, w, h) { cc.canvas.width = w; cc.canvas.height = h; },
    destroy(cc) { cc.canvas.width = 0; cc.canvas.height = 0; },
  };
}

/** Decode a Code 128 / Code 39 barcode from a rendered page; null when none is readable. */
async function decodeBarcode(canvas) {
  const zx = interop(await import("@zxing/library"), "MultiFormatReader");
  const { MultiFormatReader, BarcodeFormat, DecodeHintType, RGBLuminanceSource, BinaryBitmap, HybridBinarizer } = zx;
  const { data, width, height } = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height);
  const lum = new Uint8ClampedArray(width * height);
  for (let i = 0; i < lum.length; i++) lum[i] = (data[i * 4] * 299 + data[i * 4 + 1] * 587 + data[i * 4 + 2] * 114) / 1000;
  const hints = new Map([[DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.CODE_128, BarcodeFormat.CODE_39]], [DecodeHintType.TRY_HARDER, true]]);
  try {
    const text = new MultiFormatReader().decode(new BinaryBitmap(new HybridBinarizer(new RGBLuminanceSource(lum, width, height))), hints).getText();
    return /^[A-Z0-9]{8,20}$/i.test(text) ? text.toUpperCase() : null;
  } catch { return null; }
}

/** Text layer of one pdfjs page, lines rebuilt from item positions. */
async function pageTextLayer(page) {
  const content = await page.getTextContent();
  const lines = new Map();
  for (const it of content.items) {
    if (!it.str) continue;
    const y = Math.round(it.transform[5]);
    if (!lines.has(y)) lines.set(y, []);
    lines.get(y).push({ x: it.transform[4], s: it.str });
  }
  return [...lines.entries()].sort((a, b) => b[0] - a[0])
    .map(([, parts]) => parts.sort((a, b) => a.x - b.x).map((p) => p.s).join(" ")).join("\n");
}

async function* pdfPageStream(buffer) {
  const factory = await canvasFactory(); // sets the DOMMatrix / Path2D globals, so it runs before pdfjs loads
  const pdfjs = await loadPdfjs();
  const doc = await pdfjs.getDocument({ data: new Uint8Array(buffer), verbosity: 0, useSystemFonts: true, canvasFactory: factory }).promise;
  const total = Math.min(doc.numPages, MAX_PAGES);
  let worker = null;
  try {
    for (let n = 1; n <= total; n++) {
      const page = await withTimeout(doc.getPage(n), `Opening page ${n}`);
      let text = await pageTextLayer(page);
      if (text.trim().length < MIN_TEXT) {
        // Image-only page (a label): AWB from its barcode (exact), the rest from OCR.
        worker = worker || await withTimeout(tesseractWorker(), "Starting the OCR engine");
        const viewport = page.getViewport({ scale: 3 });
        const c = factory.create(Math.ceil(viewport.width), Math.ceil(viewport.height));
        await withTimeout(page.render({ canvasContext: c.context, viewport, canvasFactory: factory }).promise, `Drawing page ${n}`);
        const code = await decodeBarcode(c.canvas);
        const full = await withTimeout(worker.recognize(c.canvas.toBuffer("image/png")), `Reading page ${n} with OCR`);
        text = `${code ? `AWB ${code}\n` : ""}${full.data.text || ""}`;
        factory.destroy(c);
      }
      yield { pageNo: n, total, text };
    }
  } finally {
    if (worker) await closeWorker(worker);
  }
}

/**
 * Yields { pageNo, total, text } one page at a time, so each label/invoice can be saved as soon as it
 * is read. A plain PNG / JPG is read with Tesseract only.
 */
export async function* readPages(buffer, mime) {
  if (mime === "application/pdf") {
    yield* pdfPageStream(buffer);
    return;
  }
  const worker = await withTimeout(tesseractWorker(), "Starting the OCR engine");
  try {
    const { data } = await withTimeout(worker.recognize(buffer), "Reading the image with OCR");
    yield { pageNo: 1, total: 1, text: data.text || "" };
  } finally {
    await closeWorker(worker);
  }
}
