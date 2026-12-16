import { randomUUID } from "crypto";
import { mysqlPool } from "@/lib/db";
import { ensureEmailTemplatesAccountColumn } from "@/lib/emailAccountsMigration";
import { forCompanySql, forCompanyParams } from "@/lib/emailTemplateCompanies";

// Reminder mails are written as ordinary Email Templates with the purpose "reminder" (Settings > Email Templates), so
// the wording and the signature are edited there - nothing about a reminder's text lives in code.
export const REMINDER_PURPOSE = "reminder";

// Starting point only, created ONCE the first time the "reminder" purpose is created; editable/deletable afterwards.
const STARTER = [
  ["Reminder - I", "Reminder - I: {{ORIGINAL_SUBJECT}}"],
  ["Reminder - II", "Reminder - II: {{ORIGINAL_SUBJECT}}"],
  ["Reminder - III", "Reminder - III: {{ORIGINAL_SUBJECT}}"],
];
const starterBody = (label) =>
  `<p>Dear Sir/Madam,</p><p>This is <b>${label}</b> regarding our earlier mail "{{ORIGINAL_SUBJECT}}" sent on {{SENT_DATE}}. Kindly look into it and revert at the earliest.</p><p>Regards,<br>{{USER_NAME}}</p><p>{{COMPANY_NAME}}</p>{{COMPANY_LOGO}}`;

let ensured = false;
export async function ensureReminderPurpose() {
  if (ensured) return;
  await ensureEmailTemplatesAccountColumn();
  const [[existing]] = await mysqlPool.query("SELECT guid FROM email_purposes WHERE purposeKey = ?", [REMINDER_PURPOSE]);
  if (!existing) {
    await mysqlPool.query("INSERT INTO email_purposes (guid, purposeKey, label, isSystem, isActive) VALUES (?, ?, ?, 1, 1)", [randomUUID(), REMINDER_PURPOSE, "Reminder"]);
    for (const [name, subject] of STARTER) {
      await mysqlPool.query(
        "INSERT INTO email_templates (guid, companyGuid, purpose, templateName, emailSubject, emailBody, isActive) VALUES (?, NULL, ?, ?, ?, ?, 1)",
        [randomUUID(), REMINDER_PURPOSE, name, subject, starterBody(name)]
      );
    }
  }
  ensured = true;
}

// The reminder templates a given sent mail can use: its company's own plus the shared (no company) ones.
export async function listReminderTemplates(companyGuid) {
  await ensureReminderPurpose();
  const [rows] = await mysqlPool.query(
    `SELECT guid, templateName, emailSubject, companyGuid FROM email_templates WHERE purpose = ? AND isActive = 1 AND (${forCompanySql("email_templates")} OR companyGuid IS NULL) ORDER BY templateName ASC`,
    [REMINDER_PURPOSE, ...forCompanyParams(companyGuid || null)]
  );
  return rows;
}
