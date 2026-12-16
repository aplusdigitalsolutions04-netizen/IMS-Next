import { mysqlPool } from "@/lib/db";

// Lazy self-migration (same pattern as lib/companiesMigration.js): the per-company
// letterhead used on Challans, the saved challans themselves, and Vehicle No. / Station on the order.
export const COMPANY_CHALLAN_FIELDS = [
  "address", "panNumber", "phone", "email", "bankDetails", "challanTerms", "challanDeclaration", "jurisdiction", "challanPrefix", "defaultGstRate",
];

const COMPANY_COLUMNS = [
  ["address", "TEXT NULL"],
  ["panNumber", "VARCHAR(20) NULL"],
  ["phone", "VARCHAR(60) NULL"],
  ["email", "VARCHAR(150) NULL"],
  ["bankDetails", "TEXT NULL"],
  ["challanTerms", "TEXT NULL"],
  ["challanDeclaration", "TEXT NULL"],
  ["jurisdiction", "VARCHAR(80) NULL"],
  ["challanPrefix", "VARCHAR(30) NULL"],
  ["defaultGstRate", "DECIMAL(5,2) NULL"],
  ["challanLogoFilename", "VARCHAR(255) NULL"], // logo printed on challans (set via /api/companies/[id]/challan-logo)
];

async function addColumn(table, name, def) {
  try {
    await mysqlPool.query(`ALTER TABLE ${table} ADD COLUMN ${name} ${def}`);
  } catch (err) {
    if (err.code !== "ER_DUP_FIELDNAME") throw err;
  }
}

let ensured = false;
export async function ensureChallanSchema() {
  if (ensured) return;
  for (const [name, def] of COMPANY_COLUMNS) await addColumn("companies", name, def);
  await addColumn("orders", "vehicleNo", "VARCHAR(40) NULL");
  await addColumn("orders", "station", "VARCHAR(100) NULL");
  await mysqlPool.query(`
    CREATE TABLE IF NOT EXISTS challans (
      guid CHAR(36) NOT NULL PRIMARY KEY,
      companyGuid CHAR(36) NOT NULL,
      orderGuid CHAR(36) NOT NULL,
      fy VARCHAR(7) NOT NULL,
      seq INT NULL,
      challanNo VARCHAR(100) NOT NULL,
      challanDate DATE NULL,
      data LONGTEXT NOT NULL,
      createdBy VARCHAR(64) NULL,
      createdAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updatedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_challan_order (companyGuid, orderGuid)
    )
  `);
  await addColumn("challans", "docFilename", "VARCHAR(255) NULL"); // the PDF filed under the order's Challan document
  // A challan number can now be typed by hand, so uniqueness is on the number itself (per company), not on the FY series.
  try { await mysqlPool.query("ALTER TABLE challans DROP INDEX uq_challan_series"); } catch (err) { if (err.code !== "ER_CANT_DROP_FIELD_OR_KEY") throw err; }
  try { await mysqlPool.query("ALTER TABLE challans ADD UNIQUE KEY uq_challan_no (companyGuid, challanNo)"); } catch (err) { if (err.code !== "ER_DUP_KEYNAME") throw err; }
  ensured = true;
}
