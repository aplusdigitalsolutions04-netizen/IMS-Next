import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, authorizeMasterWrite, authorizeMasterDelete, isSuperUser, ApiError } from "@/lib/auth";
import { normalizeRole } from "@/lib/helpers";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { ensureEmailAccountsRulesColumn, cleanRules } from "@/lib/emailSenderRules";
import { ensureEmailAccountsSignatureColumn, ensureEmailAccountsSharedColumn } from "@/lib/emailAccountsMigration";

async function validatePurpose(purpose) {
  const [[row]] = await mysqlPool.query("SELECT purposeKey FROM email_purposes WHERE purposeKey = ? AND isActive = 1", [purpose]);
  if (!row) throw new ApiError(400, `"${purpose}" is not a valid, active purpose — add it under Email Accounts > Manage Purposes first.`);
}

function parseSharedWith(raw) {
  try {
    const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

// Not just hidden from the list — someone who has no access to this account can't reach it directly via the API either.
//   Edit:   Admin, the person who added it, and the people it is shared with.
//   Delete: Admin and the person who added it (deleting cannot be undone, so sharing does not include it).
//   Share:  Admin and the person who added it (a person it was shared with cannot pass it on).
// Returns { isAdmin, isOwner } so the caller knows which of these applies.
async function assertAccess(user, id, { allowShared }) {
  const isAdmin = isSuperUser(normalizeRole(user.role));
  const [[row]] = await mysqlPool.query("SELECT createdBy, sharedWith FROM email_accounts WHERE guid = ?", [id]);
  if (!row) throw new ApiError(404, "Email account not found");
  const isOwner = !!row.createdBy && row.createdBy === user.id;
  const isShared = parseSharedWith(row.sharedWith).includes(String(user.id));
  if (!isAdmin && !isOwner && !(allowShared && isShared)) {
    throw new ApiError(403, allowShared
      ? "Only Admin, the person who added this account, or someone it is shared with can edit it."
      : "Only the person who added this account (or Admin) can delete it.");
  }
  return { isAdmin, isOwner };
}

export const PUT = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  authorizeMasterWrite(user, "emailAccounts", { isCreate: false, denyMessage: "You do not have permission to edit email accounts." });
  await ensureEmailAccountsSignatureColumn();
  await ensureEmailAccountsSharedColumn();
  const { id } = await params;
  const { isAdmin, isOwner } = await assertAccess(user, id, { allowShared: true });

  const body = await parseJsonBody(request);
  const {
    companyGuid, purpose, accountName, smtpHost, smtpPort, smtpSecure, smtpUser, smtpPass, fromName, fromEmail, isActive,
    imapEnabled, imapHost, imapPort, imapSecure, signature, sharedWith, senderRules,
  } = body;

  await validatePurpose(purpose);
  if (!accountName?.trim()) throw new ApiError(400, "Account name is required");
  if (!smtpHost?.trim()) throw new ApiError(400, "SMTP host is required");
  if (!smtpUser?.trim()) throw new ApiError(400, "SMTP user is required");
  if (!fromEmail?.trim()) throw new ApiError(400, "From email is required");
  if (imapEnabled && !imapHost?.trim()) throw new ApiError(400, "IMAP host is required to enable inbox reading");

  // Who it is shared with can be changed by Admin and the person who added the account. Someone it was shared with can
  // edit the account but not pass it on, so their submitted value is ignored and the current list stays as it is.
  let sharedWithClause = "";
  const sharedWithParams = [];
  if ((isAdmin || isOwner) && Array.isArray(sharedWith)) {
    sharedWithClause = ", sharedWith = ?";
    sharedWithParams.push(JSON.stringify(sharedWith.map(String)));
  }

  // Password is optional on update — blank means "keep the existing one".
  const setPassClause = smtpPass?.trim() ? ", smtpPass = ?" : "";
  const params2 = [
    companyGuid || null, purpose, accountName.trim(), smtpHost.trim(),
    Number(smtpPort) || 587, smtpSecure ? 1 : 0, smtpUser.trim(),
    fromName?.trim() || null, fromEmail.trim(), isActive === false ? 0 : 1,
    imapEnabled ? 1 : 0, imapHost?.trim() || null, Number(imapPort) || 993, imapSecure === false ? 0 : 1,
    signature || null,
    ...sharedWithParams,
  ];
  if (smtpPass?.trim()) params2.push(smtpPass.trim());
  params2.push(id);

  const [result] = await mysqlPool.query(
    `UPDATE email_accounts SET
       companyGuid = ?, purpose = ?, accountName = ?, smtpHost = ?, smtpPort = ?,
       smtpSecure = ?, smtpUser = ?, fromName = ?, fromEmail = ?, isActive = ?,
       imapEnabled = ?, imapHost = ?, imapPort = ?, imapSecure = ?, signature = ?
       ${sharedWithClause}
       ${setPassClause}
     WHERE guid = ?`,
    params2
  );
  if (result.affectedRows === 0) throw new ApiError(404, "Email account not found");

  // sender rules: only Admin and the person who added the account can change them
  if ((isAdmin || isOwner) && Array.isArray(senderRules)) {
    await ensureEmailAccountsRulesColumn();
    await mysqlPool.query("UPDATE email_accounts SET senderRules = ? WHERE guid = ?", [cleanRules(senderRules), id]);
  }

  return NextResponse.json({ message: "Email account updated" });
});

export const DELETE = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  authorizeMasterDelete(user, "emailAccounts", "You do not have permission to delete email accounts.");
  const { id } = await params;
  await assertAccess(user, id, { allowShared: false });

  const [result] = await mysqlPool.query("DELETE FROM email_accounts WHERE guid = ?", [id]);
  if (result.affectedRows === 0) throw new ApiError(404, "Email account not found");

  return NextResponse.json({ message: "Email account deleted" });
});
