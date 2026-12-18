import { mysqlPool } from "./db";

// Remarks written at a stage of the order: Billing remarks and Dispatch remarks (the order's own remarks, `orders.remarks`, stay as they are).
// Everyone who opens the order sees both, so the next stage reads what the previous one wrote. Columns are added on first use.
let ensured = false;
export async function ensureOrderRemarksColumns() {
  if (ensured) return;
  // sendBackReason / By / At: why Dispatch sent the order back to Billing. Kept apart from `remarks` so editing the order's remarks
  // can never wipe it; it is cleared when the order leaves "Send for Billing".
  for (const [col, type] of [["billingRemarks", "TEXT"], ["dispatchRemarks", "TEXT"], ["sendBackReason", "TEXT"], ["sendBackBy", "VARCHAR(128)"], ["sendBackAt", "DATETIME"]]) {
    const [found] = await mysqlPool.query("SHOW COLUMNS FROM orders LIKE ?", [col]);
    if (!found.length) await mysqlPool.query(`ALTER TABLE orders ADD COLUMN ${col} ${type} NULL`);
  }
  ensured = true;
}
