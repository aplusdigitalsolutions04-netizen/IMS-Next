import { NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireCompany, requirePermission, authorizeMasterWrite } from "@/lib/auth";
import { logUserActivity } from "@/lib/helpers";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { ensureOemCompanyTable, cleanCompanyName } from "@/lib/oemMasterMigration";

// The company names an OEM can belong to. Same permission as OEM Master ("clientMaster").
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requirePermission(user, "clientMaster", "You do not have permission to view OEM companies.");
  await ensureOemCompanyTable();
  const [rows] = await mysqlPool.query(
    `SELECT c.guid, c.name,
            (SELECT COUNT(*) FROM oem_master o WHERE o.companyGuid = c.companyGuid AND o.isActive = 1 AND o.company = c.name) AS oemCount
     FROM oem_company_master c WHERE c.isActive = 1 AND c.companyGuid = ? ORDER BY c.name ASC`,
    [user.companyId]
  );
  return NextResponse.json(rows.map((r) => ({ ...r, oemCount: Number(r.oemCount) })));
});

// POST { name } -> adds the company (or returns the one that already exists, so picking a typed name twice is harmless)
export const POST = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  authorizeMasterWrite(user, "clientMaster", { isCreate: true, denyMessage: "You do not have permission to add OEM companies." });
  await ensureOemCompanyTable();
  const name = cleanCompanyName((await parseJsonBody(request)).name);
  const [[found]] = await mysqlPool.query("SELECT guid, isActive FROM oem_company_master WHERE companyGuid = ? AND name = ?", [user.companyId, name]);
  if (found) {
    if (!found.isActive) await mysqlPool.query("UPDATE oem_company_master SET isActive = 1 WHERE guid = ?", [found.guid]);
    return NextResponse.json({ message: "Company ready", guid: found.guid, name, existed: true });
  }
  const guid = randomUUID();
  await mysqlPool.query("INSERT INTO oem_company_master (guid, companyGuid, name) VALUES (?,?,?)", [guid, user.companyId, name]);
  await logUserActivity(mysqlPool, user, "Add OEM Company", [{ field: "name", newValue: name }], request.headers.get("x-forwarded-for") || null);
  return NextResponse.json({ message: "Company added", guid, name, existed: false }, { status: 201 });
});
