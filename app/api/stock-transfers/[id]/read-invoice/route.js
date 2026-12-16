import { NextResponse } from "next/server";
import { getDocumentProxy, extractText } from "unpdf";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, ApiError } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { callOpenAIInvoice, callOpenAIVisionInvoice, checkOpenAIKey } from "@/lib/aiParse";
import { getTransfer } from "@/lib/stockTransfer";
import { authorizeTransferBilling, mapTransferErrors } from "@/lib/stockTransferApi";
import { parseJsonArray } from "@/lib/helpers";
import { ensureCompanyAdditionalGstColumn } from "@/lib/companiesMigration";
import { pdfToPngBase64 } from "@/lib/pdfToImage";
import { normalizeInvoice, checkParty, matchInvoiceItems } from "@/lib/invoiceCheck";

const MAX_BYTES = 15 * 1024 * 1024;

// Billing uploads the invoice: read its number, date and lines, check it is addressed to the company the stock is going
// to (and issued by the sending company), and suggest the price of every item. Nothing is saved here; the file is stored
// when Billing completes the step. multipart/form-data with `file`.
export const POST = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  authorizeTransferBilling(user);
  const { id } = await params;
  const t = await mapTransferErrors(() => getTransfer({ guid: id, companyGuid: user.companyId }));
  if (t.side !== "from" || t.status !== "with_billing") throw new ApiError(409, "This transfer is not waiting for Billing.");

  if (!(await checkOpenAIKey())) throw new ApiError(503, "Reading invoices needs the OpenAI key (Settings → AI Settings). Fill the details by hand.");
  const form = await request.formData();
  const file = form.get("file");
  if (!file || typeof file.arrayBuffer !== "function") throw new ApiError(400, "No file uploaded");
  const buffer = Buffer.from(await file.arrayBuffer());
  if (buffer.length > MAX_BYTES) throw new ApiError(413, "File too large (max 15 MB)");

  const meta = { source: "stock-transfer-invoice", user };
  let raw;
  try {
    if (file.type === "application/pdf") {
      const pdf = await getDocumentProxy(new Uint8Array(buffer));
      const { text } = await extractText(pdf, { mergePages: true });
      if (String(text || "").trim()) {
        ({ data: raw } = await callOpenAIInvoice(String(text).trim(), meta));
      } else {
        // a scan or photo saved as PDF has no text: draw its pages as a picture and let the AI read that
        let img;
        try { img = await pdfToPngBase64(buffer); } catch (e) {
          console.error("[ai] stock-transfer invoice: could not draw the scanned PDF:", e?.message || e);
          throw new ApiError(422, "No text could be read from this PDF and it could not be turned into a picture on the server. Upload it as a JPG/PNG, or fill the details by hand.");
        }
        ({ data: raw } = await callOpenAIVisionInvoice(img.base64, "image/png", meta));
      }
    } else if (String(file.type).startsWith("image/")) {
      ({ data: raw } = await callOpenAIVisionInvoice(buffer.toString("base64"), file.type, meta));
    } else {
      throw new ApiError(400, "Upload a PDF or an image of the invoice.");
    }
  } catch (err) {
    if (err instanceof ApiError) throw err;
    console.error("[ai] stock-transfer invoice read failed:", err.stack || err.message);
    throw new ApiError(500, err.message || "The invoice could not be read.");
  }
  const invoice = normalizeInvoice(raw);

  await ensureCompanyAdditionalGstColumn();
  const [companies] = await mysqlPool.query("SELECT guid, name, gstNumber, additionalGstNumbers FROM companies WHERE isActive = 1");
  for (const c of companies) c.additionalGstNumbers = parseJsonArray(c.additionalGstNumbers);
  const to = companies.find((c) => c.guid === t.toCompanyGuid);
  const from = companies.find((c) => c.guid === t.fromCompanyGuid);

  // Addressed to the receiving company: the bill-to party; if that is a different one but the goods are shipped to the
  // receiving company, that is accepted too (and said so).
  let buyer = checkParty({ name: invoice.buyerName, gstin: invoice.buyerGstin }, to, companies);
  if (buyer.status !== "match" && (invoice.shipToName || invoice.shipToGstin)) {
    const ship = checkParty({ name: invoice.shipToName, gstin: invoice.shipToGstin }, to, companies);
    if (ship.status === "match") buyer = { ...ship, by: "ship-to", billTo: buyer.found };
  }
  const seller = checkParty({ name: invoice.sellerName, gstin: invoice.sellerGstin }, from, companies);

  return NextResponse.json({
    invoice,
    checks: {
      buyer, seller,
      expected: { buyer: { name: to?.name || t.toCompany, gstin: to?.gstNumber || null }, seller: { name: from?.name || t.fromCompany, gstin: from?.gstNumber || null } },
    },
    itemMatches: matchInvoiceItems(t.items.map((i) => ({ guid: i.guid, itemName: i.itemName, variantName: i.variantName, qty: i.qty })), invoice.items),
  });
});
