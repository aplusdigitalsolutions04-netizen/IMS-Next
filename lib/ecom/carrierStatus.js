import { randomUUID } from "node:crypto";
import { mysqlPool } from "@/lib/db";
import { ensureEcomReturnTables } from "@/lib/ecomMigration";

// Return tracking status master: where the parcel of a return is ("Registered", "In transit", "Delivered to us", ...).
// A company can add, rename, switch off or delete any of them; the three below are only the starting list.
// The app still sets the codes "in_transit" (a return is registered) and "delivered_to_us" (goods are received) by
// itself, whether or not those statuses are still listed; their names then come from the master or a built-in fallback.
export const SYSTEM_STATUSES = [
  { code: "registered", name: "Registered" },
  { code: "in_transit", name: "In transit" },
  { code: "delivered_to_us", name: "Delivered to us" },
];
export const DEFAULT_CODE = "in_transit";
export const DELIVERED_CODE = "delivered_to_us";

/** Adds the built-in statuses for a company the first time it needs them. */
export async function ensureCarrierStatuses(companyGuid) {
  await ensureEcomReturnTables();
  const [[{ n }]] = await mysqlPool.query("SELECT COUNT(*) AS n FROM ecom_return_statuses WHERE companyGuid = ?", [companyGuid]);
  if (n > 0) return;
  for (const [i, s] of SYSTEM_STATUSES.entries()) {
    await mysqlPool.query(
      "INSERT IGNORE INTO ecom_return_statuses (guid, companyGuid, code, name, isSystem, sortOrder, createdBy) VALUES (?,?,?,?,1,?,'system')",
      [randomUUID(), companyGuid, s.code, s.name, i + 1]
    );
  }
}

/** A readable code from a name: "Handed to courier" -> "handed_to_courier". */
export function codeFromName(name) {
  return String(name).trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 50) || "status";
}

/** Active statuses for the dropdown, plus a code -> name map of every status (so a value that is switched off still shows its name). */
export async function carrierStatusOptions(companyGuid) {
  await ensureCarrierStatuses(companyGuid);
  const [rows] = await mysqlPool.query(
    "SELECT code, name, isActive, deletedAt FROM ecom_return_statuses WHERE companyGuid = ? ORDER BY sortOrder ASC, name ASC", [companyGuid]);
  return {
    data: rows.filter((r) => r.isActive && !r.deletedAt).map((r) => ({ code: r.code, name: r.name })),
    all: Object.fromEntries(rows.map((r) => [r.code, r.name])),
  };
}

/** True when `code` is a status this company may use now. */
export async function isUsableCarrierStatus(companyGuid, code) {
  await ensureCarrierStatuses(companyGuid);
  const [[row]] = await mysqlPool.query(
    "SELECT guid FROM ecom_return_statuses WHERE companyGuid = ? AND code = ? AND isActive = 1 AND deletedAt IS NULL", [companyGuid, code]);
  return !!row;
}
