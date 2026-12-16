import { NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireCompany, requirePermission, authorizeMasterWrite, ApiError } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { ensureCarrierStatuses, codeFromName } from "@/lib/ecom/carrierStatus";

// Return tracking status master (where the parcel of a return is). ?deleted=1 lists the soft-deleted ones.
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requirePermission(user, "ecomCarrierStatus", "You do not have permission to view return tracking statuses.");
  await ensureCarrierStatuses(user.companyId);

  const deleted = new URL(request.url).searchParams.get("deleted") === "1";
  const [rows] = await mysqlPool.query(
    `SELECT s.guid, s.code, s.name, s.isActive, s.isSystem, s.sortOrder, s.createdAt, s.deletedAt, s.deletedBy,
            (SELECT COUNT(*) FROM ecom_returns r WHERE r.companyGuid = s.companyGuid AND r.carrierStatus = s.code AND r.deletedAt IS NULL) AS usedCount
     FROM ecom_return_statuses s WHERE s.companyGuid = ? AND s.deletedAt IS ${deleted ? "NOT " : ""}NULL ORDER BY s.sortOrder ASC, s.name ASC`,
    [user.companyId]
  );
  const [[{ deletedCount }]] = await mysqlPool.query("SELECT COUNT(*) AS deletedCount FROM ecom_return_statuses WHERE companyGuid = ? AND deletedAt IS NOT NULL", [user.companyId]);
  return NextResponse.json({ data: rows, deletedCount: Number(deletedCount), message: "Success" });
});

export const POST = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  authorizeMasterWrite(user, "ecomCarrierStatus", { isCreate: true, denyMessage: "You do not have permission to add return tracking statuses." });
  await ensureCarrierStatuses(user.companyId);

  const { name } = await parseJsonBody(request);
  const trimmed = String(name || "").trim();
  if (!trimmed) throw new ApiError(400, "Status name is required.");
  if (trimmed.length > 100) throw new ApiError(400, "Status name can be at most 100 characters.");

  const [dup] = await mysqlPool.query("SELECT guid, deletedAt FROM ecom_return_statuses WHERE companyGuid = ? AND LOWER(name) = LOWER(?)", [user.companyId, trimmed]);
  // A deleted status with the same name is simply brought back (the name is unique).
  if (dup.length && dup[0].deletedAt) {
    await mysqlPool.query("UPDATE ecom_return_statuses SET deletedAt = NULL, deletedBy = NULL, isActive = 1 WHERE guid = ?", [dup[0].guid]);
    return NextResponse.json({ message: "Status restored", guid: dup[0].guid });
  }
  if (dup.length) throw new ApiError(400, `"${trimmed}" already exists.`);

  // The code is what a return stores; keep it unique inside the company.
  let code = codeFromName(trimmed);
  const [taken] = await mysqlPool.query("SELECT code FROM ecom_return_statuses WHERE companyGuid = ? AND code LIKE ?", [user.companyId, `${code}%`]);
  if (taken.some((t) => t.code === code)) code = `${code}_${taken.length + 1}`;

  const [[{ maxSort }]] = await mysqlPool.query("SELECT COALESCE(MAX(sortOrder), 0) AS maxSort FROM ecom_return_statuses WHERE companyGuid = ?", [user.companyId]);
  const guid = randomUUID();
  await mysqlPool.query(
    "INSERT INTO ecom_return_statuses (guid, companyGuid, code, name, sortOrder, createdBy) VALUES (?,?,?,?,?,?)",
    [guid, user.companyId, code, trimmed, maxSort + 1, user.username || user.fullName || null]
  );
  return NextResponse.json({ message: "Status added", guid }, { status: 201 });
});
