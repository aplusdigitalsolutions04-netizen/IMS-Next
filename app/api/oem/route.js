import { NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireCompany, requirePermission, authorizeMasterWrite, ApiError } from "@/lib/auth";
import { logUserActivity } from "@/lib/helpers";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { ensureOemTable, cleanOem, parseList, categoriesOf } from "@/lib/oemMasterMigration";

// OEM Master uses the same permission as Client Master ("clientMaster"), so no new role setting is needed.
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requirePermission(user, "clientMaster", "You do not have permission to view OEM Master.");
  await ensureOemTable();
  const [rows] = await mysqlPool.query(
    "SELECT guid, company, contactPerson, mobile, category, categories, tags, remark, gemActive FROM oem_master WHERE isActive = 1 AND companyGuid = ? ORDER BY company ASC",
    [user.companyId]
  );
  return NextResponse.json(rows.map(({ category, categories, ...r }) => ({ ...r, categories: categoriesOf({ category, categories }), tags: parseList(r.tags), gemActive: !!r.gemActive })));
});

export const POST = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  authorizeMasterWrite(user, "clientMaster", { isCreate: true, denyMessage: "You do not have permission to add OEMs." });
  await ensureOemTable();
  const d = cleanOem(await parseJsonBody(request));
  const guid = randomUUID();
  await mysqlPool.query(
    "INSERT INTO oem_master (guid, companyGuid, company, contactPerson, mobile, category, categories, tags, remark, gemActive) VALUES (?,?,?,?,?,?,?,?,?,?)",
    [guid, user.companyId, d.company, d.contactPerson, d.mobile, d.category, d.categories, d.tags, d.remark, d.gemActive]
  );
  await logUserActivity(mysqlPool, user, "Add OEM", [{ field: "company", newValue: d.company }], request.headers.get("x-forwarded-for") || null);
  return NextResponse.json({ message: "OEM added", guid }, { status: 201 });
});
