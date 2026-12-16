import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireCompany, authorizeMasterWrite, authorizeMasterDelete, ApiError } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { ensureEcomStockOutTables } from "@/lib/ecomMigration";

export const PUT = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  authorizeMasterWrite(user, "ecomReasons", { isCreate: false, denyMessage: "You do not have permission to edit reasons." });
  await ensureEcomStockOutTables();
  const { id } = await params;

  const [[cur]] = await mysqlPool.query("SELECT * FROM ecom_reasons WHERE guid = ? AND companyGuid = ?", [id, user.companyId]);
  if (!cur) throw new ApiError(404, "Reason not found.");
  const body = await parseJsonBody(request);
  const sets = [];
  const vals = [];
  if (body.name !== undefined) {
    const name = String(body.name).trim();
    if (!name) throw new ApiError(400, "Reason cannot be empty.");
    if (name.length > 150) throw new ApiError(400, "Reason can be at most 150 characters.");
    const [dup] = await mysqlPool.query("SELECT guid FROM ecom_reasons WHERE companyGuid = ? AND LOWER(name) = LOWER(?) AND guid <> ?", [user.companyId, name, id]);
    if (dup.length) throw new ApiError(400, `"${name}" already exists.`);
    sets.push("name = ?"); vals.push(name);
  }
  if (body.isActive !== undefined) { sets.push("isActive = ?"); vals.push(body.isActive ? 1 : 0); }
  if (!sets.length) return NextResponse.json({ message: "Nothing to update" });
  await mysqlPool.query(`UPDATE ecom_reasons SET ${sets.join(", ")} WHERE guid = ? AND companyGuid = ?`, [...vals, id, user.companyId]);
  return NextResponse.json({ message: "Reason updated" });
});

// Soft delete: hidden from the list and the Stock Out dropdown; orders that used it keep showing its name.
export const DELETE = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  authorizeMasterDelete(user, "ecomReasons", "You do not have permission to delete reasons.");
  await ensureEcomStockOutTables();
  const { id } = await params;

  const [[cur]] = await mysqlPool.query("SELECT guid, deletedAt FROM ecom_reasons WHERE guid = ? AND companyGuid = ?", [id, user.companyId]);
  if (!cur) throw new ApiError(404, "Reason not found.");
  if (cur.deletedAt) throw new ApiError(409, "This reason is already deleted.");
  await mysqlPool.query("UPDATE ecom_reasons SET deletedAt = NOW(), deletedBy = ? WHERE guid = ?", [user.username || user.fullName || "user", id]);
  return NextResponse.json({ message: "Reason deleted" });
});
