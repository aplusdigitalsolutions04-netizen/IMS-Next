import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireCompany, authorizeMasterWrite, authorizeMasterDelete, ApiError } from "@/lib/auth";
import { logUserActivity } from "@/lib/helpers";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { ensureInstallerTables, cleanOptions } from "@/lib/installerMaster";

// Rename a column (and change a dropdown's options). The type cannot change once the column has data.
export const PUT = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  authorizeMasterWrite(user, "clientMaster", { isCreate: false, denyMessage: "You do not have permission to edit installer columns." });
  await ensureInstallerTables();
  const { id } = await params;
  const body = await parseJsonBody(request);
  const [[col]] = await mysqlPool.query("SELECT label, type FROM installer_columns WHERE guid = ? AND companyGuid = ? AND isActive = 1", [id, user.companyId]);
  if (!col) throw new ApiError(404, "Column not found.");
  const label = String(body.label || "").trim().slice(0, 100);
  if (!label) throw new ApiError(400, "Column name is required.");
  const [dupe] = await mysqlPool.query("SELECT guid FROM installer_columns WHERE companyGuid = ? AND LOWER(label) = LOWER(?) AND isActive = 1 AND guid <> ?", [user.companyId, label, id]);
  if (dupe.length) throw new ApiError(400, `A column named "${label}" already exists.`);
  let options = null;
  if (col.type === "dropdown") {
    options = cleanOptions(body.options);
    if (!options.length) throw new ApiError(400, "Add at least one option for a dropdown column.");
  }
  await mysqlPool.query("UPDATE installer_columns SET label = ?, options = ? WHERE guid = ? AND companyGuid = ?", [label, options ? JSON.stringify(options) : null, id, user.companyId]);
  await logUserActivity(mysqlPool, user, "Update Installer Column", [{ field: "column", oldValue: col.label, newValue: label }], request.headers.get("x-forwarded-for") || null);
  return NextResponse.json({ message: "Column updated" });
});

// The column is hidden; the values already saved on installers are kept in case it is needed again.
export const DELETE = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  authorizeMasterDelete(user, "clientMaster", "You do not have permission to delete installer columns.");
  await ensureInstallerTables();
  const { id } = await params;
  const [[col]] = await mysqlPool.query("SELECT label FROM installer_columns WHERE guid = ? AND companyGuid = ?", [id, user.companyId]);
  if (!col) throw new ApiError(404, "Column not found.");
  await mysqlPool.query("UPDATE installer_columns SET isActive = 0 WHERE guid = ? AND companyGuid = ?", [id, user.companyId]);
  await logUserActivity(mysqlPool, user, "Delete Installer Column", [{ field: "column", oldValue: col.label, newValue: "Deleted" }], request.headers.get("x-forwarded-for") || null);
  return NextResponse.json({ message: "Column deleted" });
});
