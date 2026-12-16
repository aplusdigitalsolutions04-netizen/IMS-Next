import { NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireCompany, authorizeMasterWrite, ApiError } from "@/lib/auth";
import { logUserActivity } from "@/lib/helpers";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { ensureInstallerTables, COLUMN_TYPES, cleanOptions } from "@/lib/installerMaster";

// Adds an extra column to Installer Master. Anyone who can edit installers can add one when a new detail is needed.
export const POST = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  authorizeMasterWrite(user, "clientMaster", { isCreate: true, denyMessage: "You do not have permission to add installer columns." });
  await ensureInstallerTables();
  const body = await parseJsonBody(request);
  const label = String(body.label || "").trim().slice(0, 100);
  if (!label) throw new ApiError(400, "Column name is required.");
  const type = COLUMN_TYPES.includes(body.type) ? body.type : "text";
  const options = type === "dropdown" ? cleanOptions(body.options) : null;
  if (type === "dropdown" && !options.length) throw new ApiError(400, "Add at least one option for a dropdown column.");
  const [dupe] = await mysqlPool.query("SELECT guid FROM installer_columns WHERE companyGuid = ? AND LOWER(label) = LOWER(?) AND isActive = 1", [user.companyId, label]);
  if (dupe.length) throw new ApiError(400, `A column named "${label}" already exists.`);
  const [[{ maxOrder }]] = await mysqlPool.query("SELECT COALESCE(MAX(displayOrder), 0) AS maxOrder FROM installer_columns WHERE companyGuid = ?", [user.companyId]);
  const guid = randomUUID();
  await mysqlPool.query(
    "INSERT INTO installer_columns (guid, companyGuid, label, type, options, displayOrder) VALUES (?,?,?,?,?,?)",
    [guid, user.companyId, label, type, options ? JSON.stringify(options) : null, Number(maxOrder) + 1]
  );
  await logUserActivity(mysqlPool, user, "Add Installer Column", [{ field: "column", newValue: label }], request.headers.get("x-forwarded-for") || null);
  return NextResponse.json({ message: "Column added", guid }, { status: 201 });
});
