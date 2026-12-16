import { mysqlPool } from "./db";
import { ApiError } from "./auth";
import { safeStr } from "./helpers";

// Lazily creates the `oem_master` table the first time OEM Master is touched — same self-migrating pattern as
// lib/clientMasterMigration.js. One row per OEM (original equipment manufacturer / brand company) we deal with.
let ensured = false;
export async function ensureOemTable() {
  if (ensured) return;
  await mysqlPool.query(`
    CREATE TABLE IF NOT EXISTS oem_master (
      guid CHAR(36) NOT NULL PRIMARY KEY,
      companyGuid CHAR(36) NOT NULL,
      company VARCHAR(255) NOT NULL,
      contactPerson VARCHAR(255) NULL,
      mobile VARCHAR(20) NULL,
      category VARCHAR(255) NULL,
      categories TEXT NULL,
      tags TEXT NULL,
      remark TEXT NULL,
      gemActive TINYINT(1) NOT NULL DEFAULT 0,
      isActive TINYINT(1) NOT NULL DEFAULT 1,
      createdAt DATETIME DEFAULT CURRENT_TIMESTAMP,
      updatedAt DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_oem_companyGuid (companyGuid)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  // Tables created by an earlier version get the newer columns added once.
  for (const [col, ddl] of [["categories", "TEXT NULL AFTER category"], ["tags", "TEXT NULL AFTER categories"], ["remark", "TEXT NULL AFTER tags"]]) {
    const [found] = await mysqlPool.query("SHOW COLUMNS FROM oem_master LIKE ?", [col]);
    if (!found.length) await mysqlPool.query(`ALTER TABLE oem_master ADD COLUMN ${col} ${ddl}`);
  }
  ensured = true;
}

// Categories and tags are stored as a JSON list of short, unique labels.
export function parseList(raw) {
  try { const v = JSON.parse(raw || "[]"); return Array.isArray(v) ? v.filter((t) => typeof t === "string") : []; } catch { return []; }
}
function cleanList(input, label) {
  const list = Array.isArray(input) ? input : String(input || "").split(",");
  const seen = new Set();
  const out = [];
  for (const t of list) {
    const s = String(t || "").trim().slice(0, 60);
    if (s && !seen.has(s.toLowerCase())) { seen.add(s.toLowerCase()); out.push(s); }
  }
  if (out.length > 30) throw new ApiError(400, `At most 30 ${label} are allowed.`);
  return out;
}

// The saved categories; an OEM saved before categories were a list has its single old category as the list.
export function categoriesOf(row) {
  const list = parseList(row.categories);
  return list.length ? list : (row.category ? [row.category] : []);
}

// Checks and tidies an OEM form body. OEM Master uses the same permission as Client Master ("clientMaster").
export function cleanOem(body) {
  const company = safeStr(body.company, "");
  if (!company) throw new ApiError(400, "Company name is required.");
  const mobile = safeStr(body.mobile, "").replace(/\D/g, "").slice(-10);
  if (mobile && mobile.length !== 10) throw new ApiError(400, "Mobile number must be 10 digits.");
  const categories = cleanList(body.categories ?? body.category, "categories");
  return {
    company,
    contactPerson: safeStr(body.contactPerson, "") || null,
    mobile: mobile || null,
    category: categories.join(", ").slice(0, 250) || null,
    categories: JSON.stringify(categories),
    tags: JSON.stringify(cleanList(body.tags, "tags")),
    remark: safeStr(body.remark, "").slice(0, 2000) || null,
    gemActive: body.gemActive ? 1 : 0,
  };
}


// ---------------------------------------------------------------------------------------------------------------------
// OEM Companies: the list of company names an OEM can belong to (one company can have many OEMs). The OEM form picks from this
// list, and a new name typed there is added here. Names that already exist on OEMs are copied in the first time.
let companiesEnsured = false;
export async function ensureOemCompanyTable() {
  if (companiesEnsured) return;
  await ensureOemTable();
  await mysqlPool.query(`
    CREATE TABLE IF NOT EXISTS oem_company_master (
      guid CHAR(36) NOT NULL PRIMARY KEY,
      companyGuid CHAR(36) NOT NULL,
      name VARCHAR(255) NOT NULL,
      isActive TINYINT(1) NOT NULL DEFAULT 1,
      createdAt DATETIME DEFAULT CURRENT_TIMESTAMP,
      updatedAt DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_oem_company (companyGuid, name),
      INDEX idx_oem_company_guid (companyGuid)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  await mysqlPool.query(
    `INSERT IGNORE INTO oem_company_master (guid, companyGuid, name)
     SELECT UUID(), companyGuid, company FROM oem_master WHERE isActive = 1 AND company IS NOT NULL AND company <> '' GROUP BY companyGuid, company`
  );
  companiesEnsured = true;
}

export function cleanCompanyName(v) {
  const name = safeStr(v, "").replace(/\s+/g, " ").slice(0, 200);
  if (!name) throw new ApiError(400, "Company name is required.");
  return name;
}
