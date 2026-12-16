import { NextResponse } from "next/server";
import { getDocumentProxy, extractText } from "unpdf";
import { authenticateRequest, requireAuth, ApiError } from "@/lib/auth";
import { callOpenAIVisionEway, checkOpenAIKey } from "@/lib/aiParse";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { pdfToPngBase64 } from "@/lib/pdfToImage";

// POST { fileBase64, mimeType } -> { ewayBillNo } ("" when it could not be read).
// An E-Way Bill number is 12 digits (printed as "1234 5678 9012"). A PDF is read as text (free, no AI); a picture goes to the AI.
const digits12 = (s) => String(s || "").replace(/\D/g, "");

function fromText(text) {
  const t = String(text || "");
  // the number printed after the label, with or without spaces between its groups of four
  const labelled = t.match(/e-?\s*way\s*bill\s*(?:no\.?|number|#)?\s*[:\-]?\s*(\d{4}\s?\d{4}\s?\d{4})(?!\d)/i);
  if (labelled) return digits12(labelled[1]);
  const spaced = t.match(/(?<![\d])(\d{4}\s\d{4}\s\d{4})(?![\d])/);
  if (spaced) return digits12(spaced[1]);
  const plain = t.match(/(?<![\d])(\d{12})(?![\d])/);
  return plain ? plain[1] : "";
}

export const POST = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireAuth(user);
  const { fileBase64, mimeType } = await parseJsonBody(request);
  if (!fileBase64 || !mimeType) throw new ApiError(400, "fileBase64 and mimeType are required");

  if (mimeType === "application/pdf") {
    const buffer = Buffer.from(fileBase64, "base64");
    if (buffer.length > 15 * 1024 * 1024) throw new ApiError(413, "File too large (max 15 MB)");
    const pdf = await getDocumentProxy(new Uint8Array(buffer));
    const { text } = await extractText(pdf, { mergePages: true });
    const found = fromText(text);
    if (found || String(text || "").trim()) return NextResponse.json({ ewayBillNo: found });
    // no text at all = a scan or photo saved as PDF: draw it as a picture and let the AI read the number
    if (!(await checkOpenAIKey())) return NextResponse.json({ ewayBillNo: "" });
    try {
      const img = await pdfToPngBase64(buffer, { maxPages: 2 });
      const r = await callOpenAIVisionEway(img.base64, "image/png", { source: "parse-eway", user });
      const n = digits12(r?.data?.ewayBillNo);
      return NextResponse.json({ ewayBillNo: n.length === 12 ? n : "" });
    } catch (err) {
      console.error("[ai] parse-eway (scanned PDF) error:", err.message);
      return NextResponse.json({ ewayBillNo: "" });
    }
  }
  if (mimeType.startsWith("image/")) {
    if (!(await checkOpenAIKey())) return NextResponse.json({ ewayBillNo: "" });
    try {
      const r = await callOpenAIVisionEway(fileBase64, mimeType, { source: "parse-eway", user });
      const n = digits12(r?.data?.ewayBillNo);
      return NextResponse.json({ ewayBillNo: n.length === 12 ? n : "" });
    } catch (err) {
      console.error("[ai] parse-eway error:", err.message);
      return NextResponse.json({ ewayBillNo: "" });
    }
  }
  throw new ApiError(400, "Unsupported file type. Upload a PDF or image (JPG, PNG, WebP).");
});
