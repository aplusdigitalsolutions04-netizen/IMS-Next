import { NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireCompany, requirePermission, authorizeMasterWrite, ApiError } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { ensureEcomStockOutTables } from "@/lib/ecomMigration";

// Reason master: why the product / quantity sent differs from what was ordered. Managed here,
// picked from a dropdown on the E-commerce Stock Out screen.
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requirePermission(user, "ecomReasons", "You do not have permission to view reasons.");
  await ensureEcomStockOutTables();

  const deleted = new URL(request.url).searchParams.get("deleted") === "1";
  const [rows] = await mysqlPool.query(
    `SELECT r.guid, r.name, r.isActive, r.sortOrder, r.createdAt, r.deletedAt, r.deletedBy,
            (SELECT COUNT(*) FROM ecom_order_items i WHERE i.reasonGuid = r.guid) AS usedCount
     FROM ecom_reasons r WHERE r.companyGuid = ? AND r.deletedAt IS ${deleted ? "NOT " : ""}NULL ORDER BY r.sortOrder ASC, r.name ASC`,
    [user.companyId]
  );
  const [[{ deletedCount }]] = await mysqlPool.query("SELECT COUNT(*) AS deletedCount FROM ecom_reasons WHERE companyGuid = ? AND deletedAt IS NOT NULL", [user.companyId]);
  return NextResponse.json({ data: rows, deletedCount: Number(deletedCount), message: "Success" });
});

export const POST = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  authorizeMasterWrite(user, "ecomReasons", { isCreate: true, denyMessage: "You do not have permission to add reasons." });
  await ensureEcomStockOutTables();

  const { name } = await parseJsonBody(request);
  const trimmed = String(name || "").trim();
  if (!trimmed) throw new ApiError(400, "Reason is required.");
  if (trimmed.length > 150) throw new ApiError(400, "Reason can be at most 150 characters.");

  const [dup] = await mysqlPool.query("SELECT guid, deletedAt FROM ecom_reasons WHERE companyGuid = ? AND LOWER(name) = LOWER(?)", [user.companyId, trimmed]);
  // A deleted reason with the same name is simply brought back (the name is unique).
  if (dup.length && dup[0].deletedAt) {
    await mysqlPool.query("UPDATE ecom_reasons SET deletedAt = NULL, deletedBy = NULL, isActive = 1 WHERE guid = ?", [dup[0].guid]);
    return NextResponse.json({ message: "Reason restored", guid: dup[0].guid }, { status: 200 });
  }
  if (dup.length) throw new ApiError(400, `"${trimmed}" already exists.`);
  const [[{ maxSort }]] = await mysqlPool.query("SELECT COALESCE(MAX(sortOrder), 0) AS maxSort FROM ecom_reasons WHERE companyGuid = ?", [user.companyId]);
  const guid = randomUUID();
  await mysqlPool.query(
    "INSERT INTO ecom_reasons (guid, companyGuid, name, sortOrder, createdBy) VALUES (?,?,?,?,?)",
    [guid, user.companyId, trimmed, maxSort + 1, user.username || user.fullName || null]
  );
  return NextResponse.json({ message: "Reason added", guid }, { status: 201 });
});
