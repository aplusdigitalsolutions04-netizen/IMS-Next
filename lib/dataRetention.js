import { randomUUID } from "node:crypto";
import { mysqlPool } from "./db";

// How long notifications and API logs are kept before they are deleted automatically.
// The number of days is chosen on the "Data Retention" settings page and stored in app_settings;
// 0 means "never delete". Cleanup runs about every 6 hours (instrumentation.js and, as a fallback, when an
// API log is written) and in small batches so it never holds a long lock on a big table.

export const RETENTION_SETTINGS = [
  {
    key: "notification_retention_days", field: "notificationDays", label: "Notifications: delete after (days)", def: 0,
    description: "Notification messages older than this many days are deleted for everyone, read or unread. 0 = never delete.",
  },
  {
    key: "api_log_retention_days", field: "apiLogDays", label: "API logs (successful calls): delete after (days)", def: Number(process.env.API_LOG_KEEP_DAYS || 45),
    description: "Successful API calls older than this many days are deleted. 0 = never delete.",
  },
  {
    key: "api_log_error_retention_days", field: "apiLogErrorDays", label: "API logs (errors): delete after (days)", def: Number(process.env.API_LOG_KEEP_ERROR_DAYS || 120),
    description: "Failed API calls (errors) are kept longer, so a problem can still be investigated. 0 = never delete.",
  },
  {
    // not a delete rule: how long the file links inside a downloaded Order Processing Excel keep working (lib/signedLinks.js)
    key: "excel_link_expiry_days", field: "excelLinkDays", label: "Excel file links: valid for (days)", def: 30,
    description: "File links inside an Order Processing Excel download stop opening this many days after the download. People who got the Excel need a fresh export after that. 0 = links never expire.",
  },
];

export const MAX_DAYS = 3650;
const BATCH = 5000;
const EVERY_MS = 6 * 60 * 60 * 1000;
const g = globalThis;

let ensured = false;
export async function ensureRetentionSettings() {
  if (ensured) return;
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
  for (const s of RETENTION_SETTINGS) {
    const [rows] = await mysqlPool.query("SELECT guid FROM app_settings WHERE settingKey = ?", [s.key]);
    if (!rows.length) {
      await mysqlPool.query(
        "INSERT INTO app_settings (guid, settingKey, label, settingValue, valueType, description, updatedBy) VALUES (?, ?, ?, ?, 'number', ?, 'system')",
        [randomUUID(), s.key, s.label, String(s.def), s.description]
      );
    }
  }
  // The delete below filters on createdAt, so give notifications an index for it (api_request_logs already has one).
  try {
    await mysqlPool.query("ALTER TABLE notifications ADD INDEX idx_notifications_createdAt (createdAt)");
  } catch (err) {
    if (err.code !== "ER_DUP_KEYNAME") console.error("[retention] could not add notifications index:", err.message);
  }
  ensured = true;
}

/** The days to keep each kind of data ({ notificationDays, apiLogDays, apiLogErrorDays }); 0 = never delete. */
export async function getRetentionDays() {
  await ensureRetentionSettings();
  const [rows] = await mysqlPool.query("SELECT settingKey, settingValue FROM app_settings WHERE settingKey IN (?)", [RETENTION_SETTINGS.map((s) => s.key)]);
  const byKey = new Map(rows.map((r) => [r.settingKey, Number(r.settingValue)]));
  return Object.fromEntries(RETENTION_SETTINGS.map((s) => {
    const v = byKey.get(s.key);
    return [s.field, Number.isInteger(v) && v >= 0 ? v : s.def];
  }));
}

/** Save the days. Each must be a whole number from 0 (never delete) to 3650. */
export async function setRetentionDays(values, by) {
  await ensureRetentionSettings();
  for (const s of RETENTION_SETTINGS) {
    const raw = values?.[s.field];
    if (raw === undefined) continue;
    const n = Number(raw);
    if (raw === "" || raw === null || !Number.isInteger(n) || n < 0 || n > MAX_DAYS) {
      const err = new Error(`${s.label} must be a whole number from 0 to ${MAX_DAYS} (0 = never delete).`);
      err.status = 400;
      throw err;
    }
    await mysqlPool.query("UPDATE app_settings SET settingValue = ?, updatedBy = ? WHERE settingKey = ?", [String(n), by || "Admin", s.key]);
  }
  return getRetentionDays();
}

async function deleteInBatches(sql, params) {
  let total = 0;
  for (let i = 0; i < 200; i++) {
    const [res] = await mysqlPool.query(`${sql} LIMIT ${BATCH}`, params);
    total += res.affectedRows || 0;
    if ((res.affectedRows || 0) < BATCH) break;
  }
  return total;
}

export async function purgeNotifications(days) {
  if (!days) return 0;
  return deleteInBatches("DELETE FROM notifications WHERE createdAt < NOW() - INTERVAL ? DAY", [days]);
}

export async function purgeApiLogs(okDays, errorDays) {
  let total = 0;
  if (okDays) total += await deleteInBatches("DELETE FROM api_request_logs WHERE isError = 0 AND createdAt < NOW() - INTERVAL ? DAY", [okDays]);
  if (errorDays) total += await deleteInBatches("DELETE FROM api_request_logs WHERE isError = 1 AND createdAt < NOW() - INTERVAL ? DAY", [errorDays]);
  return total;
}

/** Delete everything past its retention days now. Returns how many rows went. */
export async function runRetentionCleanup() {
  const d = await getRetentionDays();
  const notifications = await purgeNotifications(d.notificationDays);
  const apiLogs = await purgeApiLogs(d.apiLogDays, d.apiLogErrorDays);
  return { notifications, apiLogs };
}

/** runRetentionCleanup at most once every 6 hours per server process; never throws. */
export async function maybeRunRetentionCleanup() {
  if (Date.now() - (g.__imsRetentionLastRun || 0) < EVERY_MS) return null;
  g.__imsRetentionLastRun = Date.now();
  try {
    return await runRetentionCleanup();
  } catch (err) {
    console.error("[retention] cleanup failed:", err.message);
    return null;
  }
}

/** Row counts and the oldest row, shown next to the settings. */
export async function getRetentionStats() {
  const [[n]] = await mysqlPool.query("SELECT COUNT(*) AS total, MIN(createdAt) AS oldest FROM notifications");
  const [[a]] = await mysqlPool.query("SELECT COUNT(*) AS total, MIN(createdAt) AS oldest FROM api_request_logs");
  return { notifications: { total: Number(n.total), oldest: n.oldest }, apiLogs: { total: Number(a.total), oldest: a.oldest } };
}
