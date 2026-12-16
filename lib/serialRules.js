// A serial number can be bought again after it was sold (re-purchase).
//
// Every purchase of a serial is its own row in inventorystockinserial ("one row per purchase cycle"):
// the old row stays Dispatched / Sold and keeps pointing at the old order (orders join it by guid), and the new
// purchase gets a fresh row. So the same serial number can appear in several rows, but only ONE of them can be
// "holding" the number at a time - in stock, damaged, in FBF/FBA, or staged in a Stock In draft (status NULL).
//
// Rule used by every "does this serial already exist?" check:  only a row that is still holding the number blocks it.
// When code finds a serial BY NUMBER and several rows match, the newest row (createdAt) is the live one.

import { mysqlPool } from "./db";
import { columnInfo } from "./dbColumns";

export const SOLD_STATUSES = ["Dispatched", "Sold"];

/** SQL: this row still holds its serial number (so adding the same number again would be a real duplicate). */
export const HOLDING_SQL = "(serialStatus IS NULL OR serialStatus NOT IN ('Dispatched','Sold'))";

/** SQL for ORDER BY when a lookup by serial number must pick one row: staged (NULL status) rows last, then newest first. */
export const NEWEST_SERIAL_ORDER_SQL = "(s.serialStatus IS NULL) ASC, s.createdAt DESC, (s.serialStatus IN ('Dispatched','Sold')) ASC";

/**
 * For serial numbers that were sold before, the facts the Stock In screen shows when the same number is bought again:
 * the last landing price, and who it was sold to.  Returns { [serialNumber]: info } - numbers that were never sold are absent.
 */
export async function getRepurchaseInfo(conn, serialValues, companyGuid) {
  const values = [...new Set((serialValues || []).map((v) => String(v || "").trim()).filter(Boolean))];
  if (!values.length) return {};
  const [rows] = await conn.query(
    `SELECT s.serialNumber, s.landingPrice, s.serialStatus, s.createdAt, o.customerName, o.orderid, o.dispatchDate
       FROM inventorystockinserial s
       LEFT JOIN order_items oi ON oi.serialNumberGuid = s.guid
       LEFT JOIN orders o ON o.guid = oi.orderGuid AND o.isDeleted = 0
      WHERE s.serialNumber IN (?) AND s.isDeleted = 0 AND s.companyGuid = ? AND s.serialStatus IN ('Dispatched','Sold')
      ORDER BY s.createdAt DESC, o.dispatchDate DESC`,
    [values, companyGuid]
  );
  const byNumber = {};
  for (const r of rows) {
    const key = String(r.serialNumber).toUpperCase();
    if (byNumber[key]) continue; // newest sold row first
    byNumber[key] = {
      serialNumber: r.serialNumber,
      lastLandingPrice: Number(r.landingPrice) || 0,
      soldTo: r.customerName || null,
      orderId: r.orderid || null,
      soldOn: r.dispatchDate || null,
      soldStatus: r.serialStatus,
    };
  }
  return byNumber;
}

// ---- who added a serial directly (typed in, quick add, bulk, Excel upload) ----
// A serial received through Stock In already has its person on the Stock In; the others had none. createdBy is that person's name.
let creatorColumnReady = false;
/** Call BEFORE starting a transaction (ALTER TABLE commits implicitly). */
export async function ensureSerialCreatorColumn() {
  if (creatorColumnReady) return;
  if (!(await columnInfo("inventorystockinserial", "createdBy")).exists) await mysqlPool.query("ALTER TABLE inventorystockinserial ADD COLUMN createdBy VARCHAR(100) NULL");
  creatorColumnReady = true;
}

/** Records who added these serials (by guid). Never throws: a failed note must not undo the add. */
export async function stampSerialCreator(conn, guids, user) {
  try {
    if (!guids || !guids.length) return;
    await (conn || mysqlPool).query("UPDATE inventorystockinserial SET createdBy = ? WHERE guid IN (?) AND companyGuid = ?", [String(user?.fullName || user?.username || "User").slice(0, 100), guids, user?.companyId]);
  } catch (err) {
    console.error("[serial] could not record who added the serial:", err.message);
  }
}

// ---- movement notes written before this rule held internal ids ("Assigned to order #<guid> as item #<guid>") ----
const G = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
/** A serial movement note without internal ids: the order is named by its order ID (orderRef) instead. */
export function readableMovementNote(notes, orderRef) {
  if (!notes) return notes || "";
  const ref = String(orderRef || "").trim();
  return String(notes)
    .replace(new RegExp(` as item #${G}`, "gi"), "")
    .replace(new RegExp(`order item #${G}`, "gi"), ref ? `order ${ref}` : "an order item")
    .replace(new RegExp(`order #${G}`, "gi"), ref ? `order ${ref}` : "an order")
    .replace(new RegExp(`return #${G}`, "gi"), "a return")
    .replace(new RegExp(` ?#${G}`, "gi"), "")
    .trim();
}
