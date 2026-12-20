import { NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireCompany, requirePermission, authorizeMasterWrite } from "@/lib/auth";
import { logUserActivity } from "@/lib/helpers";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { ensureInstallerTables, getInstallerColumns, cleanInstaller, withValues, assertNotDuplicate, syncInstallersFromInstallations, loadInstallerWork, summarizeWork } from "@/lib/installerMaster";

// Installer Master uses the same permission as Client Master / OEM Master ("clientMaster"), so no new role setting is needed.
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requirePermission(user, "clientMaster", "You do not have permission to view Installer Master.");
  await ensureInstallerTables();
  await syncInstallersFromInstallations(user.companyId).catch((err) => console.error("[installers] sync from installations failed:", err.message)); // technicians already used in installations join the master
  const [rows] = await mysqlPool.query(
    "SELECT guid, state, city, name, companyName, address, phone, pincode, department, fees, assignments, customValues FROM installer_master WHERE isActive = 1 AND companyGuid = ? ORDER BY name ASC",
    [user.companyId]
  );
  // status / job count / states worked in, from the installations each technician did (never written anywhere, only read)
  const work = await loadInstallerWork(user.companyId).catch((err) => { console.error("[installers] work summary failed:", err.message); return new Map(); });
  return NextResponse.json({ data: rows.map((r) => ({ ...withValues(r), work: summarizeWork(work.get(r.guid) || []) })), columns: await getInstallerColumns(user.companyId) });
});

export const POST = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  authorizeMasterWrite(user, "clientMaster", { isCreate: true, denyMessage: "You do not have permission to add installers." });
  await ensureInstallerTables();
  const d = cleanInstaller(await parseJsonBody(request), await getInstallerColumns(user.companyId));
  await assertNotDuplicate(user.companyId, d);
  const guid = randomUUID();
  await mysqlPool.query(
    "INSERT INTO installer_master (guid, companyGuid, state, city, name, companyName, address, phone, pincode, department, fees, assignments, customValues) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
    [guid, user.companyId, d.state, d.city, d.name, d.companyName, d.address, d.phone, d.pincode, d.department, d.fees, d.assignments, d.customValues]
  );
  await logUserActivity(mysqlPool, user, "Add Installer", [{ field: "name", newValue: d.name }], request.headers.get("x-forwarded-for") || null);
  return NextResponse.json({ message: "Installer added", guid }, { status: 201 });
});
