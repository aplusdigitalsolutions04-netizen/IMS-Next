import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireCompany, authorizeMasterWrite, authorizeMasterDelete, ApiError } from "@/lib/auth";
import { logUserActivity } from "@/lib/helpers";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { ensureInstallerTables, getInstallerColumns, cleanInstaller, assertNotDuplicate } from "@/lib/installerMaster";

export const PUT = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  authorizeMasterWrite(user, "clientMaster", { isCreate: false, denyMessage: "You do not have permission to edit installers." });
  await ensureInstallerTables();
  const { id } = await params;
  const d = cleanInstaller(await parseJsonBody(request), await getInstallerColumns(user.companyId));
  await assertNotDuplicate(user.companyId, d, id);
  const [result] = await mysqlPool.query(
    "UPDATE installer_master SET state=?, city=?, name=?, companyName=?, address=?, phone=?, pincode=?, department=?, fees=?, assignments=?, customValues=? WHERE guid=? AND companyGuid=? AND isActive=1",
    [d.state, d.city, d.name, d.companyName, d.address, d.phone, d.pincode, d.department, d.fees, d.assignments, d.customValues, id, user.companyId]
  );
  if (!result.affectedRows) throw new ApiError(404, "Installer not found.");
  await logUserActivity(mysqlPool, user, "Update Installer", [{ field: "name", newValue: d.name }], request.headers.get("x-forwarded-for") || null);
  return NextResponse.json({ message: "Installer updated" });
});

export const DELETE = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  authorizeMasterDelete(user, "clientMaster", "You do not have permission to delete installers.");
  await ensureInstallerTables();
  const { id } = await params;
  const [[row]] = await mysqlPool.query("SELECT name FROM installer_master WHERE guid=? AND companyGuid=?", [id, user.companyId]);
  await mysqlPool.query("UPDATE installer_master SET isActive=0 WHERE guid=? AND companyGuid=?", [id, user.companyId]);
  await logUserActivity(mysqlPool, user, "Delete Installer", [{ field: "name", oldValue: row?.name || id, newValue: "Deleted" }], request.headers.get("x-forwarded-for") || null);
  return NextResponse.json({ message: "Installer deleted" });
});
