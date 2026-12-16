import { mysqlPool } from "@/lib/db";
import { courierContext } from "@/lib/courierContext";

// A short history of every call IMS makes to Delhivery (B2C and B2B): when, which call, the answer's HTTP status, how long it
// took and the error text if it failed. Only what is needed to see "is the connection working?" is kept: no request body, no
// answer body, no token or password. Rows older than 30 days are removed. Kept per company (the one the request belongs to).
let ensured = false;
async function ensure() {
  if (ensured) return;
  await mysqlPool.query(`
    CREATE TABLE IF NOT EXISTS delhivery_api_log (
      id CHAR(36) NOT NULL PRIMARY KEY,
      companyGuid CHAR(36) NULL,
      calledAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
      service VARCHAR(8) NOT NULL,
      kind VARCHAR(12) NOT NULL,
      method VARCHAR(8) NOT NULL,
      path VARCHAR(300) NOT NULL,
      status INT NULL,
      ok TINYINT(1) NOT NULL DEFAULT 0,
      ms INT NULL,
      message VARCHAR(500) NULL,
      INDEX idx_dl_company (companyGuid, calledAt)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  await mysqlPool.query("DELETE FROM delhivery_api_log WHERE calledAt < NOW() - INTERVAL 30 DAY").catch(() => {});
  ensured = true;
}

// The address without its query string (a query can carry a waybill or phone number) and without the host.
const pathOf = (url) => String(url || "").replace(/^https?:\/\/[^/]+/i, "").split("?")[0].slice(0, 300);

/** c: { service: "B2C"|"B2B", kind: "login"|"request", method, url, status, ms, message }. Never throws. */
export async function logDelhiveryCall(c) {
  try {
    await ensure();
    await mysqlPool.query(
      "INSERT INTO delhivery_api_log (id, companyGuid, service, kind, method, path, status, ok, ms, message) VALUES (UUID(),?,?,?,?,?,?,?,?,?)",
      [courierContext()?.companyGuid || null, c.service, c.kind || "request", String(c.method || "GET").toUpperCase().slice(0, 8), pathOf(c.url), c.status ?? null,
        c.status && c.status >= 200 && c.status < 300 ? 1 : 0, c.ms ?? null, c.message ? String(c.message).replace(/\s+/g, " ").slice(0, 500) : null]);
  } catch (err) {
    console.error("[delhivery] could not write the call log:", err.message);
  }
}

export async function listDelhiveryLog(companyGuid, { limit = 100, service = "", onlyFailed = false } = {}) {
  await ensure();
  const n = Math.min(Math.max(Number(limit) || 100, 1), 500);
  const where = ["companyGuid <=> ?"]; const args = [companyGuid];
  if (service === "B2C" || service === "B2B") { where.push("service = ?"); args.push(service); }
  if (onlyFailed) where.push("ok = 0");
  const [rows] = await mysqlPool.query(`SELECT id, calledAt, service, kind, method, path, status, ok, ms, message FROM delhivery_api_log WHERE ${where.join(" AND ")} ORDER BY calledAt DESC LIMIT ${n}`, args);
  const [[sum]] = await mysqlPool.query(
    "SELECT COUNT(*) AS total, SUM(ok = 1) AS okCount, SUM(ok = 0) AS failed, MAX(CASE WHEN ok = 1 THEN calledAt END) AS lastOk, MAX(CASE WHEN ok = 0 THEN calledAt END) AS lastFail FROM delhivery_api_log WHERE companyGuid <=> ? AND calledAt > NOW() - INTERVAL 7 DAY",
    [companyGuid]);
  return { rows, summary: { total: Number(sum.total || 0), ok: Number(sum.okCount || 0), failed: Number(sum.failed || 0), lastOk: sum.lastOk, lastFail: sum.lastFail } };
}

export async function clearDelhiveryLog(companyGuid) {
  await ensure();
  const [r] = await mysqlPool.query("DELETE FROM delhivery_api_log WHERE companyGuid <=> ?", [companyGuid]);
  return Number(r?.affectedRows || 0);
}
