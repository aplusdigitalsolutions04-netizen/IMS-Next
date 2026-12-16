import { mysqlPool } from "@/lib/db";

// Brand Warranty: for each brand (HP, Dell, Lenovo, ...) of a company, where to check a serial number's warranty online, the usual
// warranty period, and a note. Before this the HP check link was written into the Billing and Order screens and shown for every
// brand. The link is a template: {SERIAL} is replaced by the serial number.
let ensured = false;
export async function ensureBrandWarrantyTable() {
  if (ensured) return;
  await mysqlPool.query(`
    CREATE TABLE IF NOT EXISTS brand_warranty (
      guid CHAR(36) NOT NULL PRIMARY KEY,
      companyGuid CHAR(36) NOT NULL,
      brandName VARCHAR(150) NOT NULL,
      checkUrl VARCHAR(500) NULL,
      defaultPeriod VARCHAR(40) NULL,
      note VARCHAR(500) NULL,
      isActive TINYINT(1) NOT NULL DEFAULT 1,
      createdAt DATETIME DEFAULT CURRENT_TIMESTAMP,
      updatedAt DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_brand_warranty (companyGuid, brandName),
      INDEX idx_brand_warranty_company (companyGuid)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  ensured = true;
}

// The HP link that used to be fixed in the screens: added once for a company that has an HP brand, so nothing changes for it.
export const HP_CHECK_URL = "https://support.hp.com/in-en/checkwarranty?serialnumber={SERIAL}";
export async function seedHpRule(companyGuid) {
  const [[has]] = await mysqlPool.query("SELECT COUNT(*) AS n FROM brand_warranty WHERE companyGuid = ?", [companyGuid]);
  if (has.n > 0) return;
  const [[hp]] = await mysqlPool.query("SELECT brandName FROM inventorybrandmaster WHERE companyGuid = ? AND isDeleted = 0 AND LOWER(brandName) = 'hp' LIMIT 1", [companyGuid]);
  if (!hp) return;
  await mysqlPool.query(
    "INSERT IGNORE INTO brand_warranty (guid, companyGuid, brandName, checkUrl, defaultPeriod) VALUES (UUID(), ?, ?, ?, ?)",
    [companyGuid, hp.brandName, HP_CHECK_URL, "1 Year"]
  );
}

/** The check link must be http(s) and carry {SERIAL}; returns the cleaned template or throws a short message. */
export function cleanCheckUrl(v) {
  const url = String(v || "").trim();
  if (!url) return null;
  if (!/^https?:\/\//i.test(url)) throw new Error("The warranty link must start with http:// or https://");
  if (!url.includes("{SERIAL}")) throw new Error("The warranty link must contain {SERIAL}, where the serial number goes.");
  return url.slice(0, 500);
}
