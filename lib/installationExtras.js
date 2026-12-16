import { mysqlPool } from "./db";
import { ApiError } from "./auth";

// Extra installation money and the installation report, kept on the order's own installation row (order_installations):
//   installationIncluded  1 = the installation amount is part of what the customer is billed (it is added to the order
//                         total in Billing); 0 = billed separately / not charged, nothing is added.
//   installationExtras    JSON list of { label, amount }: material and labour beyond the basic charge
//                         (pipe, cable, technician, ...), so it is clear where each rupee went.
//   installationReport    filename of the uploaded installation report.
// Added lazily the first time installation data is touched, like the other lib/*Migration.js helpers.
let ensured = false;
export async function ensureInstallationExtras() {
  if (ensured) return;
  for (const [col, ddl] of [
    ["installationIncluded", "TINYINT(1) NOT NULL DEFAULT 0"],
    ["installationExtras", "TEXT NULL"],
    ["installationReport", "TEXT NULL"], // one file name, or a JSON list of file names (lib/installationReports.js)
  ]) {
    const [found] = await mysqlPool.query("SHOW COLUMNS FROM order_installations LIKE ?", [col]);
    if (!found.length) await mysqlPool.query(`ALTER TABLE order_installations ADD COLUMN ${col} ${ddl}`);
  }
  // older databases made it VARCHAR(255): several report names need more room
  const [[rep]] = await mysqlPool.query("SELECT DATA_TYPE AS t FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'order_installations' AND COLUMN_NAME = 'installationReport'");
  if (rep && String(rep.t).toLowerCase() === "varchar") await mysqlPool.query("ALTER TABLE order_installations MODIFY COLUMN installationReport TEXT NULL");
  ensured = true;
}

/** The extras list sent by the form, checked and trimmed. Returns the JSON text to store (null = none). */
export function cleanInstallationExtras(input) {
  if (input === undefined) return undefined;
  const list = Array.isArray(input) ? input : [];
  if (list.length > 30) throw new ApiError(400, "At most 30 extra installation items are allowed.");
  const out = [];
  for (const row of list) {
    const label = String(row?.label || "").trim().slice(0, 100);
    const amount = Number(row?.amount);
    if (!label && !(amount > 0)) continue; // an empty row is just dropped
    if (!label) throw new ApiError(400, "Every extra installation amount needs a name (for example Pipe, Cable, Technician).");
    if (!Number.isFinite(amount) || amount < 0) throw new ApiError(400, `Extra "${label}" has an invalid amount.`);
    out.push({ label, amount: Math.round(amount * 100) / 100 });
  }
  return out.length ? JSON.stringify(out) : null;
}
