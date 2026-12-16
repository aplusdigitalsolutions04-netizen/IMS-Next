import { mysqlPool } from "@/lib/db";
import { currentAccountGuid } from "@/lib/courierSettings";
import { setCourierAccount } from "@/lib/courierContext";

// Remembers which courier account booked which tracking id, so the label, tracking, cancel and pickup of that
// shipment later go to the same account even if the user picks another account (or the default changes).
let ensured = false;
async function ensureTable() {
  if (ensured) return;
  await mysqlPool.query(`
    CREATE TABLE IF NOT EXISTS courier_shipment_accounts (
      trackingId VARCHAR(64) NOT NULL PRIMARY KEY,
      provider VARCHAR(40) NOT NULL,
      accountGuid CHAR(36) NOT NULL,
      companyGuid CHAR(36) NULL,
      createdAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  ensured = true;
}

/** Call after a shipment is booked. Does nothing when the server-wide settings (no account) were used. */
export async function recordShipmentAccount(trackingId, provider, companyGuid) {
  try {
    const id = String(trackingId || "").trim();
    const accountGuid = await currentAccountGuid(provider);
    if (!id || !accountGuid) return;
    await ensureTable();
    await mysqlPool.query(
      "INSERT INTO courier_shipment_accounts (trackingId, provider, accountGuid, companyGuid) VALUES (?,?,?,?) ON DUPLICATE KEY UPDATE provider = VALUES(provider), accountGuid = VALUES(accountGuid), companyGuid = VALUES(companyGuid)",
      [id, provider, accountGuid, companyGuid || null]);
  } catch (e) { console.error("recordShipmentAccount:", e.message); } // never fail a booking over this note
}

/** For a request about an existing shipment: switch to the account that booked it. */
export async function useShipmentAccount(trackingId) {
  const id = String(trackingId || "").trim();
  if (!id) return null;
  await ensureTable();
  const [[row]] = await mysqlPool.query("SELECT accountGuid FROM courier_shipment_accounts WHERE trackingId = ?", [id]);
  if (row) setCourierAccount(row.accountGuid);
  return row?.accountGuid || null;
}
