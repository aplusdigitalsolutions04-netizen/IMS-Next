import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requirePermission, ApiError } from "@/lib/auth";
import { logAudit } from "@/lib/auditTrail";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { getOtpSettings, saveOtpSettings, DEFAULT_OTP_SETTINGS } from "@/lib/loginOtpSettings";

const DENY = "You do not have permission to manage Login OTP settings.";

const intInRange = (value, min, max, label) => {
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) throw new ApiError(400, `${label} must be a whole number between ${min} and ${max}.`);
  return n;
};

export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requirePermission(user, "loginOtpSettings", DENY);
  return NextResponse.json({ settings: await getOtpSettings(), defaults: DEFAULT_OTP_SETTINGS });
});

export const PUT = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requirePermission(user, "loginOtpSettings", DENY);

  const b = await parseJsonBody(request);
  const emailSubject = String(b.emailSubject || "").trim();
  const emailBody = String(b.emailBody || "").trim();
  if (!emailSubject) throw new ApiError(400, "Email subject is required.");
  if (!emailBody) throw new ApiError(400, "Email body is required.");
  // without {{OTP}} the mail would carry no code and nobody could log in
  if (!emailBody.includes("{{OTP}}")) throw new ApiError(400, "Email body must contain the {{OTP}} variable, otherwise the user never receives the code.");

  const senderAccountGuid = String(b.senderAccountGuid || "").trim();
  if (senderAccountGuid) {
    const [[acc]] = await mysqlPool.query("SELECT guid FROM email_accounts WHERE guid = ? AND isActive = 1", [senderAccountGuid]);
    if (!acc) throw new ApiError(400, "The chosen sending mailbox was not found or is inactive.");
  }

  const beforeOtp = await getOtpSettings();
  await saveOtpSettings(
    {
      enabled: !!b.enabled,
      expiryMinutes: intInRange(b.expiryMinutes, 1, 30, "OTP validity (minutes)"),
      maxAttempts: intInRange(b.maxAttempts, 1, 10, "Wrong attempts allowed"),
      resendSeconds: intInRange(b.resendSeconds, 10, 600, "Resend gap (seconds)"),
      emailSubject,
      emailBody,
      senderAccountGuid,
    },
    user.username || user.fullName || "Unknown"
  );
  const afterOtp = await getOtpSettings();
  const otpChanges = ["enabled", "expiryMinutes", "maxAttempts", "resendSeconds", "emailSubject", "emailBody", "senderAccountGuid"]
    .filter((k) => String(beforeOtp[k]) !== String(afterOtp[k]))
    .map((k) => ({ field: k, oldValue: k === "emailBody" ? "(old text)" : String(beforeOtp[k]), newValue: k === "emailBody" ? "(new text)" : String(afterOtp[k]) }));
  if (otpChanges.length) await logAudit(request, user, { action: "Login OTP settings changed", entityType: "setting", entityName: "Login OTP", summary: otpChanges.map((c) => c.field).join(", ") + " changed", changes: otpChanges });
  return NextResponse.json({ message: "Saved" });
});
