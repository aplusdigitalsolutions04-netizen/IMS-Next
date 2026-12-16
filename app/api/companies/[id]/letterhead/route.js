import { NextResponse } from "next/server";
import { authenticateRequest, authorizeMasterWrite, ApiError } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { ensureQuotationTables, getAsset, saveAsset, deleteAsset, toApiError } from "@/lib/quotations";
import { mysqlPool } from "@/lib/db";
import { logAudit } from "@/lib/auditTrail";

// The company's one full letterhead (PDF / PNG / JPG). Used by the Quotation, the Warranty certificate and the Challan, so it is
// not tied to the Quotations feature switch. Every company has its own.
//   GET            -> { has, mime, bytes, top, bottom }  (points)
//   GET ?file=1    -> the file itself (for the preview)
//   PUT { dataUrl }            -> upload / replace (Admin); the empty space top / bottom is measured again
//   PUT { top, bottom }        -> change the two spaces (Admin)
//   DELETE                     -> remove (Admin)
// the company in the URL: the person must be allowed to edit companies and the company must exist
async function target(user, params) {
  authorizeMasterWrite(user, "companyMaster", { isCreate: false, denyMessage: "You do not have permission to edit companies." });
  const { id } = await params;
  const [rows] = await mysqlPool.query("SELECT guid FROM companies WHERE guid = ?", [id]);
  if (!rows.length) throw new ApiError(404, "Company not found.");
  return id;
}

async function meta(companyGuid) {
  await ensureQuotationTables();
  const [[a]] = await mysqlPool.query("SELECT mime, LENGTH(data) AS bytes FROM quotation_assets WHERE companyGuid = ? AND kind = 'letterhead'", [companyGuid]);
  const [[s]] = await mysqlPool.query("SELECT letterheadTop, letterheadBottom FROM quotation_settings WHERE companyGuid = ?", [companyGuid]);
  return { has: !!a, mime: a?.mime || null, bytes: a ? Number(a.bytes) : 0, top: s?.letterheadTop ?? null, bottom: s?.letterheadBottom ?? null };
}

export const GET = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  const companyGuid = await target(user, params);
  if (new URL(request.url).searchParams.get("file")) {
    const a = await getAsset(companyGuid, "letterhead");
    if (!a) return NextResponse.json({ message: "Not found" }, { status: 404 });
    return new NextResponse(a.data, { headers: { "Content-Type": a.mime, "Cache-Control": "private, no-store" } });
  }
  return NextResponse.json(await meta(companyGuid));
});

export const PUT = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  const companyGuid = await target(user, params);
  const body = await parseJsonBody(request);
  try {
    await ensureQuotationTables();
    if (body.dataUrl) {
      await saveAsset(companyGuid, "letterhead", body.dataUrl, user.username || "Admin");
      await logAudit(request, user, { action: "Letterhead changed", entityType: "setting", entityName: "Company letterhead", summary: "The full company letterhead was replaced" });
    } else {
      const pt = (v, label) => { if (v === "" || v === null || v === undefined) return null; const n = Number(v); if (!Number.isFinite(n) || n < 0 || n > 400) throw Object.assign(new Error(`${label} must be from 0 to 400 points.`), { status: 400 }); return Math.round(n); };
      const [[a]] = await mysqlPool.query("SELECT 1 AS x FROM quotation_assets WHERE companyGuid = ? AND kind = 'letterhead'", [companyGuid]);
      if (!a) return NextResponse.json({ message: "Upload the letterhead first." }, { status: 400 });
      await mysqlPool.query("UPDATE quotation_settings SET letterheadTop = ?, letterheadBottom = ? WHERE companyGuid = ?", [pt(body.top, "Space at the top"), pt(body.bottom, "Space at the bottom"), companyGuid]);
    }
    return NextResponse.json(await meta(companyGuid));
  } catch (err) { throw toApiError(err); }
});

export const DELETE = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  const companyGuid = await target(user, params);
  try {
    await deleteAsset(companyGuid, "letterhead");
    await logAudit(request, user, { action: "Letterhead removed", entityType: "setting", entityName: "Company letterhead", summary: "The full company letterhead was removed" });
    return NextResponse.json(await meta(companyGuid));
  } catch (err) { throw toApiError(err); }
});
