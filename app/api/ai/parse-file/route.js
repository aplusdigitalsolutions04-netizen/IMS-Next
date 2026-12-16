import { NextResponse } from "next/server";
import { getDocumentProxy, extractText } from "unpdf";
import { authenticateRequest, requireAuth, ApiError } from "@/lib/auth";
import { callOpenAI, callOpenAIVision, checkOpenAIKey } from "@/lib/aiParse";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { pdfToPngBase64 } from "@/lib/pdfToImage";

export const POST = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireAuth(user);

  if (!(await checkOpenAIKey())) throw new ApiError(503, "OpenAI API key not configured. Add it under Settings → AI Settings.");
  const { fileBase64, mimeType } = await parseJsonBody(request);
  if (!fileBase64 || !mimeType) throw new ApiError(400, "fileBase64 and mimeType are required");

  const meta = { source: "parse-file", user };
  let result;
  try {
    if (mimeType === "application/pdf") {
      const buffer = Buffer.from(fileBase64, "base64");
      if (buffer.length > 15 * 1024 * 1024) throw new ApiError(413, "File too large (max 15 MB)");
      const pdf = await getDocumentProxy(new Uint8Array(buffer));
      const { text: rawText } = await extractText(pdf, { mergePages: true });
      const text = (rawText || "").trim();
      if (text) {
        result = await callOpenAI(text, meta);
      } else {
        // a scan or photo saved as PDF has no text: draw its pages as a picture and let the AI read that
        let img;
        try { img = await pdfToPngBase64(buffer); } catch (e) {
          console.error("[ai] parse-file: could not draw the scanned PDF:", e?.message || e);
          throw new ApiError(422, "This PDF has no readable text and could not be turned into a picture on the server. Upload it as JPG/PNG instead.");
        }
        result = await callOpenAIVision(img.base64, "image/png", meta);
      }
    } else if (mimeType.startsWith("image/")) {
      result = await callOpenAIVision(fileBase64, mimeType, meta);
    } else {
      throw new ApiError(400, "Unsupported file type. Upload a PDF or image (JPG, PNG, WebP).");
    }
  } catch (err) {
    if (err instanceof ApiError) throw err;
    console.error("[ai] parse-file error:", err.stack || err.message);
    throw new ApiError(500, err.message || "AI file parsing failed");
  }

  return NextResponse.json(result.data);
});
