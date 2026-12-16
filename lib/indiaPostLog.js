import { mysqlPool } from "@/lib/db";
import { courierContext } from "@/lib/courierContext";
import { getCourierValues } from "@/lib/courierSettings";

// Every call to the India Post API is written here (the request and India Post's answer), so the answers can be downloaded as a test
// report and sent to India Post for UAT verification. Passwords and tokens are hidden, the Authorization header is never stored, and
// rows older than 60 days are removed. Kept per company (the one the request belongs to).
// The background tracking refresh (every few hours) is NOT logged, only calls made from the screens and the UAT test.
let ensured = false;
async function ensure() {
  if (ensured) return;
  await mysqlPool.query(`
    CREATE TABLE IF NOT EXISTS india_post_api_log (
      id CHAR(36) NOT NULL PRIMARY KEY,
      companyGuid CHAR(36) NULL,
      calledAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
      api VARCHAR(60) NOT NULL,
      method VARCHAR(8) NOT NULL,
      url VARCHAR(600) NOT NULL,
      request LONGTEXT NULL,
      status INT NULL,
      ok TINYINT(1) NOT NULL DEFAULT 0,
      response LONGTEXT NULL,
      ms INT NULL,
      INDEX idx_ipl_company (companyGuid, calledAt)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  await mysqlPool.query("DELETE FROM india_post_api_log WHERE calledAt < NOW() - INTERVAL 60 DAY").catch(() => {});
  ensured = true;
}

/** Readable name of the India Post API a URL belongs to. */
export function apiNameOf(url) {
  const u = String(url).toLowerCase();
  if (u.includes("/access/login")) return "1. Login (token)";
  if (u.includes("/pincode-search")) return "2. Pincode search";
  if (u.includes("/speed-post/tariffs")) return "3. Tariff - Speed Post";
  if (u.includes("/business-parcel-tariff")) return "4. Tariff - Business Parcel";
  if (u.includes("/process-articles")) return "5. Bulk booking";
  if (u.includes("/label/create")) return "6. Address label";
  if (u.includes("/tracking/bulk")) return "7. Tracking";
  return "8. Other";
}

const hideSecrets = (s) => s.replace(/("(?:access_token|refresh_token|id_token|token|password)"\s*:\s*")[^"]*(")/gi, "$1[hidden]$2");
const clip = (v, max = 30000) => {
  const raw = typeof v === "string" ? v : JSON.stringify(v ?? null);
  const s = hideSecrets(raw);
  return s.length > max ? `${s.slice(0, max)}... [cut, ${s.length} characters in all]` : s;
};

export async function logApiCall(c) {
  try {
    await ensure();
    await mysqlPool.query(
      "INSERT INTO india_post_api_log (id, companyGuid, api, method, url, request, status, ok, response, ms) VALUES (UUID(),?,?,?,?,?,?,?,?,?)",
      [courierContext()?.companyGuid || null, apiNameOf(c.url), c.method, String(c.url).slice(0, 600), c.request === undefined ? null : clip(c.request), c.status ?? null,
        c.status && c.status >= 200 && c.status < 300 ? 1 : 0, c.response === undefined ? null : clip(c.response), c.ms ?? null]);
  } catch (err) {
    console.error("[india-post] could not write the API log:", err.message);
  }
}

export async function listLog(companyGuid, limit = 40) {
  await ensure();
  const n = Math.min(Math.max(Number(limit) || 40, 1), 500);
  const [rows] = await mysqlPool.query(`SELECT id, calledAt, api, method, url, status, ok, ms FROM india_post_api_log WHERE companyGuid <=> ? ORDER BY calledAt DESC LIMIT ${n}`, [companyGuid]);
  return rows;
}

export async function clearLog(companyGuid) {
  await ensure();
  const [r] = await mysqlPool.query("DELETE FROM india_post_api_log WHERE companyGuid <=> ?", [companyGuid]);
  return Number(r?.affectedRows || 0);
}

async function reportRows(companyGuid, mode) {
  await ensure();
  if (mode === "all") return (await mysqlPool.query("SELECT * FROM india_post_api_log WHERE companyGuid <=> ? ORDER BY calledAt ASC LIMIT 2000", [companyGuid]))[0];
  return (await mysqlPool.query(
    `SELECT l.* FROM india_post_api_log l JOIN (SELECT api, MAX(calledAt) AS at FROM india_post_api_log WHERE companyGuid <=> ? GROUP BY api) m
       ON m.api = l.api AND m.at = l.calledAt WHERE l.companyGuid <=> ? ORDER BY l.api ASC`, [companyGuid, companyGuid]))[0];
}

const pretty = (s) => { if (!s) return "(empty)"; try { return JSON.stringify(JSON.parse(s), null, 2); } catch { return s; } };
const parsed = (s) => { if (!s) return null; try { return JSON.parse(s); } catch { return s; } };

/** The log as a downloadable test report: the latest call of each API ("latest") or every call ("all"), as text or JSON. */
export async function buildReport(companyGuid, mode, format) {
  const rows = await reportRows(companyGuid, mode);
  const v = await getCourierValues("indiapost").catch(() => ({}));
  const stamp = new Date().toISOString().slice(0, 10);
  if (format === "json") {
    return {
      body: JSON.stringify({
        title: "India Post (DOP) UAT API test responses", generatedAt: new Date().toISOString(), baseUrl: v.baseUrl || "", customerId: v.customerId || "",
        calls: rows.map((r) => ({ api: r.api, calledAt: r.calledAt, method: r.method, url: r.url, request: parsed(r.request), httpStatus: r.status, response: parsed(r.response), ms: r.ms })),
      }, null, 2),
      type: "application/json", filename: `india-post-uat-test-responses-${stamp}.json`,
    };
  }
  const lines = [
    "INDIA POST (DOP) - UAT API TEST RESPONSES", `Generated: ${new Date().toISOString()}`, `API base URL: ${v.baseUrl || "(default UAT)"}`, `Customer ID: ${v.customerId || "-"}`,
    `Calls included: ${rows.length} (${mode === "latest" ? "latest call of each API" : "every call, oldest first"})`, "Authorization header (Bearer token) and the password are not included.", "",
  ];
  for (const r of rows) {
    lines.push("=".repeat(78), `${r.api}`, "=".repeat(78), `Time:    ${new Date(r.calledAt).toISOString()}`, `Request: ${r.method} ${r.url}`,
      `HTTP:    ${r.status ?? "-"}${r.ms != null ? `   (${r.ms} ms)` : ""}`, "Request body:", pretty(r.request), "Response:", pretty(r.response), "");
  }
  return { body: lines.join("\n"), type: "text/plain; charset=utf-8", filename: `india-post-uat-test-responses-${stamp}.txt` };
}
