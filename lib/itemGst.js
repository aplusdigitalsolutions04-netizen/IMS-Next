import { mysqlPool } from "@/lib/db";
import { columnInfo } from "@/lib/dbColumns";

// GST rate of an Item Master item, and the HSN code -> GST link: items that share an HSN code share a GST rate, so once one of them
// has it the others (and any new item with that HSN) are filled by themselves.
let ready = false;
export async function ensureGstColumn() {
  if (ready) return;
  if (!(await columnInfo("inventoryitemmaster", "gstRate")).exists) await mysqlPool.query("ALTER TABLE inventoryitemmaster ADD COLUMN gstRate DECIMAL(5,2) NULL");
  ready = true;
}

/** "8443 32.10" and "84433210" are the same code. */
export const normHsn = (v) => String(v || "").replace(/[\s.\-]/g, "");

// The same code with the spaces / dots / dashes taken out, as SQL
const HSN_SQL = "REPLACE(REPLACE(REPLACE(hsnCode, ' ', ''), '.', ''), '-', '')";

/** A GST rate as a number 0..100, null for empty, or throws a 400 message for something else. */
export function parseGst(v) {
  if (v === undefined || v === null || String(v).trim() === "") return null;
  const n = Number(String(v).replace("%", "").trim());
  if (!Number.isFinite(n) || n < 0 || n > 100) throw Object.assign(new Error("GST must be a number from 0 to 100."), { status: 400 });
  return Math.round(n * 100) / 100;
}

/** The GST rate most items with this HSN code already use: { gstRate, count } (gstRate null when none has one). */
export async function gstForHsn(companyGuid, hsn) {
  await ensureGstColumn();
  const code = normHsn(hsn);
  if (code.length < 4) return { gstRate: null, count: 0 };
  const [rows] = await mysqlPool.query(
    `SELECT gstRate, COUNT(*) AS n FROM inventoryitemmaster
      WHERE isDeleted = 0 AND companyGuid = ? AND gstRate IS NOT NULL AND ${HSN_SQL} = ? GROUP BY gstRate ORDER BY n DESC, gstRate DESC LIMIT 1`,
    [companyGuid, code]
  );
  return rows[0] ? { gstRate: Number(rows[0].gstRate), count: Number(rows[0].n) } : { gstRate: null, count: 0 };
}

/** Gives `rate` to every other item with this HSN that has no GST yet. Returns how many were filled. */
export async function fillGstForHsn(companyGuid, hsn, rate, exceptItemId) {
  await ensureGstColumn();
  const code = normHsn(hsn);
  if (code.length < 4 || rate == null) return 0;
  const [res] = await mysqlPool.query(
    `UPDATE inventoryitemmaster SET gstRate = ? WHERE isDeleted = 0 AND companyGuid = ? AND gstRate IS NULL AND ${HSN_SQL} = ? AND itemId <> ?`,
    [rate, companyGuid, code, exceptItemId || ""]
  );
  return res.affectedRows || 0;
}
