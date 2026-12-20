import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireAuth, requireCompany, requirePermission, isSuperUser, ApiError } from "@/lib/auth";
import { logUserActivity, normalizeRole } from "@/lib/helpers";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { ensureCredentialsTables } from "@/lib/credentialsMigration";
import { isCredentialAdmin } from "@/lib/credentialsHelpers";
import { ensureUserTypeColumn, isVisitor } from "@/lib/userType";

// Admin only: choose who else may see a PRIVATE credential. A shared person sees it exactly like a public one:
// the list, and the password only if they have the "View Credential Passwords" permission themselves.
async function loadPrivate(user, id) {
  requireAuth(user);
  requireCompany(user);
  requirePermission(user, "credentials", "You do not have permission to access credentials.");
  if (!isCredentialAdmin(user)) throw new ApiError(403, "Only an admin can share a private credential.");
  await ensureCredentialsTables();
  const [[cred]] = await mysqlPool.query("SELECT guid, title, createdBy, isRestricted FROM credentials WHERE guid = ? AND isDeleted = 0", [id]);
  if (!cred) throw new ApiError(404, "Credential not found.");
  if (!cred.isRestricted) throw new ApiError(400, "This credential is not private; everyone with the Credentials permission can already see it.");
  return cred;
}

export const GET = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  const { id } = await params;
  const cred = await loadPrivate(user, id);
  await ensureUserTypeColumn();
  const [users] = await mysqlPool.query("SELECT userid, username, fullName, role, userType FROM users ORDER BY fullName, username");
  const [shared] = await mysqlPool.query("SELECT userId FROM credential_shares WHERE credentialGuid = ?", [id]);
  const sharedIds = new Set(shared.map((s) => s.userId));
  const data = users
    .filter((u) => !isVisitor(u) && u.userid !== cred.createdBy && !isSuperUser(normalizeRole(u.role)))
    .map((u) => ({ id: u.userid, name: u.fullName || u.username, username: u.username, shared: sharedIds.has(u.userid) }));
  return NextResponse.json({ title: cred.title, users: data });
});

export const PUT = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  const { id } = await params;
  const cred = await loadPrivate(user, id);
  const { userIds } = await parseJsonBody(request);
  const ids = [...new Set((Array.isArray(userIds) ? userIds : []).map((x) => String(x)).filter(Boolean))].slice(0, 500);

  const [before] = await mysqlPool.query("SELECT userId FROM credential_shares WHERE credentialGuid = ?", [id]);
  await mysqlPool.query("DELETE FROM credential_shares WHERE credentialGuid = ?", [id]);
  if (ids.length) {
    await mysqlPool.query("INSERT INTO credential_shares (credentialGuid, userId, sharedBy) VALUES ?", [ids.map((u) => [id, u, user.id])]);
  }
  await logUserActivity(mysqlPool, user, "CREDENTIAL_SHARED", { credentialGuid: id, title: cred.title, sharedWith: ids, before: before.map((b) => b.userId) }, request.headers.get("x-forwarded-for") || null);
  return NextResponse.json({ message: ids.length ? `Shared with ${ids.length} ${ids.length === 1 ? "person" : "people"}` : "Not shared with anyone", count: ids.length });
});
