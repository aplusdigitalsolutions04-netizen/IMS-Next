import { randomUUID } from "crypto";
import { mysqlPool } from "@/lib/db";
import { getSetting, putSetting } from "@/lib/appSettings";

// Lazy self-migration for Contract Groups (same pattern as
// lib/dailyTasksMigration.js). Explicit utf8mb4_unicode_ci on every table so
// nothing hits "Illegal mix of collations" against the rest of the schema.
// These tables only ever READ from contracts/orders/inventory — group rows
// are their own snapshot copies, nothing here is written back anywhere else.
let ensured = false;
export async function ensureContractGroupsTables() {
  if (ensured) return;
  const tail = "ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci";

  await mysqlPool.query(`
    CREATE TABLE IF NOT EXISTS contract_groups (
      guid VARCHAR(36) PRIMARY KEY,
      companyGuid VARCHAR(36) NULL,
      name VARCHAR(255) NOT NULL,
      matchFields JSON NULL,
      matchValues JSON NULL,
      clientGuid VARCHAR(36) NULL,
      customValues JSON NULL,
      createdBy VARCHAR(100) NULL,
      isDeleted TINYINT(1) NOT NULL DEFAULT 0,
      createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_contract_groups_company (companyGuid)
    ) ${tail}
  `);

  await mysqlPool.query(`
    CREATE TABLE IF NOT EXISTS contract_group_rows (
      guid VARCHAR(36) PRIMARY KEY,
      groupGuid VARCHAR(36) NOT NULL,
      sourceType ENUM('contract','order') NOT NULL,
      sourceGuid VARCHAR(36) NOT NULL,
      productKey VARCHAR(64) NOT NULL DEFAULT '0',
      sourceCompanyGuid VARCHAR(36) NULL,
      rowDate DATE NULL,
      firm VARCHAR(255) NULL,
      contractNumber VARCHAR(100) NULL,
      item TEXT NULL,
      orderQty DECIMAL(14,3) NOT NULL DEFAULT 0,
      landingPrice DECIMAL(14,2) NULL,
      qtyDelivered DECIMAL(14,3) NOT NULL DEFAULT 0,
      orderAmount DECIMAL(14,2) NOT NULL DEFAULT 0,
      gstPct DECIMAL(5,2) NOT NULL DEFAULT 18,
      commLabel VARCHAR(100) NULL,
      sourceStatus VARCHAR(50) NULL,
      sortOrder INT NOT NULL DEFAULT 0,
      createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_group_source (groupGuid, sourceType, sourceGuid, productKey),
      INDEX idx_group_rows_group (groupGuid)
    ) ${tail}
  `);

  // Contracts/orders explicitly removed from a group — so they're never
  // re-suggested or re-added to that same group automatically.
  await mysqlPool.query(`
    CREATE TABLE IF NOT EXISTS contract_group_removed (
      groupGuid VARCHAR(36) NOT NULL,
      sourceGuid VARCHAR(36) NOT NULL,
      removedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (groupGuid, sourceGuid)
    ) ${tail}
  `);

  // Extra columns for the group LIST table (Text / Number / Date / Dropdown);
  // each group's values live in contract_groups.customValues keyed by guid.
  await mysqlPool.query(`
    CREATE TABLE IF NOT EXISTS contract_group_columns (
      guid VARCHAR(36) PRIMARY KEY,
      label VARCHAR(100) NOT NULL,
      type ENUM('text','number','date','dropdown') NOT NULL DEFAULT 'text',
      options JSON NULL,
      displayOrder INT NOT NULL DEFAULT 0,
      isActive TINYINT(1) NOT NULL DEFAULT 1,
      createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    ) ${tail}
  `);

  // Master list behind each row's "Commission Status" dropdown (Paid /
  // Unpaid / Pending by default, editable from the group page).
  await mysqlPool.query(`
    CREATE TABLE IF NOT EXISTS contract_group_commission_statuses (
      guid VARCHAR(36) PRIMARY KEY,
      label VARCHAR(100) NOT NULL,
      color VARCHAR(20) NOT NULL DEFAULT 'slate',
      displayOrder INT NOT NULL DEFAULT 0,
      isActive TINYINT(1) NOT NULL DEFAULT 1,
      createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    ) ${tail}
  `);
  const [[{ n }]] = await mysqlPool.query("SELECT COUNT(*) AS n FROM contract_group_commission_statuses");
  if (Number(n) === 0) {
    const defaults = [["Paid", "emerald"], ["Unpaid", "rose"], ["Pending", "amber"]];
    for (let i = 0; i < defaults.length; i++) {
      await mysqlPool.query("INSERT INTO contract_group_commission_statuses (guid, label, color, displayOrder) VALUES (?, ?, ?, ?)", [randomUUID(), defaults[i][0], defaults[i][1], i]);
    }
  }
  try {
    await mysqlPool.query("ALTER TABLE contract_group_rows ADD COLUMN commStatusGuid VARCHAR(36) NULL");
  } catch (err) {
    if (err.code !== "ER_DUP_FIELDNAME") throw err;
  }

  // Commission is entered by hand per row (starts at 0), not calculated.
  try {
    await mysqlPool.query("ALTER TABLE contract_group_rows ADD COLUMN commission DECIMAL(14,2) NOT NULL DEFAULT 0");
  } catch (err) {
    if (err.code !== "ER_DUP_FIELDNAME") throw err;
  }

  // Who to contact for the group (asked when a group is made, and shown in the groups table)
  for (const col of ["contactName VARCHAR(150) NULL", "contactNumber VARCHAR(50) NULL", "altContactNumber VARCHAR(50) NULL", "department VARCHAR(200) NULL"]) {
    try { await mysqlPool.query(`ALTER TABLE contract_groups ADD COLUMN ${col}`); } catch (err) { if (err.code !== "ER_DUP_FIELDNAME") throw err; }
  }

  // Why a contract was left out of a group (and by whom), and the full history of leaving out / including again.
  for (const [col, ddl] of [["reason", "VARCHAR(500) NULL"], ["removedBy", "VARCHAR(120) NULL"], ["contractNumber", "VARCHAR(100) NULL"], ["firm", "VARCHAR(255) NULL"]]) {
    const [found] = await mysqlPool.query("SHOW COLUMNS FROM contract_group_removed LIKE ?", [col]);
    if (!found.length) await mysqlPool.query(`ALTER TABLE contract_group_removed ADD COLUMN ${col} ${ddl}`);
  }
  await mysqlPool.query(`
    CREATE TABLE IF NOT EXISTS contract_group_exclusion_log (
      guid VARCHAR(36) PRIMARY KEY,
      groupGuid VARCHAR(36) NOT NULL,
      sourceGuid VARCHAR(36) NOT NULL,
      contractNumber VARCHAR(100) NULL,
      action VARCHAR(10) NOT NULL,
      reason VARCHAR(500) NULL,
      byName VARCHAR(120) NULL,
      createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_cgel_group (groupGuid, createdAt)
    ) ${tail}
  `);

  // A group line can be typed / imported for a contract that is not on the portal (yet): its own kind of source.
  const [stype] = await mysqlPool.query("SHOW COLUMNS FROM contract_group_rows LIKE 'sourceType'");
  if (stype.length && !/manual/i.test(stype[0].Type)) await mysqlPool.query("ALTER TABLE contract_group_rows MODIFY COLUMN sourceType ENUM('contract','order','manual') NOT NULL");

  // The percentages of the group table's "After ... % Less" and "Comm on Delivered (.../...%)" columns, set per group on the screen.
  // The defaults are what was fixed in the formulas before (the "less" of 20% is what the old 0.8 factor really was).
  for (const [col, def] of [["lessPct", 20], ["commPctA", 20], ["commPctB", 10]]) {
    const [found] = await mysqlPool.query("SHOW COLUMNS FROM contract_groups LIKE ?", [col]);
    if (!found.length) await mysqlPool.query(`ALTER TABLE contract_groups ADD COLUMN ${col} DECIMAL(6,2) NOT NULL DEFAULT ${def}`);
  }

  // The six "Contract Groups: ..." checkboxes are new. Roles that could already use Contract Groups keep everything they could do: once,
  // every role that has the Contract Groups view permission gets the six boxes ticked (an Admin can untick any in Manage Roles).
  if (!(await getSetting("contract_group_flags_granted_v2", null))) {
    const FLAGS = ["allow_group_create", "allow_group_edit", "allow_group_exclude", "allow_group_merge", "allow_group_export", "allow_group_delete", "allow_group_payment"];
    const parse = (v) => { try { const l = typeof v === "string" ? JSON.parse(v) : v; return Array.isArray(l) ? l : []; } catch { return []; } };
    const [roles] = await mysqlPool.query("SELECT guid, permissions, editPermissions FROM roles WHERE isDeleted = 0").catch(() => [[]]);
    for (const r of roles) {
      if (!parse(r.permissions).includes("contractGroups")) continue;
      const edit = parse(r.editPermissions);
      const next = [...new Set([...edit, ...FLAGS])];
      if (next.length !== edit.length) await mysqlPool.query("UPDATE roles SET editPermissions = ? WHERE guid = ?", [JSON.stringify(next), r.guid]);
    }
    await putSetting("contract_group_flags_granted_v2", "1", { label: "Contract Groups action permissions granted to existing roles" });
  }

  // A calculated column (per unit price, sort amount, ...) can be typed over by hand in the group table: only those values are kept here, per
  // row, as { column: number }. Everything else stays calculated.
  const [ovCol] = await mysqlPool.query("SHOW COLUMNS FROM contract_group_rows LIKE 'overrides'");
  if (!ovCol.length) await mysqlPool.query("ALTER TABLE contract_group_rows ADD COLUMN overrides TEXT NULL");

  // Commission paid: a payment (date, mode, reference, amount) holds the rows that were paid with it; those rows leave the main table.
  // A reverted row comes back highlighted. `highlight` is a colour name a person can set on a row (or on many) to mark it.
  await mysqlPool.query(`
    CREATE TABLE IF NOT EXISTS contract_group_payments (
      guid VARCHAR(36) PRIMARY KEY,
      groupGuid VARCHAR(36) NOT NULL,
      paidDate DATE NOT NULL,
      mode VARCHAR(60) NOT NULL,
      reference VARCHAR(100) NULL,
      amount DECIMAL(14,2) NOT NULL DEFAULT 0,
      createdBy VARCHAR(120) NULL,
      createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_cgp_group (groupGuid)
    ) ${tail}
  `);
  for (const [col, ddl] of [["paymentGuid", "VARCHAR(36) NULL"], ["highlight", "VARCHAR(20) NULL"], ["revertedAt", "DATETIME NULL"]]) {
    const [found] = await mysqlPool.query("SHOW COLUMNS FROM contract_group_rows LIKE ?", [col]);
    if (!found.length) await mysqlPool.query(`ALTER TABLE contract_group_rows ADD COLUMN ${col} ${ddl}`);
  }

  ensured = true;
}
