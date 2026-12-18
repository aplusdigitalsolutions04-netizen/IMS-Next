import { mysqlPool } from "./db";

// A single number that goes up by one whenever any API call has changed data. Every open browser asks for it every few seconds
// (GET /api/data-version) and downloads the big lists again only when it moved. It lives in the database (one row), so it is the same
// for every server process. Nothing here reads or writes real business data.
let ensured = false;
async function ensureTable() {
  if (ensured) return;
  await mysqlPool.query("CREATE TABLE IF NOT EXISTS app_data_version (id TINYINT NOT NULL PRIMARY KEY, version BIGINT NOT NULL DEFAULT 0, updatedAt TIMESTAMP NULL DEFAULT NULL)");
  await mysqlPool.query("INSERT IGNORE INTO app_data_version (id, version) VALUES (1, 0)");
  ensured = true;
}

export async function getDataVersion() {
  await ensureTable();
  const [[row]] = await mysqlPool.query("SELECT version FROM app_data_version WHERE id = 1");
  return Number(row?.version || 0);
}

// Called after every successful change. Never throws and never makes the request wait; changes arriving while a bump is running are merged into one more.
let running = false;
let again = false;
export function bumpDataVersion() {
  if (running) { again = true; return; }
  running = true;
  (async () => {
    try {
      do {
        again = false;
        await ensureTable();
        await mysqlPool.query("UPDATE app_data_version SET version = version + 1, updatedAt = NOW() WHERE id = 1");
      } while (again);
    } catch (err) {
      console.error("[dataVersion] could not bump:", err.message);
    } finally {
      running = false;
    }
  })();
}
