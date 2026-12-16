import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireCompany, authorizeMasterWrite, authorizeMasterDelete, ApiError } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { ensureCarrierStatuses } from "@/lib/ecom/carrierStatus";

export const PUT = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  authorizeMasterWrite(user, "ecomCarrierStatus", { isCreate: false, denyMessage: "You do not have permission to edit return tracking statuses." });
  await ensureCarrierStatuses(user.companyId);
  const { id } = await params;

  const [[cur]] = await mysqlPool.query("SELECT * FROM ecom_return_statuses WHERE guid = ? AND companyGuid = ?", [id, user.companyId]);
  if (!cur) throw new ApiError(404, "Status not found.");
  const body = await parseJsonBody(request);
  const sets = [];
  const vals = [];
  if (body.name !== undefined) {
    const name = String(body.name).trim();
    if (!name) throw new ApiError(400, "Status name cannot be empty.");
    if (name.length > 100) throw new ApiError(400, "Status name can be at most 100 characters.");
    const [dup] = await mysqlPool.query("SELECT guid FROM ecom_return_statuses WHERE companyGuid = ? AND LOWER(name) = LOWER(?) AND guid <> ?", [user.companyId, name, id]);
    if (dup.length) throw new ApiError(400, `"${name}" already exists.`);
    sets.push("name = ?"); vals.push(name);
  }
  if (body.isActive !== undefined) { sets.push("isActive = ?"); vals.push(body.isActive ? 1 : 0); }
  if (!sets.length) return NextResponse.json({ message: "Nothing to update" });
  await mysqlPool.query(`UPDATE ecom_return_statuses SET ${sets.join(", ")} WHERE guid = ? AND companyGuid = ?`, [...vals, id, user.companyId]);
  return NextResponse.json({ message: "Status updated" });
});

// Soft delete (restore from the Deleted view). Returns that already have a deleted status keep showing its name.
export const DELETE = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  authorizeMasterDelete(user, "ecomCarrierStatus", "You do not have permission to delete return tracking statuses.");
  await ensureCarrierStatuses(user.companyId);
  const { id } = await params;

  const [[cur]] = await mysqlPool.query("SELECT guid, isSystem, deletedAt FROM ecom_return_statuses WHERE guid = ? AND companyGuid = ?", [id, user.companyId]);
  if (!cur) throw new ApiError(404, "Status not found.");
  if (cur.deletedAt) throw new ApiError(409, "This status is already deleted.");
  await mysqlPool.query("UPDATE ecom_return_statuses SET deletedAt = NOW(), deletedBy = ? WHERE guid = ?", [user.username || user.fullName || "user", id]);
  return NextResponse.json({ message: "Status deleted" });
});
