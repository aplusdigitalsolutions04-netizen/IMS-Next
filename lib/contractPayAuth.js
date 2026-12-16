import { mysqlPool } from "./db";

// The Paying Authority's email of a contract (the address the payment mail goes to). Added to `contracts` the first time it is needed.
let ensured = false;
export async function ensureContractPaymentAuthority() {
  if (ensured) return;
  const [found] = await mysqlPool.query("SHOW COLUMNS FROM contracts LIKE 'paymentAuthorityEmail'");
  if (!found.length) await mysqlPool.query("ALTER TABLE contracts ADD COLUMN paymentAuthorityEmail VARCHAR(255) NULL");
  ensured = true;
}
