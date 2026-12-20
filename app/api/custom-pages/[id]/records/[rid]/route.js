import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireAuth, requireCompany, ApiError } from "@/lib/auth";
import { logUserActivity } from "@/lib/helpers";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { loadPage, accessOf, cleanRecordData } from "@/lib/customPages";

export const PUT = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  requireAuth(user);
  requireCompany(user);
  const { id, rid } = await params;
  const page = await loadPage(id);
  if (!accessOf(page, user).edit) throw new ApiError(403, "You do not have permission to edit here.");
  const data = cleanRecordData(page, (await parseJsonBody(request)).data);
  const [res] = await mysqlPool.query("UPDATE custom_page_records SET data = ?, updatedBy = ? WHERE guid = ? AND pageGuid = ? AND companyGuid = ? AND isDeleted = 0", [JSON.stringify(data), user.username || null, rid, id, user.companyId]);
  if (!res.affectedRows) throw new ApiError(404, "Record not found.");
  await logUserActivity(mysqlPool, user, `Changed in ${page.name}`, [{ field: "record", newValue: rid }], request.headers.get("x-forwarded-for") || null);
  return NextResponse.json({ message: "Saved" });
});

// Hidden, not erased: the row stays in the database with isDeleted = 1.
export const DELETE = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  requireAuth(user);
  requireCompany(user);
  const { id, rid } = await params;
  const page = await loadPage(id);
  if (!accessOf(page, user).del) throw new ApiError(403, "You do not have permission to delete here.");
  const [res] = await mysqlPool.query("UPDATE custom_page_records SET isDeleted = 1, updatedBy = ? WHERE guid = ? AND pageGuid = ? AND companyGuid = ? AND isDeleted = 0", [user.username || null, rid, id, user.companyId]);
  if (!res.affectedRows) throw new ApiError(404, "Record not found.");
  await logUserActivity(mysqlPool, user, `Deleted from ${page.name}`, [{ field: "record", oldValue: rid }], request.headers.get("x-forwarded-for") || null);
  return NextResponse.json({ message: "Deleted" });
});
