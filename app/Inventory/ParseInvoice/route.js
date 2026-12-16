import { NextResponse } from "next/server";
import { getDocumentProxy, extractText } from "unpdf";
import * as XLSX from "xlsx";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireAuth, ApiError } from "@/lib/auth";
import { authorizeInventory } from "@/lib/inventoryAuth";
import { withErrorHandling } from "@/lib/apiResponse";
import { callOpenAIInvoice, callOpenAIVisionInvoice, checkOpenAIKey } from "@/lib/aiParse";
import { pdfToPngBase64 } from "@/lib/pdfToImage";
import { normalizeInvoice, checkParty } from "@/lib/invoiceCheck";
import { parseJsonArray } from "@/lib/helpers";
import { ensureCompanyAdditionalGstColumn } from "@/lib/companiesMigration";

const MAX_BYTES = 15 * 1024 * 1024;

// Stock In "Auto-Fill from Invoice": reads the vendor's invoice (PDF, Excel or a photo) with the same AI reader the C-S
// Transfer billing step uses, then
//   - finds the Vendor among the company's vendors by name,
//   - takes the invoice number and date,
//   - matches every invoice line with an Item Master variant by name; the lines that match become Stock In rows
//     (the item's own unit, the invoice quantity and rate). Lines that match nothing are listed, never guessed.
// Nothing is saved here: the page shows what was found and the person confirms. multipart/form-data with `invoice`.

const STOP = new Set(["pvt", "ltd", "private", "limited", "llp", "co", "company", "and", "the", "traders", "enterprises", "enterprise"]);
const words = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").split(" ").filter((w) => w.length > 0);
const nameKey = (s) => words(s).filter((w) => !STOP.has(w)).join(" ");

// { vendor } when exactly one fits; { candidates } when several look alike; {} when none does
function matchVendor(vendors, sellerName) {
  const key = nameKey(sellerName);
  if (!key) return {};
  const hits = vendors.filter((v) => {
    const k = nameKey(v.vendorFirmName);
    return k && (k === key || k.includes(key) || key.includes(k));
  });
  const exact = hits.filter((v) => nameKey(v.vendorFirmName) === key);
  if (exact.length === 1) return { vendor: exact[0] };
  if (hits.length === 1) return { vendor: hits[0] };
  return hits.length > 1 ? { candidates: hits.slice(0, 5).map((v) => v.vendorFirmName) } : {};
}

const tokens = (s) => [...new Set(words(s).filter((w) => w.length > 1))];
function score(candidate, line) {
  const a = candidate.tokens;
  const b = tokens(line);
  if (!a.length || !b.length) return 0;
  const bs = new Set(b);
  const inter = a.filter((t) => bs.has(t)).length;
  if (!inter) return 0;
  const coverage = inter / a.length;           // how much of the Item Master name the invoice line contains
  const precision = inter / b.length;          // how much of the invoice line is that name
  return coverage * 0.7 + precision * 0.3;
}

function matchItems(variants, lines) {
  const matched = [];
  const unmatched = [];
  for (const line of lines) {
    const ranked = variants
      .map((v) => ({ v, s: score(v, line.description) }))
      .filter((r) => r.s >= 0.6)
      .sort((x, y) => y.s - x.s);
    const best = ranked[0];
    const clear = best && (ranked.length === 1 || ranked[1].s < best.s - 0.05);
    if (!clear || !best.v.unitId) { unmatched.push(line.description); continue; }
    matched.push({
      itemVariantId: best.v.itemVariantId,
      unitId: best.v.unitId,
      unitName: best.v.unitName || "",
      variantPackBarcodeId: null,
      barcode: "",
      itemName: best.v.itemName,
      variantCode: best.v.variantName,
      qty: line.quantity && line.quantity > 0 ? line.quantity : 1,
      defaultPcsQty: Number(best.v.baseUnitQty) || 1,
      rate: line.unitPrice && line.unitPrice > 0 ? line.unitPrice : Number(best.v.lastPurchaseRate || 0),
      invoiceText: line.description,
    });
  }
  return { matched, unmatched };
}

