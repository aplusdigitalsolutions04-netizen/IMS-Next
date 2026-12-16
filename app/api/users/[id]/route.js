import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, authorizeMasterWrite, authorizeMasterDelete, isSuperUser, invalidateUserCache, resolveRole, ApiError } from "@/lib/auth";
import { sanitizeUser, safeStr, hashPassword } from "@/lib/helpers";
import { ensureLongUsername } from "@/lib/newUserWelcome";
import { ensureUserTypeColumn, normalizeUserType, isVisitor } from "@/lib/userType";
import { logAudit } from "@/lib/auditTrail";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { ensureUsersRoleColumnIsVarchar } from "@/lib/usersMigration";
import { ensureUserAccessColumns, saveAccessOverrides } from "@/lib/userAccess";

export const PUT = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  authorizeMasterWrite(user, "users", { isCreate: false, denyMessage: "You do not have permission to edit users." });
  await ensureUsersRoleColumnIsVarchar();
  await ensureUserAccessColumns();
  const { id } = await params;

  const {
    username, password, roleId, fullName, email, phone, userType,
    companyIds, allCompaniesAccess, accessOverrides,
  } = await parseJsonBody(request);

  // Changing someone's custom access is Admin-only — otherwise anyone who can edit
  // users could hand themselves (or a friend) extra permissions.
  if (accessOverrides !== undefined && !isSuperUser(user.role)) {
    throw new ApiError(403, "Only Admin can change a user's custom access.");
  }

  const [existing] = await mysqlPool.query("SELECT * FROM users WHERE userid=?", [id]);
  if (!existing.length) throw new ApiError(404, "User not found.");
  const cur = existing[0];

  // Only an Admin may edit an Admin account (password, role, companies...) — otherwise anyone who can
  // edit users could reset an Admin's password and take over the system.
  if (isSuperUser(cur.role) && !isSuperUser(user.role)) {
    throw new ApiError(403, "Only an Admin can edit an Admin account.");
  }

  await ensureLongUsername();
  let nextUsername = safeStr(username, cur.username);
  // An account whose username IS its email (everyone who signs up): changing the email changes the username with it
  const nextEmail = safeStr(email, cur.email);
  const emailStyle = !!cur.email && String(cur.username).toLowerCase() === String(cur.email).toLowerCase();
  const emailChanged = String(nextEmail || "").toLowerCase() !== String(cur.email || "").toLowerCase();
  if (emailChanged && nextEmail) {
    const [mailTaken] = await mysqlPool.query("SELECT userid FROM users WHERE LOWER(email)=LOWER(?) AND userid<>? LIMIT 1", [nextEmail, id]);
    if (mailTaken.length > 0) throw new ApiError(400, "Another account already uses this email.");
    if (emailStyle && String(nextUsername).toLowerCase() === String(cur.username).toLowerCase()) nextUsername = String(nextEmail).trim().toLowerCase();
  }
  const nextPassword = password && password.trim() !== "" ? await hashPassword(password) : cur.password;

  let nextRole = cur.role;
  let nextRoleId = cur.roleId;
  if (roleId !== undefined) {
    const resolved = await resolveRole(roleId);
    if (!resolved.role) throw new ApiError(400, "Selected role could not be found.");
    if (isSuperUser(resolved.role) && !isSuperUser(user.role)) {
      throw new ApiError(403, "Only an Admin can give the Admin role.");
    }
    nextRole = resolved.role;
    nextRoleId = resolved.roleId;
  }

  await ensureUserTypeColumn();
  const nextType = isVisitor({ userType: userType === undefined ? cur.userType : userType, role: nextRole }) ? "visitor" : "employee";
  if (nextType === "visitor" && isSuperUser(nextRole)) throw new ApiError(400, "A visitor cannot be an Admin.");

  const [dup] = await mysqlPool.query("SELECT userid FROM users WHERE username=? AND userid<>?", [nextUsername, id]);
  if (dup.length > 0) throw new ApiError(400, "Username already exists.");
  if (String(id) === String(user.id) && !isSuperUser(nextRole) && isSuperUser(cur.role)) {
    throw new ApiError(400, "You cannot remove your own Admin access.");
  }

  await mysqlPool.query(
    `UPDATE users SET username=?, password=?, role=?, roleId=?, fullName=?, email=?, phone=?,
       allCompaniesAccess=?, userType=?, updatedAt=NOW()
     WHERE userid=?`,
    [nextUsername, nextPassword, nextRole, nextRoleId, safeStr(fullName, cur.fullName), safeStr(email, cur.email),
      safeStr(phone, cur.phone),
      allCompaniesAccess !== undefined ? (allCompaniesAccess ? 1 : 0) : cur.allCompaniesAccess, nextType, id]
  );
  if (companyIds && Array.isArray(companyIds)) {
    await mysqlPool.query("DELETE FROM user_companies WHERE userGuid=?", [id]);
    for (const cid of companyIds) {
      await mysqlPool.query("INSERT INTO user_companies (userGuid, companyGuid, isDefault) VALUES (?, ?, ?)", [id, cid, cid === companyIds[0] ? 1 : 0]);
    }
  }

  if (accessOverrides !== undefined) await saveAccessOverrides(id, accessOverrides);

  invalidateUserCache(id);
  const userChanges = [
    ...(nextUsername !== cur.username ? [{ field: "username", oldValue: cur.username, newValue: nextUsername }] : []),
    ...(nextRole !== cur.role ? [{ field: "role", oldValue: cur.role, newValue: nextRole }] : []),
    ...(password && password.trim() !== "" ? [{ field: "password", oldValue: "", newValue: "changed" }] : []),
    ...(allCompaniesAccess !== undefined && (allCompaniesAccess ? 1 : 0) !== Number(cur.allCompaniesAccess || 0) ? [{ field: "all companies access", oldValue: String(Number(cur.allCompaniesAccess || 0)), newValue: allCompaniesAccess ? "1" : "0" }] : []),
    ...(Array.isArray(companyIds) ? [{ field: "companies", oldValue: "", newValue: companyIds.length + " company(ies) set" }] : []),
    ...(accessOverrides !== undefined ? [{ field: "custom access", oldValue: "", newValue: "changed" }] : []),
  ];
  if (userChanges.length) {
    await logAudit(request, user, {
      action: isSuperUser(nextRole) && !isSuperUser(cur.role) ? "User promoted to ADMIN" : "User updated", entityType: "user", entityId: id, entityName: nextUsername,
      summary: `User "${nextUsername}": ${userChanges.map((c) => c.field).join(", ")} changed`, changes: userChanges,
    });
  }
  const [updated] = await mysqlPool.query("SELECT * FROM users WHERE userid=?", [id]);
  return NextResponse.json({ message: "User updated successfully.", user: sanitizeUser(updated[0]) });
});

export const DELETE = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  authorizeMasterDelete(user, "users", "You do not have permission to delete users.");
  const { id } = await params;

  if (String(id) === String(user.id)) throw new ApiError(400, "You cannot delete your own account.");

  const [target] = await mysqlPool.query("SELECT * FROM users WHERE userid=?", [id]);
  if (!target.length) throw new ApiError(404, "User not found.");

  // Admin accounts are never removable, by anyone, regardless of how many
  // other Admins exist — protects against accidentally locking the company
  // out of its own elevated access.
  if (isSuperUser(target[0].role)) {
    throw new ApiError(400, "Admin accounts cannot be deleted.");
  }

  await mysqlPool.query("DELETE FROM users WHERE userid=?", [id]);
  await logAudit(request, user, { action: "User deleted", entityType: "user", entityId: id, entityName: target[0].username, summary: `User "${target[0].username}" (${target[0].role}) was deleted` });
  return NextResponse.json({ message: "User deleted successfully." });
});
