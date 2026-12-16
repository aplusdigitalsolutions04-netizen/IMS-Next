import { mysqlPool } from "./db";

// Lazily creates the E-commerce (marketplace label import) tables — same
// self-migrating pattern as lib/nonSerializedBatchMigration.js. Later phases
// of the Amazon Label Scanner port add their own tables the same way.
//
// ecom_sku_master: one row per marketplace SKU (e.g. an Amazon seller SKU).
// A row is only usable for Stock Out once itemVariantId points at an Item
// Master variant — an unlinked row is the "SKU needed" state.
let skuEnsured = false;
export async function ensureEcomSkuTable() {
  if (skuEnsured) return;
  await mysqlPool.query(`
    CREATE TABLE IF NOT EXISTS ecom_sku_master (
      guid CHAR(36) NOT NULL PRIMARY KEY,
      companyGuid CHAR(36) NOT NULL,
      platform VARCHAR(50) NOT NULL DEFAULT 'Amazon',
      sku VARCHAR(128) NOT NULL,
      productName VARCHAR(512) NOT NULL,
      asin VARCHAR(20) NULL,
      itemVariantId CHAR(36) NULL,
      isActive TINYINT(1) NOT NULL DEFAULT 1,
      createdBy VARCHAR(128) NULL,
      createdAt DATETIME DEFAULT CURRENT_TIMESTAMP,
      updatedAt DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_ecom_sku (companyGuid, platform, sku),
      INDEX idx_ecom_sku_variant (itemVariantId)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  // Soft delete: a deleted row is only hidden (deletedAt set); it can be restored and history keeps pointing at it.
  // A free-text note shown with the SKU on the Pick List and the Stock Out screen, e.g. "2 packs per order".
  await addColumn("ecom_sku_master", "pickNote", "VARCHAR(255) NULL");
  await addColumn("ecom_sku_master", "deletedAt", "DATETIME NULL");
  await addColumn("ecom_sku_master", "deletedBy", "VARCHAR(128) NULL");
  skuEnsured = true;
}

// Phase 2 tables: label PDF uploads, the orders read from them, their items,
// the "product title -> SKU" memory and a change log. Created together because
// they reference each other; every row carries companyGuid like the SKU table.
let orderTablesEnsured = false;
export async function ensureEcomOrderTables() {
  if (orderTablesEnsured) return;
  await ensureEcomSkuTable();
  const create = (sql) => mysqlPool.query(`${sql} ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);

  // One row per uploaded file. expiresAt = uploadedAt + 48h and is never moved by viewing the file.
  await create(`
    CREATE TABLE IF NOT EXISTS ecom_uploads (
      guid CHAR(36) NOT NULL PRIMARY KEY,
      companyGuid CHAR(36) NOT NULL,
      platform VARCHAR(50) NOT NULL DEFAULT 'Amazon',
      originalName VARCHAR(512) NOT NULL,
      storedName VARCHAR(128) NOT NULL,
      mime VARCHAR(100) NOT NULL,
      sizeBytes INT NOT NULL,
      sha256 CHAR(64) NOT NULL,
      status ENUM('pending','processing','processed','needs_review','duplicate','failed') NOT NULL DEFAULT 'pending',
      message VARCHAR(512) NULL,
      pagesTotal INT NULL,
      pagesDone INT NOT NULL DEFAULT 0,
      awb VARCHAR(40) NULL,
      orderId VARCHAR(40) NULL,
      uploadedBy VARCHAR(128) NULL,
      uploadedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      expiresAt DATETIME NOT NULL,
      fileStatus ENUM('active','expired','purged') NOT NULL DEFAULT 'active',
      claimedAt DATETIME NULL,
      INDEX idx_ecom_up_company (companyGuid, uploadedAt),
      INDEX idx_ecom_up_status (status, claimedAt),
      INDEX idx_ecom_up_file (fileStatus, expiresAt)
    )`);

  await create(`
    CREATE TABLE IF NOT EXISTS ecom_orders (
      guid CHAR(36) NOT NULL PRIMARY KEY,
      companyGuid CHAR(36) NOT NULL,
      platform VARCHAR(50) NOT NULL DEFAULT 'Amazon',
      orderId VARCHAR(40) NULL,
      awb VARCHAR(40) NULL,
      dispatchDate DATE NULL,
      shippingCharges DECIMAL(12,2) NULL,
      invoiceTotal DECIMAL(12,2) NULL,
      customerName VARCHAR(255) NULL,
      needsReview TINYINT(1) NOT NULL DEFAULT 0,
      source ENUM('ocr','manual') NOT NULL DEFAULT 'ocr',
      createdBy VARCHAR(128) NULL,
      createdAt DATETIME DEFAULT CURRENT_TIMESTAMP,
      updatedAt DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_ecom_order_awb (companyGuid, awb),
      INDEX idx_ecom_order_oid (companyGuid, orderId)
    )`);

  await create(`
    CREATE TABLE IF NOT EXISTS ecom_order_items (
      guid CHAR(36) NOT NULL PRIMARY KEY,
      companyGuid CHAR(36) NOT NULL,
      orderGuid CHAR(36) NOT NULL,
      description VARCHAR(1024) NOT NULL,
      matchKey VARCHAR(255) NOT NULL,
      skuGuid CHAR(36) NULL,
      asin VARCHAR(20) NULL,
      quantity INT NOT NULL DEFAULT 1,
      unitPrice DECIMAL(12,2) NULL,
      netAmount DECIMAL(12,2) NULL,
      taxAmount DECIMAL(12,2) NULL,
      totalAmount DECIMAL(12,2) NULL,
      INDEX idx_ecom_item_order (orderGuid),
      INDEX idx_ecom_item_key (companyGuid, matchKey)
    )`);

  // One PDF may hold many orders (one label + invoice per page).
  await create(`
    CREATE TABLE IF NOT EXISTS ecom_file_orders (
      uploadGuid CHAR(36) NOT NULL,
      orderGuid CHAR(36) NOT NULL,
      pageNo INT NOT NULL,
      PRIMARY KEY (uploadGuid, orderGuid, pageNo),
      INDEX idx_ecom_fo_order (orderGuid)
    )`);

  // A product description (normalised) is mapped to a SKU once; later reads reuse it.
  await create(`
    CREATE TABLE IF NOT EXISTS ecom_sku_mappings (
      guid CHAR(36) NOT NULL PRIMARY KEY,
      companyGuid CHAR(36) NOT NULL,
      matchKey VARCHAR(255) NOT NULL,
      sampleDescription VARCHAR(1024) NOT NULL,
      skuGuid CHAR(36) NOT NULL,
      createdBy VARCHAR(128) NULL,
      createdAt DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_ecom_map (companyGuid, matchKey),
      INDEX idx_ecom_map_sku (skuGuid)
    )`);

  await create(`
    CREATE TABLE IF NOT EXISTS ecom_audit (
      id BIGINT AUTO_INCREMENT PRIMARY KEY,
      companyGuid CHAR(36) NOT NULL,
      orderGuid CHAR(36) NULL,
      entityType VARCHAR(40) NOT NULL,
      entityId VARCHAR(40) NULL,
      action VARCHAR(60) NOT NULL,
      oldValue TEXT NULL,
      newValue TEXT NULL,
      details JSON NULL,
      actedBy VARCHAR(128) NOT NULL,
      actedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
      INDEX idx_ecom_audit_order (orderGuid, actedAt)
    )`);

  // One cut PDF per order and uploaded file (that order's pages only). Kept for good, unlike the uploaded file.
  await create(`
    CREATE TABLE IF NOT EXISTS ecom_order_docs (
      guid CHAR(36) NOT NULL PRIMARY KEY,
      companyGuid CHAR(36) NOT NULL,
      orderGuid CHAR(36) NOT NULL,
      uploadGuid CHAR(36) NULL,
      originalName VARCHAR(512) NOT NULL,
      storedName VARCHAR(128) NOT NULL,
      mime VARCHAR(100) NOT NULL,
      sizeBytes INT NOT NULL,
      pages TEXT NULL,
      createdBy VARCHAR(128) NULL,
      createdAt DATETIME DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_ecom_doc_order (orderGuid),
      INDEX idx_ecom_doc_upload (uploadGuid, orderGuid)
    )`);

  // Soft delete (see lib/ecom/softDelete.js). deletedVia = the upload whose deletion hid this order.
  await addColumn("ecom_uploads", "deletedAt", "DATETIME NULL");
  await addColumn("ecom_uploads", "deletedBy", "VARCHAR(128) NULL");
  await addColumn("ecom_orders", "deletedAt", "DATETIME NULL");
  await addColumn("ecom_orders", "deletedBy", "VARCHAR(128) NULL");
  await addColumn("ecom_orders", "deletedVia", "CHAR(36) NULL");

  orderTablesEnsured = true;
}

