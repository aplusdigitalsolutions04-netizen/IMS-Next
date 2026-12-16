import { mysqlPool } from "@/lib/db";
import { saveBufferToDrive, deleteUploadedFile, getCompanyName } from "@/lib/upload";
import { renderChallanPdfLib } from "@/lib/challanPdfLib";
import { getCompanyLetterhead } from "@/lib/letterhead";

// Renders the challan to an A4 PDF with pdf-lib (pure JavaScript: no Chrome, no native library, works on a plain shared host).
export async function renderChallanPdf(data, companyGuid) {
  // the company's full letterhead (Company Master) is the page background when there is one
  const lh = companyGuid ? await getCompanyLetterhead(companyGuid).catch(() => null) : null;
  return renderChallanPdfLib(data, lh);
}

// Files the saved challan under the order's Challan document (Order Processing / Billing > Documents), replacing the
// previous generated copy of the same challan. Returns the stored filename.
export async function fileChallanAsDocument({ data, companyGuid, orderGuid, previousFilename }) {
  const pdf = await renderChallanPdf(data, companyGuid);
  const safeNo = String(data.challanNo || "challan").replace(/[^\w.\-]+/g, "-");
  const stored = `${Date.now()}-${Math.round(Math.random() * 1e9)}-Challan-${safeNo}.pdf`;
  const companyName = await getCompanyName(companyGuid);
  await saveBufferToDrive(pdf, stored, "application/pdf", "challan", companyName);

  // the document list hangs off the order's items — attach to the first one
  const [items] = await mysqlPool.query("SELECT guid FROM order_items WHERE orderGuid = ? AND companyGuid = ? ORDER BY guid ASC LIMIT 1", [orderGuid, companyGuid]);
  if (items.length) {
    if (previousFilename) await mysqlPool.query("DELETE FROM orderdocuments WHERE filename = ? AND companyGuid = ?", [previousFilename, companyGuid]);
    await mysqlPool.query("INSERT INTO orderdocuments (guid, companyGuid, dispatchGuid, docType, filename) VALUES (UUID(),?,?,?,?)", [companyGuid, items[0].guid, "challan", stored]);
  }
  if (previousFilename) await deleteUploadedFile(previousFilename);
  return stored;
}
