import { randomUUID } from "node:crypto";
import { mysqlPool } from "./db";

// Small key/value settings in the app_settings table (the same table the Data Retention page uses).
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

export async function getSetting(key, fallback = null) {
  await ensureTable();
  const [[row]] = await mysqlPool.query("SELECT settingValue FROM app_settings WHERE settingKey = ? LIMIT 1", [key]);
  return row && row.settingValue !== null ? row.settingValue : fallback;
}

export async function putSetting(key, value, { label = key, type = "string", by = "System" } = {}) {
  await ensureTable();
  const [rows] = await mysqlPool.query("SELECT guid FROM app_settings WHERE settingKey = ? LIMIT 1", [key]);
  if (rows.length) await mysqlPool.query("UPDATE app_settings SET settingValue = ?, updatedBy = ? WHERE settingKey = ?", [String(value), by, key]);
  else await mysqlPool.query("INSERT INTO app_settings (guid, settingKey, label, settingValue, valueType, updatedBy) VALUES (?, ?, ?, ?, ?, ?)", [randomUUID(), key, label, String(value), type, by]);
}
