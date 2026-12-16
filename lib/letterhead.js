import { mysqlPool } from "@/lib/db";
import { ensureQuotationTables, getAsset } from "@/lib/quotations";

// The company's ONE full letterhead (uploaded once in Quotations > Settings or Warranty > Letterhead, used by the Quotation,
// the Warranty certificate and the Challan). Stored per company. Returns null when the company has none.
//   { mime, data, png, top, bottom }  top / bottom = empty space (points, A4 = 595 x 842) that the document text must leave free.
export async function getCompanyLetterhead(companyGuid) {
  const file = await getAsset(companyGuid, "letterhead");
  if (!file) return null;
  const [[row]] = await mysqlPool.query("SELECT letterheadTop, letterheadBottom FROM quotation_settings WHERE companyGuid = ?", [companyGuid]);
  const img = file.mime === "application/pdf" ? await getAsset(companyGuid, "letterheadImg") : file;
  const num = (v, d) => (v === null || v === undefined || !Number.isFinite(Number(v)) ? d : Number(v));
  return { mime: file.mime, data: file.data, png: img ? { mime: img.mime, data: img.data } : null, top: num(row?.letterheadTop, 130), bottom: num(row?.letterheadBottom, 90) };
}

export { ensureQuotationTables };
