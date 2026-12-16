import { randomUUID } from "node:crypto";
import { mysqlPool } from "./db";
import { createNotification } from "./notifications";

// Backup reminder: remembers when the last backup was downloaded (Admin > Backup & Restore) and warns the Admins when it is older than
// the chosen number of days (default 7), or when no backup was ever downloaded. Settings live in app_settings.

const KEYS = {
  at: "last_backup_at",
  by: "last_backup_by",
  days: "backup_reminder_days",
};
export const DEFAULT_REMINDER_DAYS = 7;
export const MAX_REMINDER_DAYS = 365;

let ready = false;
async function ensureTable() {
  if (ready) return;
  await mysqlPool.query(`
    CREATE TABLE IF NOT EXISTS app_settings (
      guid CHAR(36) NOT NULL PRIMARY KEY,
      settingKey VARCHAR(100) NOT NULL,
      label VARCHAR(150) NULL,
      settingValue VARCHAR(255) NULL,
      valueType ENUM('number','string','boolean') NOT NULL DEFAULT 'string',
      description VARCHAR(500) NULL,
      updatedBy VARCHAR(100) NULL,
      updatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  ready = true;
}

async function getSetting(key) {
  await ensureTable();
  const [[row]] = await mysqlPool.query("SELECT settingValue FROM app_settings WHERE settingKey = ? LIMIT 1", [key]);
  return row ? row.settingValue : null;
}

async function putSetting(key, value, label, type, by) {
  await ensureTable();
  const [rows] = await mysqlPool.query("SELECT guid FROM app_settings WHERE settingKey = ? LIMIT 1", [key]);
  if (rows.length) await mysqlPool.query("UPDATE app_settings SET settingValue = ?, updatedBy = ? WHERE settingKey = ?", [String(value), by || "System", key]);
  else await mysqlPool.query("INSERT INTO app_settings (guid, settingKey, label, settingValue, valueType, updatedBy) VALUES (?, ?, ?, ?, ?, ?)", [randomUUID(), key, label, String(value), type, by || "System"]);
}

/** Call when a backup file was created for download. Never throws (a failed note must not fail the backup). */
export async function recordBackup(by) {
  try {
    await putSetting(KEYS.at, new Date().toISOString(), "Last backup taken at", "string", by);
    await putSetting(KEYS.by, by || "Unknown", "Last backup taken by", "string", by);
  } catch (err) {
    console.error("[backup] could not note the backup time:", err.message);
  }
}

export async function getBackupStatus() {
  const [at, by, days] = await Promise.all([getSetting(KEYS.at), getSetting(KEYS.by), getSetting(KEYS.days)]);
  const reminderDays = Number.isInteger(Number(days)) && Number(days) >= 1 ? Number(days) : DEFAULT_REMINDER_DAYS;
  const last = at ? new Date(at) : null;
  const valid = last && !Number.isNaN(last.getTime());
  const daysSince = valid ? Math.floor((Date.now() - last.getTime()) / 86400000) : null;
  return {
    lastBackupAt: valid ? last.toISOString() : null,
    lastBackupBy: valid ? by : null,
    daysSince,
    reminderDays,
    neverBackedUp: !valid,
    overdue: !valid || daysSince >= reminderDays,
  };
}

export async function setReminderDays(days, by) {
  const n = Number(days);
  if (!Number.isInteger(n) || n < 1 || n > MAX_REMINDER_DAYS) {
    const err = new Error(`Reminder days must be a whole number from 1 to ${MAX_REMINDER_DAYS}.`);
    err.status = 400;
    throw err;
  }
  await putSetting(KEYS.days, n, "Backup reminder after (days)", "number", by);
  return getBackupStatus();
}

/** Timer job (instrumentation.js): tells every Admin once a day while the backup is overdue. */
export async function sendBackupReminder() {
  const s = await getBackupStatus();
  if (!s.overdue) return { sent: false };
  const [[already]] = await mysqlPool.query("SELECT COUNT(*) AS c FROM notifications WHERE title = 'Database backup reminder' AND DATE(createdAt) = CURDATE()");
  if (already.c > 0) return { sent: false };
  await createNotification(mysqlPool, {
    targetRole: "Admin",
    title: "Database backup reminder",
    message: s.neverBackedUp
      ? "No database backup has been downloaded yet. Open Admin > Backup & Restore and download one."
      : `The last backup was ${s.daysSince} day${s.daysSince === 1 ? "" : "s"} ago (limit ${s.reminderDays}). Open Admin > Backup & Restore and download a new one.`,
    type: "warning",
    priority: "high",
    link: "/backupRestore",
  });
  return { sent: true };
}