// Phase 3: the reason master for "sent differs from ordered", and the stock-out columns on orders / items.
// Columns are added to the Phase 2 tables with ALTER (guarded), so it works whether or not they already exist.
async function addColumn(table, column, ddl) {
  try {
    await mysqlPool.query(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}`);
  } catch (err) {
    if (err.code !== "ER_DUP_FIELDNAME") throw err;
  }
}

let stockOutEnsured = false;
export async function ensureEcomStockOutTables() {
  if (stockOutEnsured) return;
  await ensureEcomOrderTables();

  await mysqlPool.query(`
    CREATE TABLE IF NOT EXISTS ecom_reasons (
      guid CHAR(36) NOT NULL PRIMARY KEY,
      companyGuid CHAR(36) NOT NULL,
      name VARCHAR(150) NOT NULL,
      isActive TINYINT(1) NOT NULL DEFAULT 1,
      sortOrder INT NOT NULL DEFAULT 0,
      createdBy VARCHAR(128) NULL,
      createdAt DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_ecom_reason (companyGuid, name)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await addColumn("ecom_reasons", "deletedAt", "DATETIME NULL");
  await addColumn("ecom_reasons", "deletedBy", "VARCHAR(128) NULL");

  // An order is "stocked out" once stockOutId is set; editUntil ends the 48-hour correction window.
  await addColumn("ecom_orders", "stockOutId", "VARCHAR(255) NULL");
  await addColumn("ecom_orders", "stockedOutAt", "DATETIME NULL");
  await addColumn("ecom_orders", "stockedOutBy", "VARCHAR(128) NULL");
  await addColumn("ecom_orders", "editUntil", "DATETIME NULL");
  // Sent* stay NULL when the product / quantity sent is the same as ordered.
  await addColumn("ecom_order_items", "sentVariantId", "VARCHAR(255) NULL");
  await addColumn("ecom_order_items", "sentQty", "INT NULL");
  await addColumn("ecom_order_items", "reasonGuid", "CHAR(36) NULL");
  await addColumn("ecom_order_items", "remark", "VARCHAR(1000) NULL");
  await addColumn("ecom_order_items", "changedBy", "VARCHAR(128) NULL");
  await addColumn("ecom_order_items", "changedAt", "DATETIME NULL");
  await addColumn("ecom_order_items", "stockOutDetailId", "VARCHAR(255) NULL");
  await addColumn("ecom_order_items", "sentSerials", "TEXT NULL");
  try {
    await mysqlPool.query("ALTER TABLE ecom_orders ADD INDEX idx_ecom_order_stockout (stockOutId)");
  } catch (err) {
    if (err.code !== "ER_DUP_KEYNAME") throw err;
  }
  stockOutEnsured = true;
}

// Phase 6: returns. A return is registered against one stocked-out order line, then goods are received
// (receipts) and inspected; the inspection puts good units back in stock (see lib/ecom/returns.js).
let returnsEnsured = false;
export async function ensureEcomReturnTables() {
  if (returnsEnsured) return;
  await ensureEcomStockOutTables();
  const create = (sql) => mysqlPool.query(`${sql} ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);

  await create(`
    CREATE TABLE IF NOT EXISTS ecom_returns (
      guid CHAR(36) NOT NULL PRIMARY KEY,
      companyGuid CHAR(36) NOT NULL,
      orderGuid CHAR(36) NOT NULL,
      itemGuid CHAR(36) NOT NULL,
      returnAwb VARCHAR(40) NOT NULL,
      expectedQty INT NOT NULL,
      carrierStatus VARCHAR(60) NOT NULL DEFAULT 'in_transit',
      closed TINYINT(1) NOT NULL DEFAULT 0,
      closedAt DATETIME NULL,
      closedBy VARCHAR(128) NULL,
      createdBy VARCHAR(128) NULL,
      createdAt DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_ecom_return_awb (companyGuid, returnAwb),
      INDEX idx_ecom_return_item (itemGuid),
      INDEX idx_ecom_return_order (orderGuid)
    )`);
  await create(`
    CREATE TABLE IF NOT EXISTS ecom_return_receipts (
      guid CHAR(36) NOT NULL PRIMARY KEY,
      companyGuid CHAR(36) NOT NULL,
      returnGuid CHAR(36) NOT NULL,
      idempotencyKey VARCHAR(64) NULL,
      fingerprint CHAR(40) NOT NULL,
      receivedAt DATETIME NOT NULL,
      qtyReceived INT NOT NULL,
      packagingCondition VARCHAR(255) NULL,
      productCondition VARCHAR(255) NULL,
      receivedBy VARCHAR(128) NOT NULL,
      createdAt DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_ecom_receipt_fp (returnGuid, fingerprint),
      UNIQUE KEY uq_ecom_receipt_idem (returnGuid, idempotencyKey)
    )`);
  // The product that actually came back, when it is not the one that was sent: an Item Master variant and / or a
  // free-text note (for a product that is not in Item Master). Both empty = the sent product came back.
  await addColumn("ecom_return_receipts", "receivedVariantId", "CHAR(36) NULL");
  await addColumn("ecom_return_receipts", "receivedProductNote", "VARCHAR(255) NULL");
  // effects = what the inspection did to stock / serials, so a revised inspection can undo it first.
  await create(`
    CREATE TABLE IF NOT EXISTS ecom_return_inspections (
      guid CHAR(36) NOT NULL PRIMARY KEY,
      companyGuid CHAR(36) NOT NULL,
      receiptGuid CHAR(36) NOT NULL,
      qtyGood INT NOT NULL DEFAULT 0,
      qtyDamaged INT NOT NULL DEFAULT 0,
      qtyWrong INT NOT NULL DEFAULT 0,
      remarks TEXT NULL,
      serials TEXT NULL,
      effects TEXT NULL,
      inspectedBy VARCHAR(128) NOT NULL,
      inspectedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_ecom_inspection_receipt (receiptGuid)
    )`);
  // Photos / documents: permanent evidence, not subject to the 48-hour file rule.
  await create(`
    CREATE TABLE IF NOT EXISTS ecom_return_attachments (
      guid CHAR(36) NOT NULL PRIMARY KEY,
      companyGuid CHAR(36) NOT NULL,
      returnGuid CHAR(36) NOT NULL,
      receiptGuid CHAR(36) NULL,
      originalName VARCHAR(512) NOT NULL,
      storedName VARCHAR(128) NOT NULL,
      mime VARCHAR(100) NOT NULL,
      sizeBytes INT NOT NULL,
      uploadedBy VARCHAR(128) NULL,
      uploadedAt DATETIME DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_ecom_att_return (returnGuid)
    )`);
  // The return tracking status used to be a fixed ENUM; it is now a master (ecom_return_statuses), stored by its code.
  const [[col]] = await mysqlPool.query(
    "SELECT COLUMN_TYPE AS t FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ecom_returns' AND COLUMN_NAME = 'carrierStatus'"
  );
  if (col && /^enum/i.test(col.t)) await mysqlPool.query("ALTER TABLE ecom_returns MODIFY carrierStatus VARCHAR(60) NOT NULL DEFAULT 'in_transit'");
  await create(`
    CREATE TABLE IF NOT EXISTS ecom_return_statuses (
      guid CHAR(36) NOT NULL PRIMARY KEY,
      companyGuid CHAR(36) NOT NULL,
      code VARCHAR(60) NOT NULL,
      name VARCHAR(100) NOT NULL,
      isActive TINYINT(1) NOT NULL DEFAULT 1,
      isSystem TINYINT(1) NOT NULL DEFAULT 0,
      sortOrder INT NOT NULL DEFAULT 0,
      createdBy VARCHAR(128) NULL,
      createdAt DATETIME DEFAULT CURRENT_TIMESTAMP,
      deletedAt DATETIME NULL,
      deletedBy VARCHAR(128) NULL,
      UNIQUE KEY uq_ecom_rs_code (companyGuid, code),
      UNIQUE KEY uq_ecom_rs_name (companyGuid, name)
    )`);
  await addColumn("ecom_returns", "deletedAt", "DATETIME NULL");
  await addColumn("ecom_returns", "deletedBy", "VARCHAR(128) NULL");
  returnsEnsured = true;
}
