import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireCompany, requirePermission, authorizeMasterWrite, ApiError } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { ensureEcomOrderTables } from "@/lib/ecomMigration";
import { ALLOWED_MIME, MAX_UPLOAD_BYTES, saveUpload, enqueue, processUpload } from "@/lib/ecom/service";

// A file whose bytes do not match its declared type is refused, not just trusted by extension.
function sniff(buf, mime) {
  if (mime === "application/pdf") return buf.subarray(0, 5).toString() === "%PDF-";
  if (mime === "image/png") return buf.subarray(1, 4).toString() === "PNG";
  return buf[0] === 0xff && buf[1] === 0xd8;
}

export const POST = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  authorizeMasterWrite(user, "ecomUploads", { isCreate: true, denyMessage: "You do not have permission to upload label files." });
  await ensureEcomOrderTables();

  const form = await request.formData();
  const files = form.getAll("files").filter((f) => f && typeof f === "object" && typeof f.arrayBuffer === "function");
  if (!files.length) throw new ApiError(400, "Choose at least one file.");
  if (files.length > 20) throw new ApiError(400, "Upload at most 20 files at a time.");

  const actor = user.username || user.fullName || "user";
  const results = [];
  for (const f of files) {
    if (!ALLOWED_MIME[f.type]) { results.push({ error: `${f.name}: only PDF, PNG or JPG files are accepted` }); continue; }
    if (f.size > MAX_UPLOAD_BYTES) { results.push({ error: `${f.name}: larger than 15 MB` }); continue; }
    const buffer = Buffer.from(await f.arrayBuffer());
    if (!sniff(buffer, f.type)) { results.push({ error: `${f.name}: file content does not match its type` }); continue; }
    const guid = await saveUpload(user.companyId, { buffer, name: f.name, mime: f.type }, actor);
    enqueue(() => processUpload(guid));
    results.push({ guid, status: "pending", originalName: f.name, message: "Saved. Reading the file in the background…" });
  }
  return NextResponse.json({ results }, { status: 201 });
});

// scope: today | active (default; still inside its 48 hours) | expired | all | deleted
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requirePermission(user, "ecomUploads", "You do not have permission to view uploads.");
  await ensureEcomOrderTables();

  const { searchParams } = new URL(request.url);
  const scope = searchParams.get("scope") || "active";
  const live = "deletedAt IS NULL AND";
  const where = {
    today: `${live} DATE(uploadedAt) = CURDATE()`,
    active: `${live} fileStatus = 'active' AND NOW() < expiresAt`,
    expired: `${live} NOT (fileStatus = 'active' AND NOW() < expiresAt)`,
    all: "deletedAt IS NULL",
    deleted: "deletedAt IS NOT NULL",
  }[scope];
  if (!where) throw new ApiError(400, "Unknown scope.");
  const page = Math.max(1, Number(searchParams.get("page")) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(searchParams.get("pageSize")) || 20));

  const [files] = await mysqlPool.query(
    `SELECT guid, originalName, mime, sizeBytes, status, message, pagesTotal, pagesDone, awb, orderId, uploadedBy, uploadedAt, expiresAt, deletedAt, deletedBy,
            (SELECT COUNT(DISTINCT fo.orderGuid) FROM ecom_file_orders fo JOIN ecom_orders o ON o.guid = fo.orderGuid
              WHERE fo.uploadGuid = ecom_uploads.guid AND (ecom_uploads.deletedAt IS NOT NULL OR o.deletedAt IS NULL)) AS orderCount,
            (fileStatus = 'active' AND NOW() < expiresAt) AS available,
            GREATEST(0, TIMESTAMPDIFF(SECOND, NOW(), expiresAt)) AS remainingSeconds
     FROM ecom_uploads WHERE companyGuid = ? AND ${where}
     ORDER BY uploadedAt DESC LIMIT ? OFFSET ?`,
    [user.companyId, pageSize, (page - 1) * pageSize]
  );
  const [[{ total }]] = await mysqlPool.query(`SELECT COUNT(*) AS total FROM ecom_uploads WHERE companyGuid = ? AND ${where}`, [user.companyId]);
  const [[{ deletedCount }]] = await mysqlPool.query("SELECT COUNT(*) AS deletedCount FROM ecom_uploads WHERE companyGuid = ? AND deletedAt IS NOT NULL", [user.companyId]);
  return NextResponse.json({ data: files, total, page, pageSize, pages: Math.max(1, Math.ceil(total / pageSize)), deletedCount: Number(deletedCount) });
});
