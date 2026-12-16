import { mysqlPool } from "./db";

// Lazily add createdBy to email_accounts the first time it's needed, same
// self-migrating pattern as lib/aiParse.js / lib/mailer.js's
// ensureSentLogColumn — avoids a separate manual migration step per
// environment. Tracks who added each webmail so access to its actual mail
// (Inbox/Sent) can be limited to them (and Admin), while everyone else just
// sees the account exists in the picker.
let migrated = false;
export async function ensureEmailAccountsOwnerColumn() {
  if (migrated) return;
  try {
    await mysqlPool.query("ALTER TABLE email_accounts ADD COLUMN createdBy VARCHAR(64) NULL");
  } catch (err) {
    if (err.code !== "ER_DUP_FIELDNAME") throw err;
  }
  migrated = true;
}

// Per-account signature (rich HTML, added via the Compose modal's
// RichTextEditor) — inserted at send time with one click instead of
// retyping a sign-off on every email.
let signatureMigrated = false;
export async function ensureEmailAccountsSignatureColumn() {
  if (signatureMigrated) return;
  try {
    await mysqlPool.query("ALTER TABLE email_accounts ADD COLUMN signature MEDIUMTEXT NULL");
  } catch (err) {
    if (err.code !== "ER_DUP_FIELDNAME") throw err;
  }
  signatureMigrated = true;
}

// Explicit "use this exact account" override on a template — the purpose
// match alone picks the wrong one whenever two accounts share a purpose
// (nothing stops that, and Manage Purposes doesn't enforce uniqueness).
let templateAccountMigrated = false;
export async function ensureEmailTemplatesAccountColumn() {
  if (templateAccountMigrated) return;
  try {
    await mysqlPool.query("ALTER TABLE email_templates ADD COLUMN emailAccountGuid CHAR(36) NULL");
  } catch (err) {
    if (err.code !== "ER_DUP_FIELDNAME") throw err;
  }
  // Files that go out with EVERY mail sent from this template — JSON array of { filename, name, size }.
  try {
    await mysqlPool.query("ALTER TABLE email_templates ADD COLUMN attachments MEDIUMTEXT NULL");
  } catch (err) {
    if (err.code !== "ER_DUP_FIELDNAME") throw err;
  }
  // Which companies a template is for. No row and no companyGuid = every company. The older single
  // email_templates.companyGuid stays as the first company of the list, so templates saved before this keep working.
  await mysqlPool.query(`
    CREATE TABLE IF NOT EXISTS email_template_companies (
      templateGuid CHAR(36) NOT NULL,
      companyGuid CHAR(36) NOT NULL,
      PRIMARY KEY (templateGuid, companyGuid),
      INDEX idx_etc_company (companyGuid)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  templateAccountMigrated = true;
}

// JSON array of userIds Admin has explicitly granted access to this
// account's Inbox/Sent/Compose, on top of the creator — lets Admin share a
// webmail with a teammate without handing over its SMTP credentials
// (editing/deleting the account itself stays owner-or-Admin-only).
let sharedMigrated = false;
export async function ensureEmailAccountsSharedColumn() {
  if (sharedMigrated) return;
  try {
    await mysqlPool.query("ALTER TABLE email_accounts ADD COLUMN sharedWith MEDIUMTEXT NULL");
  } catch (err) {
    if (err.code !== "ER_DUP_FIELDNAME") throw err;
  }
  sharedMigrated = true;
}
