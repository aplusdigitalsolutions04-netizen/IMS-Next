import { mysqlPool } from "./db";

// Lazily creates the Stock Transfer (company to company) tables - same self-migrating pattern as
// lib/ecomMigration.js. DDL must run before any transaction starts.
//
// stock_transfers      one row per transfer; fromCompanyGuid sends, toCompanyGuid receives
// stock_transfer_items one row per item line (the sender's variant, qty, price set by Billing, the receiver's variant)
// stock_transfer_serials one row per serial number sent (the receiver ticks each one when checking)
// stock_transfer_events history of everything that happened to a transfer
let ensured = false;
export async function ensureStockTransferTables() {
  if (ensured) return;
  const create = (sql) => mysqlPool.query(`${sql} ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);

  await create(`
    CREATE TABLE IF NOT EXISTS stock_transfers (
      guid CHAR(36) NOT NULL PRIMARY KEY,
      seq INT NOT NULL AUTO_INCREMENT,
      transferNo VARCHAR(32) NULL,
      fromCompanyGuid CHAR(36) NOT NULL,
      toCompanyGuid CHAR(36) NOT NULL,
      status VARCHAR(24) NOT NULL DEFAULT 'draft',
      remark VARCHAR(1000) NULL,
      stockOutId VARCHAR(255) NULL,
      invoiceNo VARCHAR(100) NULL,
      invoiceDate DATE NULL,
      invoiceFile VARCHAR(255) NULL,
      challanFile VARCHAR(255) NULL,
      ewayBillFile VARCHAR(255) NULL,
      totalValue DECIMAL(14,2) NOT NULL DEFAULT 0,
      createdBy VARCHAR(128) NULL,
      createdAt DATETIME DEFAULT CURRENT_TIMESTAMP,
      sentToBillingAt DATETIME NULL,
      billedBy VARCHAR(128) NULL,
      billedAt DATETIME NULL,
      receivedBy VARCHAR(128) NULL,
      receivedAt DATETIME NULL,
      stockInId VARCHAR(255) NULL,
      returnReason VARCHAR(1000) NULL,
      returnedBy VARCHAR(128) NULL,
      returnedAt DATETIME NULL,
      updatedAt DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_stock_transfers_seq (seq),
      INDEX idx_stock_transfers_from (fromCompanyGuid, status),
      INDEX idx_stock_transfers_to (toCompanyGuid, status)
    )
  `);
  // Soft delete: a deleted transfer is only hidden (deletedAt set) and can be restored.
  for (const col of ["deletedAt DATETIME NULL", "deletedBy VARCHAR(128) NULL"]) {
    try {
      await mysqlPool.query(`ALTER TABLE stock_transfers ADD COLUMN ${col}`);
    } catch (err) {
      if (err.code !== "ER_DUP_FIELDNAME") throw err;
    }
  }
  await create(`
    CREATE TABLE IF NOT EXISTS stock_transfer_items (
      guid CHAR(36) NOT NULL PRIMARY KEY,
      transferGuid CHAR(36) NOT NULL,
      itemVariantId CHAR(36) NOT NULL,
      itemName VARCHAR(255) NULL,
      variantName VARCHAR(255) NULL,
      isSerialized TINYINT(1) NOT NULL DEFAULT 0,
      qty INT NOT NULL,
      price DECIMAL(14,2) NULL,
      receivedVariantId CHAR(36) NULL,
      INDEX idx_stock_transfer_items_t (transferGuid)
    )
  `);
  await create(`
    CREATE TABLE IF NOT EXISTS stock_transfer_serials (
      guid CHAR(36) NOT NULL PRIMARY KEY,
      itemGuid CHAR(36) NOT NULL,
      transferGuid CHAR(36) NOT NULL,
      serialId CHAR(36) NOT NULL,
      serialNumber VARCHAR(255) NOT NULL,
      INDEX idx_stock_transfer_serials_i (itemGuid),
      INDEX idx_stock_transfer_serials_t (transferGuid)
    )
  `);
  await create(`
    CREATE TABLE IF NOT EXISTS stock_transfer_events (
      id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
      transferGuid CHAR(36) NOT NULL,
      companyGuid CHAR(36) NULL,
      action VARCHAR(40) NOT NULL,
      detail VARCHAR(1000) NULL,
      byUser VARCHAR(128) NULL,
      createdAt DATETIME DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_stock_transfer_events_t (transferGuid)
    )
  `);
  ensured = true;
}
