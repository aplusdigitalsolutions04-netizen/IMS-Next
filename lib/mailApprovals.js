import { randomUUID } from "crypto";
import { mysqlPool } from "./db";
import { ApiError } from "./auth";
import { getSetting, putSetting } from "./appSettings";
import { createNotification } from "./notifications";
import { sendMail } from "./mailer";

// Mails the system sends BY ITSELF (low stock alerts, Billing / Dispatch reminders) can be set to ask first: instead of going out at once,
// each one waits on the "Mails to approve" page with a Send / Don't send button. Mails a person writes and sends (compose, templates,
// the contract workflow's Send Email) are not touched: that person already pressed Send. The login OTP always goes at once.
export const MAIL_KINDS = {
  low_stock: "Low stock alert mails",
  order_stage: "Billing and Dispatch reminder mails",
  workflow_reminder: "Contract workflow stage reminder mails",
};
const KEY = (kind) => `mail_ask_${kind}`;

let ensured = false;
async function ensureTable() {
  if (ensured) return;
  await mysqlPool.query(`
    CREATE TABLE IF NOT EXISTS mail_approvals (
      guid CHAR(36) NOT NULL PRIMARY KEY,
      companyGuid CHAR(36) NULL,
      kind VARCHAR(30) NOT NULL,
      purpose VARCHAR(40) NOT NULL DEFAULT 'general',
      toAddress VARCHAR(500) NOT NULL,
      subject VARCHAR(300) NOT NULL,
      bodyHtml MEDIUMTEXT NOT NULL,
      status VARCHAR(12) NOT NULL DEFAULT 'pending',
      error VARCHAR(500) NULL,
      createdAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      decidedAt DATETIME NULL,
      decidedBy VARCHAR(120) NULL,
      INDEX idx_ma_company (companyGuid, status, createdAt)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  ensured = true;
}

export async function getAskSettings() {
  const out = {};
  for (const k of Object.keys(MAIL_KINDS)) out[k] = (await getSetting(KEY(k), "false")) === "true";
  return out;
}

export async function saveAskSettings(values, by) {
  for (const k of Object.keys(MAIL_KINDS)) {
    if (!(k in (values || {}))) continue;
    await putSetting(KEY(k), values[k] ? "true" : "false", { label: `Ask before sending: ${MAIL_KINDS[k]}`, type: "boolean", by });
  }
  return getAskSettings();
}

/** Sends the mail now, or (when this kind is set to ask first) keeps it for a Send / Don't send decision. Returns { sent } or { queued }. */
export async function sendOrAsk({ kind, companyGuid, purpose = "general", to, subject, bodyHtml }) {
  if ((await getSetting(KEY(kind), "false")) !== "true") {
    await sendMail({ companyGuid, purpose, to, subject, bodyHtml });
    return { sent: true };
  }
  await ensureTable();
  const [[{ waiting }]] = await mysqlPool.query("SELECT COUNT(*) AS waiting FROM mail_approvals WHERE status = 'pending' AND (companyGuid <=> ?)", [companyGuid || null]);
  await mysqlPool.query(
    "INSERT INTO mail_approvals (guid, companyGuid, kind, purpose, toAddress, subject, bodyHtml) VALUES (?,?,?,?,?,?,?)",
    [randomUUID(), companyGuid || null, kind, purpose, String(to).slice(0, 500), String(subject).slice(0, 300), String(bodyHtml)]
  );
  // one heads-up when the first mail starts waiting (not one per mail)
  if (!Number(waiting)) {
    await createNotification(mysqlPool, {
      targetRole: "Admin", companyGuid, title: "A mail is waiting for your OK",
      message: `${MAIL_KINDS[kind] || "A mail"}: "${String(subject).slice(0, 120)}". Open Mails to approve to send it or not.`,
      type: "info", priority: "medium", link: "/mailApprovals",
    }).catch(() => {});
  }
  return { queued: true };
}

export async function listApprovals(companyGuid) {
  await ensureTable();
  const [pending] = await mysqlPool.query(
    "SELECT guid, kind, toAddress, subject, bodyHtml, createdAt, error FROM mail_approvals WHERE status = 'pending' AND (companyGuid <=> ?) ORDER BY createdAt DESC LIMIT 200", [companyGuid || null]);
  const [recent] = await mysqlPool.query(
    "SELECT guid, kind, toAddress, subject, status, decidedAt, decidedBy FROM mail_approvals WHERE status <> 'pending' AND (companyGuid <=> ?) ORDER BY decidedAt DESC LIMIT 30", [companyGuid || null]);
  return { pending, recent };
}

/** action: "send" | "skip". One mail, or every waiting mail of the company when guid is omitted. */
export async function decideApprovals({ guid, companyGuid, action, user }) {
  await ensureTable();
  if (!["send", "skip"].includes(action)) throw new ApiError(400, "Unknown action.");
  const [rows] = guid
    ? await mysqlPool.query("SELECT * FROM mail_approvals WHERE guid = ? AND status = 'pending' AND (companyGuid <=> ?)", [guid, companyGuid || null])
    : await mysqlPool.query("SELECT * FROM mail_approvals WHERE status = 'pending' AND (companyGuid <=> ?) ORDER BY createdAt ASC LIMIT 200", [companyGuid || null]);
  if (guid && !rows.length) throw new ApiError(404, "This mail is no longer waiting (someone may have decided already).");
  const by = user.fullName || user.username || "";
  let sent = 0, skipped = 0, failed = 0, lastError = "";
  for (const r of rows) {
    // claim it first so two people pressing at once cannot send it twice
    const [claim] = await mysqlPool.query("UPDATE mail_approvals SET status = 'working' WHERE guid = ? AND status = 'pending'", [r.guid]);
    if (!claim.affectedRows) continue;
    if (action === "skip") {
      await mysqlPool.query("UPDATE mail_approvals SET status = 'skipped', decidedAt = NOW(), decidedBy = ? WHERE guid = ?", [by, r.guid]);
      skipped += 1;
      continue;
    }
    try {
      await sendMail({ companyGuid: r.companyGuid, purpose: r.purpose, to: r.toAddress, subject: r.subject, bodyHtml: r.bodyHtml });
      await mysqlPool.query("UPDATE mail_approvals SET status = 'sent', error = NULL, decidedAt = NOW(), decidedBy = ? WHERE guid = ?", [by, r.guid]);
      sent += 1;
    } catch (err) {
      lastError = String(err.message || "The mail could not be sent.").slice(0, 400);
      await mysqlPool.query("UPDATE mail_approvals SET status = 'pending', error = ? WHERE guid = ?", [lastError, r.guid]); // stays waiting, with the reason
      failed += 1;
    }
  }
  if (guid && failed) throw new ApiError(502, `The mail was not sent. ${lastError}`);
  return { sent, skipped, failed, lastError };
}
