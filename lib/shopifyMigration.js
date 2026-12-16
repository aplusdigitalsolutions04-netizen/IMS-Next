import { mysqlPool } from "./db";

// Shopify integration tables (created lazily, same self-migrating pattern as lib/ecomMigration.js).
//   shopify_stores : one row per Shopify store. shopDomain decides which IMS company the orders are saved under.
//   shopify_orders : the Shopify Inbox. An order lands here as 'New' and only becomes an IMS order when someone accepts it.
let ensured = false;
export async function ensureShopifyTables() {
  if (ensured) return;
  await mysqlPool.query(`
    CREATE TABLE IF NOT EXISTS shopify_stores (
      guid CHAR(36) NOT NULL PRIMARY KEY,
      shopDomain VARCHAR(255) NOT NULL,
      storeName VARCHAR(150) NULL,
      companyGuid CHAR(36) NOT NULL,
      apiKey VARCHAR(80) NOT NULL,
      webhookSecret VARCHAR(255) NULL,
      isActive TINYINT(1) NOT NULL DEFAULT 1,
      lastOrderAt DATETIME NULL,
      createdBy VARCHAR(128) NULL,
      createdAt DATETIME DEFAULT CURRENT_TIMESTAMP,
      updatedAt DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_shopify_domain (shopDomain),
      INDEX idx_shopify_store_company (companyGuid)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  await mysqlPool.query(`
    CREATE TABLE IF NOT EXISTS shopify_orders (
      guid CHAR(36) NOT NULL PRIMARY KEY,
      companyGuid CHAR(36) NOT NULL,
      storeGuid CHAR(36) NOT NULL,
      shopifyOrderId VARCHAR(40) NOT NULL,
      orderNumber VARCHAR(40) NULL,
      status VARCHAR(20) NOT NULL DEFAULT 'New',
      financialStatus VARCHAR(40) NULL,
      paymentMethod VARCHAR(40) NULL,
      totalPrice DECIMAL(12,2) NULL,
      currency VARCHAR(8) NULL,
      customerName VARCHAR(255) NULL,
      customerPhone VARCHAR(40) NULL,
      customerEmail VARCHAR(255) NULL,
      shippingAddress JSON NULL,
      billingAddress JSON NULL,
      items JSON NULL,
      note TEXT NULL,
      tags VARCHAR(512) NULL,
      shopifyCreatedAt DATETIME NULL,
      imsOrderGuid CHAR(36) NULL,
      rejectReason VARCHAR(255) NULL,
      actedBy VARCHAR(128) NULL,
      actedAt DATETIME NULL,
      receivedAt DATETIME DEFAULT CURRENT_TIMESTAMP,
      updatedAt DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_shopify_order (storeGuid, shopifyOrderId),
      INDEX idx_shopify_company_status (companyGuid, status, receivedAt)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  // A Shopify product (its SKU, or its title when it has none) is linked to an Item Master variant once; later orders reuse it.
  await mysqlPool.query(`
    CREATE TABLE IF NOT EXISTS shopify_sku_map (
      guid CHAR(36) NOT NULL PRIMARY KEY,
      companyGuid CHAR(36) NOT NULL,
      matchKey VARCHAR(255) NOT NULL,
      sample VARCHAR(512) NULL,
      itemVariantId CHAR(36) NOT NULL,
      createdBy VARCHAR(128) NULL,
      createdAt DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_shopify_map (companyGuid, matchKey)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  // Phase 3: tracking goes back to Shopify. The store's Admin API token is kept encrypted; each order remembers what it sent.
  const addCol = async (table, col, def) => {
    try { await mysqlPool.query(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`); }
    catch (err) { if (err.code !== "ER_DUP_FIELDNAME") throw err; }
  };
  await addCol("shopify_stores", "accessToken", "TEXT NULL");
  // Apps made in the Shopify Dev Dashboard have no fixed token: a Client ID + Client secret give a token that lasts 24 hours.
  // The secret is kept encrypted; accessToken then holds the latest token and tokenExpiresAt says until when it is good.
  await addCol("shopify_stores", "clientId", "VARCHAR(100) NULL");
  await addCol("shopify_stores", "clientSecret", "TEXT NULL");
  await addCol("shopify_stores", "tokenExpiresAt", "DATETIME NULL");
  // "Connect with Shopify" (OAuth): the app's Client ID + secret are kept only until Shopify sends the person back with the code.
  await addCol("shopify_stores", "oauthClientId", "VARCHAR(100) NULL");
  await addCol("shopify_stores", "oauthClientSecret", "TEXT NULL");
  await addCol("shopify_orders", "fulfilledTracking", "VARCHAR(100) NULL");
  await addCol("shopify_orders", "fulfilledAt", "DATETIME NULL");
  await addCol("shopify_orders", "fulfillError", "VARCHAR(500) NULL");
  await addCol("shopify_orders", "fulfillTries", "INT NOT NULL DEFAULT 0");
  // The Shopify module: an accepted order is worked inside Shopify itself (no IMS Draft order). It keeps what to send (imsLines),
  // the Stock Out it made, and its shipment (courier, tracking, status).
  await addCol("shopify_orders", "imsLines", "JSON NULL");
  await addCol("shopify_orders", "stockOutId", "VARCHAR(40) NULL");
  await addCol("shopify_orders", "stockedOutAt", "DATETIME NULL");
  await addCol("shopify_orders", "stockedOutBy", "VARCHAR(128) NULL");
  await addCol("shopify_orders", "stockSerials", "JSON NULL");
  await addCol("shopify_orders", "courierPartner", "VARCHAR(60) NULL");
  await addCol("shopify_orders", "trackingId", "VARCHAR(100) NULL");
  await addCol("shopify_orders", "shipmentBookedAt", "DATETIME NULL");
  await addCol("shopify_orders", "shipmentBookedBy", "VARCHAR(128) NULL");
  await addCol("shopify_orders", "shipmentStatus", "VARCHAR(80) NULL");
  await addCol("shopify_orders", "shipmentWeightG", "INT NULL");
  await addCol("shopify_orders", "deliveredAt", "DATETIME NULL");
  // changes made on Shopify after the order was accepted: told once; Shopify fulfilment id + the last delivery event sent back; auto-fetch time of a store
  await addCol("shopify_orders", "addrAlert", "VARCHAR(500) NULL");
  await addCol("shopify_orders", "shopifyFulfillmentId", "VARCHAR(40) NULL");
  await addCol("shopify_orders", "lastShopifyEvent", "VARCHAR(30) NULL");
  await addCol("shopify_stores", "lastSyncAt", "DATETIME NULL");
  // the auto fetch says how it went: when it last looked (lastPollAt) and, if it could not, why (pollError), so it never fails silently
  await addCol("shopify_stores", "lastPollAt", "DATETIME NULL");
  await addCol("shopify_stores", "pollError", "VARCHAR(500) NULL");
  // a change made in IMS that Shopify did not accept (it is sent again by itself, or with the "Sync with Shopify" button)
  // freight of the shipment (freightSource: estimate = the courier's quote at booking, actual = India Post's tariff at booking, manual = typed) and
  // the cost of the goods sent (landing price of the serials / items at Stock Out): profit = order total - cost - freight
  await addCol("shopify_orders", "freightCharges", "DECIMAL(12,2) NULL");
  await addCol("shopify_orders", "freightSource", "VARCHAR(20) NULL");
  await addCol("shopify_orders", "costAmount", "DECIMAL(12,2) NULL");
  // what Shopify itself says about the shipment (someone may have shipped / scheduled it on Shopify): courier, tracking number, shipment status
  await addCol("shopify_orders", "shopifyTracking", "VARCHAR(100) NULL");
  await addCol("shopify_orders", "shopifyCourier", "VARCHAR(100) NULL");
  await addCol("shopify_orders", "shopifyShipStatus", "VARCHAR(40) NULL");
  await addCol("shopify_orders", "shopifyFulfilledAt", "DATETIME NULL");
  // the last time the courier was asked about the parcel, and what came of it (so a parcel that never turns Delivered says why)
  await addCol("shopify_orders", "trackNote", "VARCHAR(255) NULL");
  await addCol("shopify_orders", "trackCheckedAt", "DATETIME NULL");
  // the team's own remarks on the order (kept in IMS only; the customer's note from Shopify stays in `note`)
  await addCol("shopify_orders", "remarks", "TEXT NULL");
  await addCol("shopify_orders", "remarksBy", "VARCHAR(128) NULL");
  await addCol("shopify_orders", "remarksAt", "DATETIME NULL");
  // the courier account and the pickup location (warehouse) the shipment was booked from
  await addCol("shopify_orders", "shipAccount", "VARCHAR(100) NULL");
  await addCol("shopify_orders", "shipPickup", "VARCHAR(120) NULL");
  await addCol("shopify_orders", "pendingPush", "VARCHAR(100) NULL");
  await addCol("shopify_orders", "syncError", "VARCHAR(500) NULL");
  ensured = true;
}
