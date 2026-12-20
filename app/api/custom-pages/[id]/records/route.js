import { NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireAuth, requireCompany, ApiError } from "@/lib/auth";
import { logUserActivity } from "@/lib/helpers";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { loadPage, accessOf, cleanRecordData, withData } from "@/lib/customPages";

export const GET = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  requireAuth(user);
  requireCompany(user);
  const { id } = await params;
  const page = await loadPage(id);
  if (!accessOf(page, user).view) throw new ApiError(403, "You do not have permission to open this page.");
  const [rows] = await mysqlPool.query(
    "SELECT guid, data, createdBy, createdAt, updatedBy, updatedAt FROM custom_page_records WHERE pageGuid = ? AND companyGuid = ? AND isDeleted = 0 ORDER BY createdAt DESC LIMIT 5000",
    [id, user.companyId]
  );
  return NextResponse.json({ data: rows.map(withData) });
});

export const POST = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  requireAuth(user);
  requireCompany(user);
  const { id } = await params;
  const page = await loadPage(id);
  if (!accessOf(page, user).edit) throw new ApiError(403, "You do not have permission to add here.");
  const data = cleanRecordData(page, (await parseJsonBody(request)).data);
  const guid = randomUUID();
  await mysqlPool.query("INSERT INTO custom_page_records (guid, pageGuid, companyGuid, data, createdBy) VALUES (?,?,?,?,?)", [guid, id, user.companyId, JSON.stringify(data), user.username || null]);
  await logUserActivity(mysqlPool, user, `Added to ${page.name}`, [{ field: "record", newValue: guid }], request.headers.get("x-forwarded-for") || null);
  return NextResponse.json({ message: "Added", guid }, { status: 201 });
});
