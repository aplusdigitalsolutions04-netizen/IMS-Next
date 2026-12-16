import { v4 as uuidv4 } from "uuid";
import { mysqlPool } from "./db";
import { consumeNonSerializedBatch } from "./nonSerializedBatchHelpers";
import { ensureNonSerializedBatchTable } from "./nonSerializedBatchMigration";
import { recordSerialMovement } from "./helpers";

// The core of a Stock Out, shared by the Stock Out screen (app/Inventory/SaveStockOut)
// and the E-commerce Stock Out queue (lib/ecom/stockOut.js), plus its reverse.
//
// postStockOut() does exactly what SaveStockOut always did (header, detail, serial rows,
// variant stock -, combo components, FIFO batches). The only additions are:
//   - a use log (inventorystockoutuse) recording what was deducted, so reverseStockOut()
//     can put back exactly the same stock and the same purchase batches;
//   - an opt-in `dispatchSerials` flag (used by the E-commerce queue) that also marks each
//     picked serial Dispatched, like the Dispatch flow does. The Stock Out screen leaves it off,
//     so its behaviour is unchanged.

// kind: 'variant' (refId null, qty deducted from inventoryvariantstock), 'batch' (refId = batch guid),
// 'serial' (refId = inventorystockinserial.serialId set to Dispatched). reversedAt is set once undone.
let useTableEnsured = false;
export async function ensureStockOutUseTable() {
  if (useTableEnsured) return;
  await mysqlPool.query(`
    CREATE TABLE IF NOT EXISTS inventorystockoutuse (
      guid CHAR(36) NOT NULL PRIMARY KEY,
      companyGuid CHAR(36) NOT NULL,
      stockOutId VARCHAR(255) NOT NULL,
      stockOutDetailId VARCHAR(255) NOT NULL,
      kind ENUM('variant','batch','serial') NOT NULL,
      itemVariantId VARCHAR(255) NULL,
      refId VARCHAR(255) NULL,
      qty DECIMAL(18,2) NOT NULL DEFAULT 0,
      createdAt DATETIME DEFAULT CURRENT_TIMESTAMP,
      reversedAt DATETIME NULL,
      INDEX idx_so_use_stockout (stockOutId, reversedAt)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  useTableEnsured = true;
}

// Everything that needs DDL (CREATE TABLE) has to run before the transaction starts, because DDL ends a transaction.
export async function prepareStockOut() {
  await ensureStockOutUseTable();
  await ensureNonSerializedBatchTable();
}

async function deductVariant(conn, { companyGuid, stockOutId, detailId, itemVariantId, qty }) {
  const [result] = await conn.execute(
    "UPDATE inventoryvariantstock SET availablePCS = availablePCS - ? WHERE itemVariantId = ? AND availablePCS >= ?",
    [qty, itemVariantId, qty]
  );
  if (result.affectedRows === 0) {
    const [[stockRow]] = await conn.query("SELECT availablePCS FROM inventoryvariantstock WHERE itemVariantId = ?", [itemVariantId]);
    throw new Error(stockRow
      ? `Insufficient stock for item variant ${itemVariantId}: have ${stockRow.availablePCS}, need ${qty}`
      : `Stock record not found for item variant ${itemVariantId}`);
  }
  await conn.execute(
    "INSERT INTO inventorystockoutuse (guid, companyGuid, stockOutId, stockOutDetailId, kind, itemVariantId, qty) VALUES (?, ?, ?, ?, 'variant', ?, ?)",
    [uuidv4(), companyGuid, stockOutId, detailId, itemVariantId, qty]
  );
  const used = await consumeNonSerializedBatch(conn, itemVariantId, qty);
  for (const u of used) {
    await conn.execute(
      "INSERT INTO inventorystockoutuse (guid, companyGuid, stockOutId, stockOutDetailId, kind, itemVariantId, refId, qty) VALUES (?, ?, ?, ?, 'batch', ?, ?, ?)",
      [uuidv4(), companyGuid, stockOutId, detailId, itemVariantId, u.batchGuid, u.qty]
    );
  }
}

/**
 * Create a Stock Out inside the caller's transaction. `conn` must already be in a transaction and
 * ensureStockOutUseTable() must have been called before it started (DDL would end the transaction).
 * Returns { stockOutId }. Throws on insufficient stock, so the caller's rollback undoes everything.
 */
export async function postStockOut(conn, {
  companyGuid, refNo, orderId, trackingId, issueDate, issuedBy, invoiceFile, packingCost, freightCost, commission, platformId, items,
  dispatchSerials = false, uniqueId = false, actor = null, movementNote = null,
}) {
  const stockOutId = `SO-${Date.now()}${uniqueId ? `-${uuidv4().slice(0, 6)}` : ""}`;
  const formattedDate = issueDate ? issueDate.replace("T", " ").slice(0, 19) : new Date().toISOString().replace("T", " ").slice(0, 19);
  const totalSellingPrice = items.reduce((sum, item) => sum + item.issueQty * (item.sellingPrice || 0), 0);

  await conn.execute(
    "INSERT INTO inventorystockout (stockOutId, companyGuid, refNo, orderId, trackingId, issueDate, issuedBy, invoiceFile, packingCost, freightCost, commission, platformId, sellingPrice) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    [stockOutId, companyGuid, refNo, orderId, trackingId, formattedDate, issuedBy, invoiceFile || null, packingCost || 0, freightCost || 0, commission || 0, platformId || null, totalSellingPrice]
  );

  // Batch-fetched once for every item on this stock-out, instead of one SELECT per line item
  // inside the loop below (which would run while the transaction already holds stock locks).
  const allVariantIds = [...new Set(items.map((item) => item.itemVariantId))];
  const [allComboRows] = allVariantIds.length
    ? await conn.query(
        "SELECT parentVariantId, childVariantId, quantity FROM inventorycombomapping WHERE parentVariantId IN (?) AND isDeleted = 0",
        [allVariantIds]
      )
    : [[]];
  const comboByParent = new Map();
  allComboRows.forEach((comboRow) => {
    if (!comboByParent.has(comboRow.parentVariantId)) comboByParent.set(comboRow.parentVariantId, []);
    comboByParent.get(comboRow.parentVariantId).push(comboRow);
  });

  const detailIds = [];
  for (const item of items) {
    const detId = uuidv4();
    detailIds.push(detId);
    await conn.execute(
      "INSERT INTO inventorystockoutdetail (stockOutDetailId, companyGuid, stockOutId, itemVariantId, issueQty, sellingPrice) VALUES (?, ?, ?, ?, ?, ?)",
      [detId, companyGuid, stockOutId, item.itemVariantId, item.issueQty, item.sellingPrice || 0]
    );

    if (item.serials && item.serials.length > 0) {
      for (const serial of item.serials) {
        const serialId = serial.stockInSerialId || serial;
        await conn.execute(
          "INSERT INTO inventorystockoutserial (stockOutSerialId, stockOutDetailId, stockInSerialId, serialNumber) VALUES (?, ?, ?, ?)",
          [uuidv4(), detId, serialId, serial.serialNumber || null]
        );
        if (dispatchSerials) {
          const [[row]] = await conn.query(
            "SELECT guid, serialNumber, serialStatus FROM inventorystockinserial WHERE serialId = ? AND companyGuid = ? AND isDeleted = 0 FOR UPDATE",
            [serialId, companyGuid]
          );
          if (!row || row.serialStatus !== "Available") {
            throw new Error(`Serial ${row?.serialNumber || serial.serialNumber || serialId} is not available${row ? ` (status: ${row.serialStatus})` : ""}.`);
          }
          await conn.execute("UPDATE inventorystockinserial SET serialStatus = 'Dispatched' WHERE serialId = ? AND companyGuid = ?", [serialId, companyGuid]);
          await conn.execute(
            "INSERT INTO inventorystockoutuse (guid, companyGuid, stockOutId, stockOutDetailId, kind, itemVariantId, refId, qty) VALUES (?, ?, ?, ?, 'serial', ?, ?, 1)",
            [uuidv4(), companyGuid, stockOutId, detId, item.itemVariantId, serialId]
          );
          await recordSerialMovement(conn, {
            companyGuid, serialNumberGuid: row.guid, serialValue: row.serialNumber, actionType: "Dispatched", status: "Dispatched",
            firmName: platformId || null, customerName: orderId || null, createdBy: actor || issuedBy || "System",
            notes: movementNote || `Stock Out ${stockOutId}`,
          });
        }
      }
    }

    const comboComponents = comboByParent.get(item.itemVariantId) || [];
    if (comboComponents.length > 0) {
      for (const comp of comboComponents) {
        await deductVariant(conn, { companyGuid, stockOutId, detailId: detId, itemVariantId: comp.childVariantId, qty: comp.quantity * item.issueQty });
      }
    } else {
      await deductVariant(conn, { companyGuid, stockOutId, detailId: detId, itemVariantId: item.itemVariantId, qty: Number(item.issueQty) });
    }
  }
  return { stockOutId, detailIds };
}

/**
 * Undo a Stock Out made by postStockOut(): stock, purchase batches and serials go back exactly as taken,
 * and the Stock Out record is marked deleted/reversed. Runs inside the caller's transaction.
 * A Stock Out made before the use log existed (no log rows) cannot be reversed automatically.
 */
export async function reverseStockOut(conn, { companyGuid, stockOutId, actor = null, note = null }) {
  const [[header]] = await conn.query(
    "SELECT stockOutId, orderId, platformId FROM inventorystockout WHERE stockOutId = ? AND companyGuid = ? AND isDeleted = 0 FOR UPDATE",
    [stockOutId, companyGuid]
  );
  if (!header) throw new Error("Stock Out not found or already reversed.");

  const [uses] = await conn.query("SELECT * FROM inventorystockoutuse WHERE stockOutId = ? AND companyGuid = ? AND reversedAt IS NULL", [stockOutId, companyGuid]);
  if (!uses.length) throw new Error("This Stock Out was made before reversal tracking existed and cannot be reversed automatically.");

  for (const u of uses.filter((x) => x.kind === "variant")) {
    await conn.execute("UPDATE inventoryvariantstock SET availablePCS = availablePCS + ? WHERE itemVariantId = ?", [u.qty, u.itemVariantId]);
  }
  for (const u of uses.filter((x) => x.kind === "batch")) {
    // Capped at what the batch originally received, like releaseNonSerializedBatch.
    await conn.execute("UPDATE inventorynonserializedbatch SET qtyRemaining = LEAST(qtyReceived, qtyRemaining + ?) WHERE guid = ?", [u.qty, u.refId]);
  }
  for (const u of uses.filter((x) => x.kind === "serial")) {
    const [[row]] = await conn.query(
      "SELECT guid, serialNumber, serialStatus FROM inventorystockinserial WHERE serialId = ? AND companyGuid = ? FOR UPDATE",
      [u.refId, companyGuid]
    );
    if (!row) continue;
    if (row.serialStatus !== "Dispatched") {
      throw new Error(`Serial ${row.serialNumber} is now "${row.serialStatus}" and can no longer be taken back from this Stock Out.`);
    }
    await conn.execute("UPDATE inventorystockinserial SET serialStatus = 'Available' WHERE serialId = ? AND companyGuid = ?", [u.refId, companyGuid]);
    await recordSerialMovement(conn, {
      companyGuid, serialNumberGuid: row.guid, serialValue: row.serialNumber, actionType: "InStock", status: "Available",
      firmName: header.platformId || null, customerName: header.orderId || null, createdBy: actor || "System",
      notes: note || `Stock Out ${stockOutId} reversed`,
    });
  }
  // Free the serial links so the serials can be picked again.
  await conn.execute(
    "DELETE FROM inventorystockoutserial WHERE stockOutDetailId IN (SELECT stockOutDetailId FROM inventorystockoutdetail WHERE stockOutId = ?)",
    [stockOutId]
  );
  await conn.execute("UPDATE inventorystockout SET isDeleted = 1, status = 'Reversed' WHERE stockOutId = ? AND companyGuid = ?", [stockOutId, companyGuid]);
  await conn.execute("UPDATE inventorystockoutuse SET reversedAt = NOW() WHERE stockOutId = ? AND companyGuid = ? AND reversedAt IS NULL", [stockOutId, companyGuid]);
  return { reversed: uses.length };
}
