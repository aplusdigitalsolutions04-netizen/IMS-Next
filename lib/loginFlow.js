import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { ApiError, hasAllCompaniesAccess } from "@/lib/auth";
import { setFileCookie } from "@/lib/fileSession";
import { sanitizeUser, signToken, logUserActivity, parseAllowedPlatforms, parseJsonArray } from "@/lib/helpers";
import { ensureCompanyAdditionalGstColumn } from "@/lib/companiesMigration";

const USER_SELECT = `SELECT u.*, r.permissions as rolePermissions, r.editPermissions as roleEditPermissions
     FROM users u LEFT JOIN roles r ON u.roleId = r.guid AND r.isDeleted = 0`;

export async function findUserForLogin(usernameOrEmail) {
  const [rows] = await mysqlPool.query(`${USER_SELECT} WHERE (u.username=? OR u.email=?) LIMIT 1`, [usernameOrEmail, usernameOrEmail]);
  return rows[0] || null;
}

export async function findUserById(userid) {
  const [rows] = await mysqlPool.query(`${USER_SELECT} WHERE u.userid=? LIMIT 1`, [userid]);
  return rows[0] || null;
}

// Companies the user may log into; throws the same access errors as before.
export async function loadUserCompanies(user, { allowPending = false } = {}) {
  await ensureCompanyAdditionalGstColumn();
  // Admin (and allCompaniesAccess-flagged users) see every active company,
  // present and future, without needing a row per company in user_companies.
  const [userCompanies] = hasAllCompaniesAccess(user)
    ? await mysqlPool.query(`SELECT guid, name, gstNumber, additionalGstNumbers, allowedPlatforms, logoFilename FROM companies WHERE isActive = 1`)
    : await mysqlPool.query(
        `SELECT c.guid, c.name, c.gstNumber, c.additionalGstNumbers, c.allowedPlatforms, c.logoFilename
         FROM user_companies uc
         JOIN companies c ON uc.companyGuid = c.guid
         WHERE uc.userGuid = ? AND c.isActive = 1`,
        [user.userid]
      );

  for (const c of userCompanies) {
    c.allowedPlatforms = parseAllowedPlatforms(c.allowedPlatforms);
    c.additionalGstNumbers = parseJsonArray(c.additionalGstNumbers);
  }

  if (userCompanies.length === 0 && allowPending && !hasAllCompaniesAccess(user)) return []; // a person waiting for access: see finishPendingLogin
  if (userCompanies.length === 0) {
    // A brand-new signup request (see /api/auth/signup) has no role and no
    // company access by design — this is what makes it "pending" rather
    // than a real error, so the message tells the user what's actually
    // happening instead of a generic access-denied.
    if (user.role === "User" && !user.roleId) {
      throw new ApiError(403, "Your signup request is still pending. An Admin needs to approve it before you can log in.");
    }
    throw new ApiError(403, "You do not have access to any active companies.");
  }
  return userCompanies;
}

/** A person who signed up and is waiting for an Admin: { pending: true, reason: "role" | "company" } or { pending: false }. */
export async function getPendingState(userid) {
  const user = await findUserById(userid);
  if (!user || hasAllCompaniesAccess(user)) return { pending: false };
  const [[c]] = await mysqlPool.query(
    "SELECT COUNT(*) AS n FROM user_companies uc JOIN companies c ON uc.companyGuid = c.guid WHERE uc.userGuid = ? AND c.isActive = 1", [userid]);
  if (Number(c.n) > 0) return { pending: false };
  return { pending: true, reason: !user.roleId ? "role" : "company" };
}

/** Login of a person who has no company access yet: a session that can only read the welcome page (no company, no permissions). */
export async function finishPendingLogin(user, request) {
  await mysqlPool.query("UPDATE users SET forceLogoutAt = NULL WHERE userid = ?", [user.userid]);
  user.companyId = undefined;
  const token = signToken(user);
  await logUserActivity(mysqlPool, { id: user.userid, username: user.username, role: user.role }, "Login", [{ field: "session", newValue: "Started (waiting for access)" }], request.headers.get("x-forwarded-for") || null);
  const sanitized = sanitizeUser(user);
  sanitized.pending = true;
  sanitized.pendingReason = !user.roleId ? "role" : "company";
  return setFileCookie(NextResponse.json({ token, user: sanitized, companies: [] }), request, token);
}

// Issues the session token and the login response (after password, and OTP when enabled).
export async function finishLogin(user, userCompanies, request) {
  await mysqlPool.query("UPDATE users SET forceLogoutAt = NULL WHERE userid = ?", [user.userid]);

  // Single company: use it. Multiple: issue a token scoped to the default (or first) company so the
  // user is fully logged in immediately; the frontend still shows a picker/switcher,
  // and switching later goes through /api/auth/switch-company as normal.
  if (userCompanies.length === 1) {
    user.companyId = userCompanies[0].guid;
  } else {
    const [defaultRow] = await mysqlPool.query(
      "SELECT companyGuid FROM user_companies WHERE userGuid = ? AND isDefault = 1 LIMIT 1",
      [user.userid]
    );
    user.companyId = defaultRow[0]?.companyGuid || userCompanies[0].guid;
  }
  const token = signToken(user);

  await logUserActivity(
    mysqlPool,
    { id: user.userid, username: user.username, role: user.role },
    "Login",
    [{ field: "session", newValue: "Started", companyGuid: user.companyId }],
    request.headers.get("x-forwarded-for") || null
  );

  const sanitized = sanitizeUser(user);
  sanitized.companyId = user.companyId;
  return setFileCookie(NextResponse.json({ token, user: sanitized, companies: userCompanies }), request, token);
}
