import { mysqlPool } from "./db";
import { ApiError } from "./auth";

// Vendor Details (OEM & Groups): every vendor of Vendor Master, read LIVE from it, so a vendor added, changed or removed in Vendor Master shows
// here at once. A change made on the Vendor Details page is only kept here (vendor_detail_overrides) and never written to Vendor Master.
// If Vendor Master later changes that same field, the Vendor Master value wins again (the override remembers the master value it replaced).
let ensured = false;
export async function ensureVendorOverrides() {
  if (ensured) return;
  await mysqlPool.query(`
    CREATE TABLE IF NOT EXISTS vendor_detail_overrides (
      vendorId VARCHAR(64) NOT NULL,
      companyGuid CHAR(36) NOT NULL,
      field VARCHAR(40) NOT NULL,
      value TEXT NULL,
      masterValue TEXT NULL,
      updatedBy VARCHAR(128) NULL,
      updatedAt DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (vendorId, companyGuid, field)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  ensured = true;
}

// key, label, SQL that reads it from inventoryvendor (the master has two older sets of columns, the first filled one is used), bank = sensitive
export const FIELDS = [
  { key: "firm", label: "Firm name", sql: "NULLIF(TRIM(vendorFirmName), '')" },
  { key: "person", label: "Contact person", sql: "COALESCE(NULLIF(TRIM(vendorContactPerson), ''), NULLIF(TRIM(vendorName), ''))" },
  { key: "phone", label: "Contact number", sql: "COALESCE(NULLIF(TRIM(vendorContactNo), ''), NULLIF(TRIM(vendorMobile), ''))" },
  { key: "altPhone", label: "Alternate number", sql: "NULLIF(TRIM(vendorAlternateMobile), '')" },
  { key: "email", label: "Email", sql: "NULLIF(TRIM(vendorEmail), '')" },
  { key: "gst", label: "GST number", sql: "COALESCE(NULLIF(TRIM(vendorGST), ''), NULLIF(TRIM(vendorGSTIN), ''))" },
  { key: "address", label: "Address", sql: "NULLIF(TRIM(vendorAddress), '')" },
  { key: "state", label: "State", sql: "NULLIF(TRIM(vendorState), '')" },
  { key: "pincode", label: "Pincode", sql: "NULLIF(TRIM(vendorPincode), '')" },
  { key: "dealing", label: "Dealing items", sql: "NULLIF(TRIM(vendorDealingItems), '')" },
  { key: "bankName", label: "Bank name", sql: "NULLIF(TRIM(vendorBankName), '')", bank: true },
  { key: "bankHolder", label: "Account holder", sql: "NULLIF(TRIM(vendorBankAccountName), '')", bank: true },
  { key: "bankAccount", label: "Account number", sql: "NULLIF(TRIM(vendorBankAccountNumber), '')", bank: true },
  { key: "bankIfsc", label: "IFSC", sql: "NULLIF(TRIM(vendorBankIFSC), '')", bank: true },
];
const norm = (v) => String(v ?? "").trim();
export const fieldsFor = (canBank) => FIELDS.filter((f) => canBank || !f.bank);

export async function loadVendors(companyGuid, canBank, onlyId = null) {
  await ensureVendorOverrides();
  const fields = fieldsFor(canBank);
  const [rows] = await mysqlPool.query(
    `SELECT vendorId, ${fields.map((f) => `${f.sql} AS \`${f.key}\``).join(", ")} FROM inventoryvendor
      WHERE isDeleted = 0 AND companyGuid = ? ${onlyId ? "AND vendorId = ?" : ""} ORDER BY vendorFirmName ASC LIMIT 5000`,
    onlyId ? [companyGuid, onlyId] : [companyGuid]
  );
  const [ov] = await mysqlPool.query("SELECT vendorId, field, value, masterValue FROM vendor_detail_overrides WHERE companyGuid = ?", [companyGuid]);
  const byVendor = new Map();
  for (const o of ov) { if (!byVendor.has(o.vendorId)) byVendor.set(o.vendorId, new Map()); byVendor.get(o.vendorId).set(o.field, o); }
  return rows.map((r) => {
    const values = {}, master = {}, edited = {};
    for (const f of fields) {
      master[f.key] = norm(r[f.key]);
      const o = byVendor.get(r.vendorId)?.get(f.key);
      // an override only counts while Vendor Master still has the value it was made over
      if (o && norm(o.masterValue) === master[f.key]) { values[f.key] = norm(o.value); edited[f.key] = true; } else values[f.key] = master[f.key];
    }
    return { vendorId: r.vendorId, values, master, edited };
  });
}

// Saves what was typed on the page for one vendor: a value equal to Vendor Master removes the override, a different one keeps it here only.
export async function saveOverrides(companyGuid, vendorId, input, actor, canBank) {
  const [v] = await loadVendors(companyGuid, canBank, vendorId);
  if (!v) throw new ApiError(404, "Vendor not found.");
  for (const f of fieldsFor(canBank)) {
    if (!(f.key in (input || {}))) continue;
    const val = norm(input[f.key]).slice(0, 2000);
    if (val === v.master[f.key]) {
      await mysqlPool.query("DELETE FROM vendor_detail_overrides WHERE vendorId = ? AND companyGuid = ? AND field = ?", [vendorId, companyGuid, f.key]);
    } else {
      await mysqlPool.query(
        "INSERT INTO vendor_detail_overrides (vendorId, companyGuid, field, value, masterValue, updatedBy) VALUES (?,?,?,?,?,?) ON DUPLICATE KEY UPDATE value = VALUES(value), masterValue = VALUES(masterValue), updatedBy = VALUES(updatedBy)",
        [vendorId, companyGuid, f.key, val, v.master[f.key], actor || null]
      );
    }
  }
}

export async function resetOverrides(companyGuid, vendorId, keys) {
  await ensureVendorOverrides();
  const list = Array.isArray(keys) && keys.length ? keys.map(String) : null;
  await mysqlPool.query(`DELETE FROM vendor_detail_overrides WHERE vendorId = ? AND companyGuid = ? ${list ? "AND field IN (?)" : ""}`, list ? [vendorId, companyGuid, list] : [vendorId, companyGuid]);
}
