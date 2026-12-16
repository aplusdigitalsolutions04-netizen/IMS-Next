import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireCompany, authorizeMasterWrite, authorizeMasterDelete, ApiError } from "@/lib/auth";
import { logUserActivity } from "@/lib/helpers";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { ensureOemTable, cleanOem } from "@/lib/oemMasterMigration";

export const PUT = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  authorizeMasterWrite(user, "clientMaster", { isCreate: false, denyMessage: "You do not have permission to edit OEMs." });
  await ensureOemTable();
  const { id } = await params;
  const d = cleanOem(await parseJsonBody(request));
  const [result] = await mysqlPool.query(
    "UPDATE oem_master SET company=?, contactPerson=?, mobile=?, category=?, categories=?, tags=?, remark=?, gemActive=? WHERE guid=? AND companyGuid=? AND isActive=1",
    [d.company, d.contactPerson, d.mobile, d.category, d.categories, d.tags, d.remark, d.gemActive, id, user.companyId]
  );
  if (!result.affectedRows) throw new ApiError(404, "OEM not found.");
  await logUserActivity(mysqlPool, user, "Update OEM", [{ field: "company", newValue: d.company }], request.headers.get("x-forwarded-for") || null);
  return NextResponse.json({ message: "OEM updated" });
});

export const DELETE = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  authorizeMasterDelete(user, "clientMaster", "You do not have permission to delete OEMs.");
  await ensureOemTable();
  const { id } = await params;
  const [[row]] = await mysqlPool.query("SELECT company FROM oem_master WHERE guid=? AND companyGuid=?", [id, user.companyId]);
  await mysqlPool.query("UPDATE oem_master SET isActive=0 WHERE guid=? AND companyGuid=?", [id, user.companyId]);
  await logUserActivity(mysqlPool, user, "Delete OEM", [{ field: "company", oldValue: row?.company || id, newValue: "Deleted" }], request.headers.get("x-forwarded-for") || null);
  return NextResponse.json({ message: "OEM deleted" });
});
