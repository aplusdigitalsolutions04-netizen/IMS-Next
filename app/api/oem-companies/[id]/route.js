import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireCompany, authorizeMasterWrite, authorizeMasterDelete, ApiError } from "@/lib/auth";
import { logUserActivity } from "@/lib/helpers";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { ensureOemCompanyTable, cleanCompanyName } from "@/lib/oemMasterMigration";

// PUT { name } -> renames the company; every OEM of that company follows the new name
export const PUT = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  authorizeMasterWrite(user, "clientMaster", { isCreate: false, denyMessage: "You do not have permission to edit OEM companies." });
  await ensureOemCompanyTable();
  const { id } = await params;
  const name = cleanCompanyName((await parseJsonBody(request)).name);
  const [[row]] = await mysqlPool.query("SELECT name FROM oem_company_master WHERE guid = ? AND companyGuid = ? AND isActive = 1", [id, user.companyId]);
  if (!row) throw new ApiError(404, "Company not found.");
  if (row.name === name) return NextResponse.json({ message: "No change" });
  const [[clash]] = await mysqlPool.query("SELECT guid FROM oem_company_master WHERE companyGuid = ? AND name = ? AND guid <> ? AND isActive = 1", [user.companyId, name, id]);
  if (clash) throw new ApiError(400, "A company with this name already exists.");
  const conn = await mysqlPool.getConnection();
  try {
    await conn.beginTransaction();
    await conn.query("UPDATE oem_company_master SET name = ? WHERE guid = ?", [name, id]);
    await conn.query("UPDATE oem_master SET company = ? WHERE companyGuid = ? AND company = ?", [name, user.companyId, row.name]);
    await conn.commit();
  } catch (err) {
    await conn.rollback();
    if (err.code === "ER_DUP_ENTRY") throw new ApiError(400, "A company with this name already exists.");
    throw err;
  } finally {
    conn.release();
  }
  await logUserActivity(mysqlPool, user, "Update OEM Company", [{ field: "name", oldValue: row.name, newValue: name }], request.headers.get("x-forwarded-for") || null);
  return NextResponse.json({ message: "Company updated" });
});

// DELETE -> removes a company nobody uses any more
export const DELETE = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  authorizeMasterDelete(user, "clientMaster", "You do not have permission to delete OEM companies.");
  await ensureOemCompanyTable();
  const { id } = await params;
  const [[row]] = await mysqlPool.query("SELECT name FROM oem_company_master WHERE guid = ? AND companyGuid = ? AND isActive = 1", [id, user.companyId]);
  if (!row) throw new ApiError(404, "Company not found.");
  const [[used]] = await mysqlPool.query("SELECT COUNT(*) AS n FROM oem_master WHERE companyGuid = ? AND isActive = 1 AND company = ?", [user.companyId, row.name]);
  if (used.n > 0) throw new ApiError(400, `${used.n} OEM${used.n === 1 ? " uses" : "s use"} this company. Change or delete them first.`);
  await mysqlPool.query("UPDATE oem_company_master SET isActive = 0 WHERE guid = ?", [id]);
  await logUserActivity(mysqlPool, user, "Delete OEM Company", [{ field: "name", oldValue: row.name, newValue: "Deleted" }], request.headers.get("x-forwarded-for") || null);
  return NextResponse.json({ message: "Company deleted" });
});
