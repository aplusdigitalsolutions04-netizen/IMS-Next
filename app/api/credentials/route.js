import { NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireAuth, requireCompany, requirePermission, hasAllCompaniesAccess, ApiError } from "@/lib/auth";
import { logUserActivity } from "@/lib/helpers";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { ensureCredentialsTables } from "@/lib/credentialsMigration";
import { encryptSecret } from "@/lib/credentialsCrypto";
import { requireManage, toPublicCredential, buildStoredCustomFields, canManageCredentials, canViewCredentialPasswords, restrictedCondition, isCredentialAdmin } from "@/lib/credentialsHelpers";

// Anyone with the "Credentials" view permission sees the list (titles,
// usernames, URLs...) — passwords are never in this response; they come only
// from the reveal endpoint, which needs "View Credential Passwords".
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireAuth(user);
  requireCompany(user);
  requirePermission(user, "credentials", "You do not have permission to access credentials.");
  await ensureCredentialsTables();

  // ?scope=all — Admin / all-companies-access users can list every company's
  // credentials at once (grouped by company on the page). Anyone else asking
  // for it just gets their active company, never another one's.
  const canViewAllCompanies = hasAllCompaniesAccess(user);
  const wantsAll = canViewAllCompanies && new URL(request.url).searchParams.get("scope") === "all";

  // Restricted credentials are hidden from everyone except their creator and Admin.
  const restricted = restrictedCondition(user, "c");
  const [rows] = await mysqlPool.query(
    `SELECT c.*, cu.username AS createdByName, pu.username AS passwordChangedByName, co.name AS companyName
     FROM credentials c
     LEFT JOIN users cu ON cu.userid = c.createdBy
     LEFT JOIN users pu ON pu.userid = c.passwordChangedBy
     LEFT JOIN companies co ON co.guid = c.companyGuid
     WHERE c.isDeleted = 0 AND ${restricted.sql} ${wantsAll ? "" : "AND c.companyGuid <=> ?"}
     ORDER BY co.name ASC, c.title ASC`,
    wantsAll ? restricted.params : [...restricted.params, user.companyId]
  );

  // how many people each private credential is shared with (the Share button / badge), and which ones were shared WITH this user
  const [shareCounts] = await mysqlPool.query("SELECT credentialGuid, COUNT(*) AS n FROM credential_shares GROUP BY credentialGuid");
  const sharedCount = new Map(shareCounts.map((s) => [s.credentialGuid, Number(s.n)]));
  const admin = isCredentialAdmin(user);

  return NextResponse.json({
    data: rows.map((r) => ({
      ...toPublicCredential(r),
      sharedCount: sharedCount.get(r.guid) || 0,
      sharedWithMe: !!r.isRestricted && !admin && r.createdBy !== user.id,
    })),
    isAdmin: admin,
    canManage: canManageCredentials(user),
    canViewPasswords: canViewCredentialPasswords(user),
    canViewAllCompanies,
  });
});

export const POST = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireAuth(user);
  requireCompany(user);
  requirePermission(user, "credentials", "You do not have permission to access credentials.");
  requireManage(user);
  await ensureCredentialsTables();

  const body = await parseJsonBody(request);
  const title = String(body.title || "").trim();
  if (!title) throw new ApiError(400, "Title is required.");

  const guid = randomUUID();
  const hasPassword = body.password !== undefined && body.password !== null && body.password !== "";
  await mysqlPool.query(
    `INSERT INTO credentials (guid, companyGuid, title, username, passwordEnc, url, category, notes, customFields, createdBy, updatedBy, passwordChangedAt, passwordChangedBy, isRestricted)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      guid, user.companyId, title, body.username?.trim() || null,
      hasPassword ? encryptSecret(body.password) : null,
      body.url?.trim() || null, body.category || null, body.notes || null,
      JSON.stringify(buildStoredCustomFields(body.customFields)),
      user.id, user.id, hasPassword ? new Date() : null, hasPassword ? user.id : null,
      body.isRestricted ? 1 : 0,
    ]
  );

  await logUserActivity(mysqlPool, user, "CREDENTIAL_CREATED", { credentialGuid: guid, title }, request.headers.get("x-forwarded-for") || null);
  return NextResponse.json({ message: "Credential added", guid }, { status: 201 });
});
