// Loads pdf.js (legacy build, for Node) together with its worker code.
//
// pdf.js runs without a real worker thread on the server. By default it then finds its worker file at run time with
//   eval("require")("./pdf.worker.js")
// Next's file tracing cannot see that (it is hidden inside eval), so on a host that deploys only the files the build
// traced (Hostinger), pdf.worker.js was missing and every PDF read failed with
//   Setting up fake worker failed: Cannot find module './pdf.worker.js'
// Importing the worker file here by its plain name makes the build include it, and handing it to pdf.js as
// globalThis.pdfjsWorker is the documented way to skip that run-time lookup.
const interop = (mod, probe) => (mod && typeof mod[probe] === "function" ? mod : mod?.default ?? mod);

export async function loadPdfjs() {
  const pdfjs = interop(await import("pdfjs-dist/legacy/build/pdf.js"), "getDocument");
  if (!globalThis.pdfjsWorker?.WorkerMessageHandler) {
    const worker = await import("pdfjs-dist/legacy/build/pdf.worker.js");
    const handler = worker.WorkerMessageHandler || worker.default?.WorkerMessageHandler;
    if (handler) globalThis.pdfjsWorker = { WorkerMessageHandler: handler };
  }
  return pdfjs;
}