export const POST = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  authorizeInventory(user, "POST");
  requireAuth(user);

  const form = await request.formData();
  const file = form.get("invoice");
  if (!file || typeof file.arrayBuffer !== "function") throw new ApiError(400, "No file uploaded");
  const buffer = Buffer.from(await file.arrayBuffer());
  if (buffer.length > MAX_BYTES) throw new ApiError(413, "File too large (max 15 MB)");
  if (!(await checkOpenAIKey())) {
    throw new ApiError(503, "Reading invoices needs the OpenAI key (Settings → AI Settings). Fill the details by hand.");
  }

  const name = String(file.name || "").toLowerCase();
  const type = String(file.type || "");
  const isPdf = type === "application/pdf" || name.endsWith(".pdf");
  const isExcel = /\.(xlsx|xls)$/.test(name) || /spreadsheet|excel/.test(type);
  const isImage = type.startsWith("image/") || /\.(jpe?g|png)$/.test(name);

  const meta = { source: "stock-in-invoice", user };
  let raw;
  try {
    if (isPdf) {
      const pdf = await getDocumentProxy(new Uint8Array(buffer));
      const { text } = await extractText(pdf, { mergePages: true });
      if (String(text || "").trim()) {
        ({ data: raw } = await callOpenAIInvoice(String(text).trim().slice(0, 40000), meta));
      } else {
        // a scan or photo saved as PDF has no text: draw its pages as a picture and let the AI read that
        let img;
        try { img = await pdfToPngBase64(buffer); } catch (e) {
          console.error("[ai] stock-in invoice: could not draw the scanned PDF:", e?.message || e);
          throw new ApiError(422, "No text could be read from this PDF and it could not be turned into a picture on the server. Upload it as a JPG/PNG, or fill the details by hand.");
        }
        ({ data: raw } = await callOpenAIVisionInvoice(img.base64, "image/png", meta));
      }
    } else if (isExcel) {
      const wb = XLSX.read(buffer, { type: "buffer" });
      const text = wb.SheetNames.map((n) => `Sheet: ${n}\n${XLSX.utils.sheet_to_csv(wb.Sheets[n], { blankrows: false })}`).join("\n\n").trim();
      if (!text) throw new ApiError(422, "The Excel file is empty.");
      ({ data: raw } = await callOpenAIInvoice(text.slice(0, 40000), meta));
    } else if (isImage) {
      ({ data: raw } = await callOpenAIVisionInvoice(buffer.toString("base64"), type || "image/jpeg", meta));
    } else {
      throw new ApiError(400, "Upload a PDF, an Excel file or a photo of the invoice.");
    }
  } catch (err) {
    if (err instanceof ApiError) throw err;
    console.error("[ai] stock-in invoice read failed:", err.stack || err.message);
    throw new ApiError(500, err.message || "The invoice could not be read.");
  }
  const invoice = normalizeInvoice(raw);

  const [vendors] = await mysqlPool.query("SELECT vendorId, vendorFirmName FROM inventoryvendor WHERE isDeleted = 0 AND companyGuid = ?", [user.companyId]);
  // Is the invoice issued by one of OUR OWN companies (a sales invoice)? Then the "seller" is not a vendor at all.
  await ensureCompanyAdditionalGstColumn();
  const [companies] = await mysqlPool.query("SELECT guid, name, gstNumber, additionalGstNumbers FROM companies WHERE isActive = 1");
  for (const c of companies) c.additionalGstNumbers = parseJsonArray(c.additionalGstNumbers);
  const own = companies.find((c) => c.guid === user.companyId);
  let sellerIsOwn = false;
  let sellerOwnName = null;
  if (own && (invoice.sellerName || invoice.sellerGstin)) {
    const chk = checkParty({ name: invoice.sellerName, gstin: invoice.sellerGstin }, own, companies);
    if (chk.status === "match") { sellerIsOwn = true; sellerOwnName = own.name; }
    else if (chk.other) { sellerIsOwn = true; sellerOwnName = chk.other; }
  }
  const { vendor, candidates: vendorCandidates } = sellerIsOwn ? {} : matchVendor(vendors, invoice.sellerName);

  const [rows] = await mysqlPool.query(
    `SELECT v.itemVariantId, v.variantName, i.itemName, i.itemCode, i.unitId, u.unitName, u.baseUnitQty,
            IFNULL(s.lastPurchaseRate, 0) AS lastPurchaseRate
     FROM inventoryitemvariant v
     JOIN inventoryitemmaster i ON v.itemId = i.itemId
     LEFT JOIN inventoryunitmaster u ON i.unitId = u.unitId
     LEFT JOIN inventoryvariantstock s ON v.itemVariantId = s.itemVariantId
     WHERE v.isDeleted = 0 AND i.isDeleted = 0 AND v.companyGuid = ?`,
    [user.companyId]
  );
  const variants = rows.map((r) => ({ ...r, tokens: tokens(`${r.itemName} ${r.variantName}`) }));
  const { matched, unmatched } = matchItems(variants, invoice.items);

  return NextResponse.json({
    message: "Success",
    data: {
      invoiceNo: invoice.invoiceNumber || "",
      invoiceDate: invoice.invoiceDate || "",
      vendorId: vendor ? vendor.vendorId : null,
      vendorName: vendor ? vendor.vendorFirmName : null,
      sellerName: invoice.sellerName || null,
      vendorCandidates: vendorCandidates || [],
      sellerIsOwn,
      sellerOwnName,
      items: matched,
      unmatched,
      lineCount: invoice.items.length,
    },
  });
});
