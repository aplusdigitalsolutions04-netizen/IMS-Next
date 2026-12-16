import { mysqlPool } from "./db";

// "Payment Received Date" is optional in Billing, so payments.paymentDate has to accept NULL. The table was created
// outside this repo, so on the first payment saved without a date the column is checked and, if it is NOT NULL,
// relaxed (keeping its own type). Same lazy self-migrating pattern as the other lib/*Migration.js helpers.
let ensured = false;
export async function ensurePaymentDateNullable() {
  if (ensured) return;
  const [[col]] = await mysqlPool.query(
    "SELECT IS_NULLABLE AS nullable, COLUMN_TYPE AS type FROM information_schema.columns WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'payments' AND COLUMN_NAME = 'paymentDate'"
  );
  if (col && col.nullable === "NO") {
    await mysqlPool.query(`ALTER TABLE payments MODIFY COLUMN paymentDate ${col.type} NULL`);
  }
  ensured = true;
}
