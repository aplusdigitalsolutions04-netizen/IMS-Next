import { randomUUID } from "crypto";
import { mysqlPool } from "@/lib/db";

// The "time filter" dropdown (Today / Last 7 Days / ...) used on Dashboard, Order Processing, Billing, Dispatch, Stock In and Damaged.
// The list lives here, in the database, and is edited in Settings > Time Filter; it is the same for every company. "Custom" is the one
// option that is not stored: it is always added by the screen itself.
//
// kind: all | today | yesterday | days (last N days including today) | this_month | last_month | this_year | this_fy | last_fy
export const KINDS = ["all", "today", "yesterday", "days", "this_month", "last_month", "this_year", "this_fy", "last_fy"];

// The options the screens already had; saved once, the first time, so they show up (and can then be edited or removed).
const EXISTING = [
  { optKey: "all", label: "All Time", kind: "all", days: null },
  { optKey: "today", label: "Today", kind: "today", days: null },
  { optKey: "yesterday", label: "Yesterday", kind: "yesterday", days: null },
  { optKey: "last7", label: "Last 7 Days", kind: "days", days: 7 },
  { optKey: "last30", label: "Last 30 Days", kind: "days", days: 30 },
  { optKey: "last60", label: "Last 60 Days", kind: "days", days: 60 },
  { optKey: "last365", label: "Last 1 Year", kind: "days", days: 365 },
];

let ensured = false;
async function ensureTable() {
  if (ensured) return;
  await mysqlPool.query(`
    CREATE TABLE IF NOT EXISTS day_filter_options (
      optKey VARCHAR(40) NOT NULL PRIMARY KEY,
      label VARCHAR(60) NOT NULL,
      kind VARCHAR(20) NOT NULL,
      days INT NULL,
      sortOrder INT NOT NULL DEFAULT 0,
      updatedBy VARCHAR(128) NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  // a marker row: tells "the existing options were already saved once", so removing every option later does not bring them back
  const [[seeded]] = await mysqlPool.query("SELECT COUNT(*) AS c FROM day_filter_options WHERE optKey = '__seeded'");
  if (!seeded.c) {
    const [[any]] = await mysqlPool.query("SELECT COUNT(*) AS c FROM day_filter_options");
    if (!any.c) {
      for (let i = 0; i < EXISTING.length; i += 1) {
        const o = EXISTING[i];
        await mysqlPool.query("INSERT INTO day_filter_options (optKey, label, kind, days, sortOrder) VALUES (?,?,?,?,?)", [o.optKey, o.label, o.kind, o.days, i]);
      }
    }
    await mysqlPool.query("INSERT IGNORE INTO day_filter_options (optKey, label, kind, days, sortOrder) VALUES ('__seeded', '', 'meta', NULL, -1)");
  }
  ensured = true;
}

export async function listDayFilterOptions() {
  await ensureTable();
  const [rows] = await mysqlPool.query("SELECT optKey AS `key`, label, kind, days FROM day_filter_options WHERE optKey <> '__seeded' ORDER BY sortOrder ASC, label ASC");
  return rows.map((r) => ({ key: r.key, label: r.label, kind: r.kind, days: r.days == null ? null : Number(r.days) }));
}

/** Replaces the whole list. items: [{ key?, label, kind, days? }] in the order wanted. Returns the saved list. */
export async function saveDayFilterOptions(items, actor) {
  await ensureTable();
  const clean = [];
  const seen = new Set();
  for (const it of Array.isArray(items) ? items : []) {
    const label = String(it?.label || "").trim().slice(0, 60);
    if (!label) throw Object.assign(new Error("Every option needs a name."), { status: 400 });
    const kind = KINDS.includes(it?.kind) ? it.kind : null;
    if (!kind) throw Object.assign(new Error(`Pick what "${label}" means.`), { status: 400 });
    let days = null;
    if (kind === "days") {
      days = Math.floor(Number(it.days));
      if (!(days >= 1 && days <= 3650)) throw Object.assign(new Error(`"${label}": the number of days must be between 1 and 3650.`), { status: 400 });
    }
    let key = String(it?.key || "").trim().replace(/[^A-Za-z0-9_]/g, "").slice(0, 40);
    if (!key || key === "custom" || key === "__seeded" || seen.has(key)) key = `d_${randomUUID().slice(0, 8)}`;
    seen.add(key);
    clean.push({ key, label, kind, days });
  }
  if (!clean.length) throw Object.assign(new Error("Keep at least one option."), { status: 400 });
  const conn = await mysqlPool.getConnection();
  try {
    await conn.beginTransaction();
    await conn.query("DELETE FROM day_filter_options WHERE optKey <> '__seeded'");
    for (let i = 0; i < clean.length; i += 1) {
      const o = clean[i];
      await conn.query("INSERT INTO day_filter_options (optKey, label, kind, days, sortOrder, updatedBy) VALUES (?,?,?,?,?,?)", [o.key, o.label, o.kind, o.days, i, actor || null]);
    }
    await conn.commit();
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
  return listDayFilterOptions();
}
