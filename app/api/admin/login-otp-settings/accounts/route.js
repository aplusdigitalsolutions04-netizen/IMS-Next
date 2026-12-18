import { NextResponse } from "next/server";
import { randomUUID } from "crypto";
import nodemailer from "nodemailer";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requirePermission, ApiError } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { ensureEmailAccountsOwnerColumn, ensureEmailAccountsSignatureColumn, ensureEmailAccountsSharedColumn } from "@/lib/emailAccountsMigration";

const DENY = "You do not have permission to manage Login OTP settings.";

// The mailboxes the Login OTP mail can be sent from (no host login or password is returned).
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requirePermission(user, "loginOtpSettings", DENY);
  const [rows] = await mysqlPool.query(
    "SELECT guid, accountName, fromEmail, smtpHost, smtpPort FROM email_accounts WHERE isActive = 1 ORDER BY accountName ASC"
  );
  return NextResponse.json({ data: rows });
});

// Adds a mailbox (Gmail or any webmail/SMTP) just for sending login OTPs. It gets its own purpose ("login-otp"), so it is never picked
// for the other mails of the system (warranty, dispatch ...), which choose their account by their own purpose.
export const POST = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requirePermission(user, "loginOtpSettings", DENY);
  await ensureEmailAccountsOwnerColumn();
  await ensureEmailAccountsSignatureColumn();
  await ensureEmailAccountsSharedColumn();

  const b = await parseJsonBody(request);
  const smtpHost = String(b.smtpHost || "").trim();
  const smtpUser = String(b.smtpUser || "").trim();
  const smtpPass = String(b.smtpPass || "").trim();
  const fromEmail = String(b.fromEmail || smtpUser).trim();
  const smtpPort = Number(b.smtpPort) || 587;
  const smtpSecure = !!b.smtpSecure;
  if (!smtpHost) throw new ApiError(400, "SMTP host is required.");
  if (!smtpUser) throw new ApiError(400, "Email / username is required.");
  if (!smtpPass) throw new ApiError(400, "Password is required (for Gmail use an App Password).");

  const [dupes] = await mysqlPool.query(
    "SELECT guid, accountName FROM email_accounts WHERE LOWER(TRIM(smtpUser)) = ? AND LOWER(TRIM(smtpHost)) = ? LIMIT 1",
    [smtpUser.toLowerCase(), smtpHost.toLowerCase()]
  );
  if (dupes.length) return NextResponse.json({ message: `This mailbox is already added as "${dupes[0].accountName}" - it is selected.`, guid: dupes[0].guid, existing: true });

  // prove the login works before saving anything
  try {
    await nodemailer.createTransport({ host: smtpHost, port: smtpPort, secure: smtpSecure, auth: { user: smtpUser, pass: smtpPass }, connectionTimeout: 10000 }).verify();
  } catch (err) {
    throw new ApiError(400, `The mail server did not accept these details: ${err.response || err.message || "connection failed"}`);
  }

  const guid = randomUUID();
  await mysqlPool.query(
    `INSERT INTO email_accounts
       (guid, companyGuid, purpose, accountName, smtpHost, smtpPort, smtpSecure, smtpUser, smtpPass, fromName, fromEmail, isActive,
        imapEnabled, imapHost, imapPort, imapSecure, createdBy, signature, sharedWith)
     VALUES (?, NULL, 'login-otp', ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, NULL, 993, 1, ?, NULL, NULL)`,
    [guid, String(b.accountName || "").trim() || `Login OTP (${fromEmail})`, smtpHost, smtpPort, smtpSecure ? 1 : 0, smtpUser, smtpPass,
      String(b.fromName || "").trim() || null, fromEmail, user.id]
  );
  return NextResponse.json({ message: "Mailbox added", guid });
});
