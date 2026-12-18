import { mysqlPool } from "@/lib/db";

// Login OTP is configured on its own screen (Admin > Login OTP Settings), not in
// Email Templates: the mail carries a login secret, so its wording/limits are
// kept out of the shared template list and behind their own permission.
// Variables for subject/body: {{OTP}} {{USER_NAME}} {{EXPIRY_MINUTES}} {{COMPANY_NAME}} {{COMPANY_LOGO}}
export const OTP_VARIABLES = ["OTP", "USER_NAME", "EXPIRY_MINUTES", "COMPANY_NAME", "COMPANY_LOGO"];

export const DEFAULT_OTP_SETTINGS = {
  enabled: true,
  expiryMinutes: 5,
  maxAttempts: 5,
  resendSeconds: 30,
  emailSubject: "{{OTP}} is your IMS login OTP",
  senderAccountGuid: "",
  emailBody: `<p>Hi {{USER_NAME}},</p><p>Your one-time password (OTP) to log in to the Inventory Management portal is:</p><p style="font-size:30px;font-weight:700;letter-spacing:6px;color:#047857;margin:6px 0"><span style="user-select:all;-webkit-user-select:all">{{OTP}}</span></p><p>This OTP is valid for <b>{{EXPIRY_MINUTES}} minutes</b> and can be used only once. Please do not share it with anyone.</p><p style="color:#64748b;font-size:13px">If you did not try to log in, you can ignore this email.</p><p>Regards,<br><b>{{COMPANY_NAME}}</b></p>{{COMPANY_LOGO}}`,
};

let ready = false;
async function ensureTable() {
  if (ready) return;
  await mysqlPool.query(
    `CREATE TABLE IF NOT EXISTS login_otp_settings (
       id INT NOT NULL PRIMARY KEY,
       enabled TINYINT(1) NOT NULL DEFAULT 1,
       expiryMinutes INT NOT NULL DEFAULT 5,
       maxAttempts INT NOT NULL DEFAULT 5,
       resendSeconds INT NOT NULL DEFAULT 30,
       emailSubject VARCHAR(255) NOT NULL,
       emailBody MEDIUMTEXT NOT NULL,
       updatedBy VARCHAR(100) NULL,
       updatedAt TIMESTAMP NULL DEFAULT NULL
     )`
  );
  await mysqlPool.query("ALTER TABLE login_otp_settings ADD COLUMN senderAccountGuid VARCHAR(64) NULL").catch(() => {}); // which mailbox sends the OTP (empty = automatic)
  // An earlier version kept this mail as an Email Template - remove it from that shared list.
  await mysqlPool.query("DELETE FROM email_templates WHERE purpose = 'login-otp'").catch(() => {});
  await mysqlPool.query("DELETE FROM email_purposes WHERE purposeKey = 'login-otp'").catch(() => {});
  ready = true;
}

export async function getOtpSettings() {
  await ensureTable();
  const [[row]] = await mysqlPool.query("SELECT * FROM login_otp_settings WHERE id = 1");
  if (!row) return { ...DEFAULT_OTP_SETTINGS, updatedBy: null, updatedAt: null };
  return {
    enabled: !!row.enabled,
    expiryMinutes: row.expiryMinutes,
    maxAttempts: row.maxAttempts,
    resendSeconds: row.resendSeconds,
    emailSubject: row.emailSubject,
    emailBody: row.emailBody,
    senderAccountGuid: row.senderAccountGuid || "",
    updatedBy: row.updatedBy,
    updatedAt: row.updatedAt,
  };
}

export async function saveOtpSettings(s, who) {
  await ensureTable();
  await mysqlPool.query(
    `INSERT INTO login_otp_settings (id, enabled, expiryMinutes, maxAttempts, resendSeconds, emailSubject, emailBody, senderAccountGuid, updatedBy, updatedAt)
     VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, NOW())
     ON DUPLICATE KEY UPDATE enabled = VALUES(enabled), expiryMinutes = VALUES(expiryMinutes), maxAttempts = VALUES(maxAttempts),
       resendSeconds = VALUES(resendSeconds), emailSubject = VALUES(emailSubject), emailBody = VALUES(emailBody), senderAccountGuid = VALUES(senderAccountGuid),
       updatedBy = VALUES(updatedBy), updatedAt = VALUES(updatedAt)`,
    [s.enabled ? 1 : 0, s.expiryMinutes, s.maxAttempts, s.resendSeconds, s.emailSubject, s.emailBody, s.senderAccountGuid || null, who || null]
  );
}
