import { randomUUID } from "node:crypto";
import { mysqlPool } from "./db";
import { ensureStockTransferTables } from "./stockTransferMigration";
import { prepareStockOut, postStockOut, reverseStockOut } from "./stockOutPosting";
import { addNonSerializedBatch } from "./nonSerializedBatchHelpers";
import { ensureNonSerializedBatchVendorColumn } from "./nonSerializedBatchMigration";
import { ensureStockInDueColumn } from "./stockInDueMigration";
import { recordSerialMovement } from "./helpers";
import { HOLDING_SQL } from "./serialRules";

// Company to C-S transfer.
//
//   draft          sender (A) picks items / serials and the receiving company (B). No stock effect.
//   with_billing   A sends it to Billing: the stock is taken out of A right away (a normal Stock Out, so nobody can use it
//                  meanwhile and reversing it puts back exactly what was taken).
//   awaiting_approval  Billing filed the invoice (+ challan / e-way bill) and the model-wise price. B has to check and approve.
//   received       B approved: a finalized Stock In is created in B (vendor = A, invoice no, date, price) and B's stock goes up.
//   returned       B rejected with a reason: the Stock Out is reversed, A has the stock back, Billing sees the reason.
//   cancelled      A cancelled before Billing finished; the stock (if taken) is back.

export class TransferError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}
const bad = (m, status) => new TransferError(m, status);

const B_VISIBLE = ["awaiting_approval", "received", "returned"]; // statuses the receiving company can see

async function withTx(fn) {
  const conn = await mysqlPool.getConnection();
  try {
    await conn.beginTransaction();
    const out = await fn(conn);
    await conn.commit();
    return out;
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
}

// DDL ends a transaction, so everything that may create a table / column runs before one starts.
async function prepare() {
  await ensureStockTransferTables();
  await prepareStockOut();
  await ensureNonSerializedBatchVendorColumn();
  await ensureStockInDueColumn();
}

async function logEvent(conn, { transferGuid, companyGuid, action, detail = null, by }) {
  await conn.query("INSERT INTO stock_transfer_events (transferGuid, companyGuid, action, detail, byUser) VALUES (?, ?, ?, ?, ?)", [transferGuid, companyGuid || null, action, detail, by || null]);
}

const cleanDate = (v) => {
  const s = String(v || "").slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
};

/** Check the picked lines against the sender's stock. Returns lines with the item / serial details filled in. */
async function resolveLines(conn, companyGuid, lines, { lock = false } = {}) {
  if (!Array.isArray(lines) || !lines.length) throw bad("Add at least one item to transfer.");
  const seen = new Set();
  const out = [];
  for (const line of lines) {
    const itemVariantId = String(line.itemVariantId || "");
    if (!itemVariantId) throw bad("Choose an item for every line.");
    if (seen.has(itemVariantId)) throw bad("The same item is added twice. Keep one line per item.");
    seen.add(itemVariantId);

    const [[v]] = await conn.query(
      `SELECT v.itemVariantId, v.variantName, im.itemName, im.isTrackable
       FROM inventoryitemvariant v JOIN inventoryitemmaster im ON im.itemId = v.itemId
       WHERE v.itemVariantId = ? AND v.companyGuid = ? AND v.isDeleted = 0`,
      [itemVariantId, companyGuid]
    );
    if (!v) throw bad("An item was not found in this company's Item Master.", 404);
    const [[combo]] = await conn.query("SELECT 1 AS x FROM inventorycombomapping WHERE parentVariantId = ? AND isDeleted = 0 LIMIT 1", [itemVariantId]);
    if (combo) throw bad(`"${v.itemName}" is a combo and cannot be transferred. Transfer its parts instead.`);

    if (v.isTrackable) {
      const ids = [...new Set((line.serialIds || []).map(String))];
      if (!ids.length) throw bad(`Pick the serial numbers to transfer for "${v.itemName}".`);
      const [rows] = await conn.query(
        `SELECT serialId, serialNumber FROM inventorystockinserial
         WHERE serialId IN (?) AND itemVariantId = ? AND companyGuid = ? AND isDeleted = 0 AND serialStatus = 'Available'${lock ? " FOR UPDATE" : ""}`,
        [ids, itemVariantId, companyGuid]
      );
      if (rows.length !== ids.length) throw bad(`Some serial numbers of "${v.itemName}" are not available any more. Pick again.`, 409);
      out.push({ variant: v, qty: ids.length, serials: rows.map((r) => ({ serialId: r.serialId, serialNumber: r.serialNumber })) });
    } else {
      if (line.serialIds?.length) throw bad(`"${v.itemName}" is not serialized; no serial numbers are needed.`);
      const qty = Number(line.qty);
      if (!Number.isInteger(qty) || qty < 1 || qty > 100000) throw bad(`Quantity of "${v.itemName}" must be a whole number of 1 or more.`);
      out.push({ variant: v, qty, serials: [] });
    }
  }
  return out;
}

async function writeLines(conn, transferGuid, resolved) {
  await conn.query("DELETE FROM stock_transfer_serials WHERE transferGuid = ?", [transferGuid]);
  await conn.query("DELETE FROM stock_transfer_items WHERE transferGuid = ?", [transferGuid]);
  for (const l of resolved) {
    const itemGuid = randomUUID();
    await conn.query(
      "INSERT INTO stock_transfer_items (guid, transferGuid, itemVariantId, itemName, variantName, isSerialized, qty) VALUES (?, ?, ?, ?, ?, ?, ?)",
      [itemGuid, transferGuid, l.variant.itemVariantId, l.variant.itemName, l.variant.variantName, l.variant.isTrackable ? 1 : 0, l.qty]
    );
    for (const s of l.serials) {
      await conn.query("INSERT INTO stock_transfer_serials (guid, itemGuid, transferGuid, serialId, serialNumber) VALUES (?, ?, ?, ?, ?)", [randomUUID(), itemGuid, transferGuid, s.serialId, s.serialNumber]);
    }
  }
}

async function lockTransfer(conn, guid) {
  const [[t]] = await conn.query("SELECT * FROM stock_transfers WHERE guid = ? FOR UPDATE", [guid]);
  if (!t) throw bad("Transfer not found.", 404);
  return t;
}

const loadLines = async (conn, transferGuid) => {
  const [items] = await conn.query("SELECT * FROM stock_transfer_items WHERE transferGuid = ? ORDER BY itemName, variantName", [transferGuid]);
  const [serials] = await conn.query("SELECT * FROM stock_transfer_serials WHERE transferGuid = ? ORDER BY serialNumber", [transferGuid]);
  return items.map((i) => ({ ...i, serials: serials.filter((s) => s.itemGuid === i.guid) }));
};

// ------------------------------------------------------------------ sender

/** Create a draft, or replace the lines of an existing draft / returned transfer. */
export async function saveDraft({ guid = null, fromCompanyGuid, toCompanyGuid, remark = null, lines, actor }) {
  await prepare();
  if (!toCompanyGuid) throw bad("Choose the company to transfer to.");
  if (toCompanyGuid === fromCompanyGuid) throw bad("Choose a different company; a transfer cannot go to the same company.");
  const [[to]] = await mysqlPool.query("SELECT guid FROM companies WHERE guid = ? AND isActive = 1", [toCompanyGuid]);
  if (!to) throw bad("The selected company was not found.", 404);

  return withTx(async (conn) => {
    const resolved = await resolveLines(conn, fromCompanyGuid, lines);
    let transferGuid = guid;
    if (guid) {
      const t = await lockTransfer(conn, guid);
      if (t.fromCompanyGuid !== fromCompanyGuid) throw bad("Transfer not found.", 404);
      if (t.deletedAt) throw bad("This transfer is deleted. Restore it first.", 409);
      if (!["draft", "returned"].includes(t.status)) throw bad("Only a draft or a returned transfer can be edited.", 409);
      await conn.query("UPDATE stock_transfers SET toCompanyGuid = ?, remark = ? WHERE guid = ?", [toCompanyGuid, remark || null, guid]);
      await logEvent(conn, { transferGuid: guid, companyGuid: fromCompanyGuid, action: "edited", by: actor });
    } else {
      transferGuid = randomUUID();
      await conn.query("INSERT INTO stock_transfers (guid, fromCompanyGuid, toCompanyGuid, status, remark, createdBy) VALUES (?, ?, ?, 'draft', ?, ?)", [transferGuid, fromCompanyGuid, toCompanyGuid, remark || null, actor]);
      await conn.query("UPDATE stock_transfers SET transferNo = CONCAT('TRF-', LPAD(seq, 4, '0')) WHERE guid = ?", [transferGuid]);
      await logEvent(conn, { transferGuid, companyGuid: fromCompanyGuid, action: "created", by: actor });
    }
    await writeLines(conn, transferGuid, resolved);
    return { guid: transferGuid };
  });
}

/** "Send to Billing": takes the stock out of the sender (the hold) and puts the transfer in front of Billing. */
export async function sendToBilling({ guid, companyGuid, actor }) {
  await prepare();
  return withTx(async (conn) => {
    const t = await lockTransfer(conn, guid);
    if (t.fromCompanyGuid !== companyGuid) throw bad("Transfer not found.", 404);
    if (t.deletedAt) throw bad("This transfer is deleted. Restore it first.", 409);
    if (!["draft", "returned"].includes(t.status)) throw bad("This transfer is already with Billing or finished.", 409);

    const stored = await loadLines(conn, guid);
    const resolved = await resolveLines(conn, companyGuid, stored.map((i) => ({ itemVariantId: i.itemVariantId, qty: i.qty, serialIds: i.serials.map((s) => s.serialId) })), { lock: true });
    const [[to]] = await conn.query("SELECT name FROM companies WHERE guid = ?", [t.toCompanyGuid]);

    let stockOutId;
    try {
      ({ stockOutId } = await postStockOut(conn, {
        companyGuid, refNo: t.transferNo, orderId: t.transferNo, trackingId: null, issueDate: null, issuedBy: actor,
        items: resolved.map((l) => ({ itemVariantId: l.variant.itemVariantId, issueQty: l.qty, sellingPrice: 0, serials: l.serials.map((s) => ({ stockInSerialId: s.serialId, serialNumber: s.serialNumber })) })),
        dispatchSerials: true, uniqueId: true, actor, movementNote: `C-S Transfer ${t.transferNo} to ${to?.name || "another company"}`,
      }));
    } catch (e) {
      if (/^(Insufficient stock|Stock record not found|Serial )/.test(e.message)) throw bad(e.message, 409);
      throw e;
    }
    await conn.query("UPDATE stock_transfers SET status = 'with_billing', stockOutId = ?, sentToBillingAt = NOW() WHERE guid = ?", [stockOutId, guid]);
    await logEvent(conn, { transferGuid: guid, companyGuid, action: "sent_to_billing", detail: `Stock held (${stockOutId})`, by: actor });
    return { transferNo: t.transferNo };
  });
}

/** Cancel before Billing finished. If the stock was taken, it goes back. */
export async function cancelTransfer({ guid, companyGuid, actor }) {
  await prepare();
  return withTx(async (conn) => {
    const t = await lockTransfer(conn, guid);
    if (t.fromCompanyGuid !== companyGuid) throw bad("Transfer not found.", 404);
    if (!["draft", "returned", "with_billing"].includes(t.status)) throw bad("This transfer can no longer be cancelled. The receiving company can reject it instead.", 409);
    if (t.status === "with_billing" && t.stockOutId) {
      try {
        await reverseStockOut(conn, { companyGuid, stockOutId: t.stockOutId, actor, note: `C-S Transfer ${t.transferNo} cancelled` });
      } catch (e) { throw bad(e.message, 409); }
    }
    await conn.query("UPDATE stock_transfers SET status = 'cancelled', stockOutId = NULL WHERE guid = ?", [guid]);
    await logEvent(conn, { transferGuid: guid, companyGuid, action: "cancelled", by: actor });
    return { ok: true };
  });
}

/**
 * Delete (hide) a transfer. Only one that holds no stock and is not in front of the other company can go:
 * a draft, a returned one (its stock is already back) or a cancelled one. One with Billing must be cancelled first,
 * one awaiting approval has to be rejected by the receiver, and a received one has already moved stock.
 */
export async function softDeleteTransfer({ guid, companyGuid, actor }) {
  await ensureStockTransferTables();
  return withTx(async (conn) => {
    const t = await lockTransfer(conn, guid);
    if (t.fromCompanyGuid !== companyGuid) throw bad("Transfer not found.", 404);
    if (t.deletedAt) throw bad("This transfer is already deleted.", 409);
    if (t.status === "with_billing") throw bad("This transfer is with Billing and its stock is on hold. Cancel it first, then delete it.", 409);
    if (t.status === "awaiting_approval") throw bad("This transfer is waiting for the receiving company. It has to be rejected by them first.", 409);
    if (t.status === "received") throw bad("This transfer was received and the stock has moved, so it cannot be deleted.", 409);
    await conn.query("UPDATE stock_transfers SET deletedAt = NOW(), deletedBy = ? WHERE guid = ?", [actor, guid]);
    await logEvent(conn, { transferGuid: guid, companyGuid, action: "deleted", by: actor });
    return { transferNo: t.transferNo };
  });
}

export async function restoreTransfer({ guid, companyGuid, actor }) {
  await ensureStockTransferTables();
  return withTx(async (conn) => {
    const t = await lockTransfer(conn, guid);
    if (t.fromCompanyGuid !== companyGuid) throw bad("Transfer not found.", 404);
    if (!t.deletedAt) throw bad("This transfer is not deleted.", 409);
    await conn.query("UPDATE stock_transfers SET deletedAt = NULL, deletedBy = NULL WHERE guid = ?", [guid]);
    await logEvent(conn, { transferGuid: guid, companyGuid, action: "restored", by: actor });
    return { transferNo: t.transferNo };
  });
}

// ------------------------------------------------------------------ billing

/**
 * Billing files the invoice. Invoice (file + number + date) and a price for every model are required;
 * the challan and e-way bill are optional. A file left out keeps the one already saved (a re-bill after a return).
 */
export async function completeBilling({ guid, companyGuid, actor, invoiceNo, invoiceDate, invoiceFile, challanFile, ewayBillFile, prices }) {
  await prepare();
  return withTx(async (conn) => {
    const t = await lockTransfer(conn, guid);
    if (t.fromCompanyGuid !== companyGuid) throw bad("Transfer not found.", 404);
    if (t.status !== "with_billing") throw bad("This transfer is not waiting for Billing.", 409);

    const no = String(invoiceNo || "").trim();
    if (!no) throw bad("Enter the invoice number.");
    const date = cleanDate(invoiceDate);
    if (!date) throw bad("Enter the invoice date.");
    const invoice = invoiceFile || t.invoiceFile;
    if (!invoice) throw bad("Upload the invoice.");

    const items = await loadLines(conn, guid);
    let total = 0;
    for (const i of items) {
      const raw = prices?.[i.guid];
      const price = raw === "" || raw === null || raw === undefined ? NaN : Number(raw);
      if (!Number.isFinite(price) || price < 0) throw bad(`Enter the price of "${i.itemName} ${i.variantName || ""}".`.replace("  ", " "));
      total += price * i.qty;
      await conn.query("UPDATE stock_transfer_items SET price = ? WHERE guid = ?", [price, i.guid]);
    }
    await conn.query(
      `UPDATE stock_transfers SET status = 'awaiting_approval', invoiceNo = ?, invoiceDate = ?, invoiceFile = ?, challanFile = ?, ewayBillFile = ?,
              totalValue = ?, billedBy = ?, billedAt = NOW(), returnReason = NULL, returnedBy = NULL, returnedAt = NULL WHERE guid = ?`,
      [no, date, invoice, challanFile || t.challanFile || null, ewayBillFile || t.ewayBillFile || null, Math.round(total * 100) / 100, actor, guid]
    );
    await logEvent(conn, { transferGuid: guid, companyGuid, action: "billed", detail: `Invoice ${no}`, by: actor });
    return { transferNo: t.transferNo, toCompanyGuid: t.toCompanyGuid };
  });
}

// ------------------------------------------------------------------ receiver

async function findOrCreateVendor(conn, toCompanyGuid, from) {
  const gst = String(from.gstNumber || "").trim();
  const [rows] = await conn.query(
    `SELECT vendorId FROM inventoryvendor WHERE companyGuid = ? AND isDeleted = 0
       AND ((? <> '' AND (vendorGST = ? OR vendorGSTIN = ?)) OR LOWER(vendorFirmName) = LOWER(?)) LIMIT 1`,
    [toCompanyGuid, gst, gst, gst, from.name]
  );
  if (rows.length) return rows[0].vendorId;
  const vendorId = randomUUID();
  await conn.query(
    "INSERT INTO inventoryvendor (vendorId, companyGuid, vendorFirmName, vendorContactPerson, vendorContactNo, vendorEmail, vendorGST, vendorAddress, isDeleted) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)",
    [vendorId, toCompanyGuid, from.name, "", from.phone || "", from.email || "", gst, from.address || ""]
  );
  return vendorId;
}

/** B checked the goods against the sender's list and approves: B gets a finalized Stock In and its stock goes up. */
export async function approveTransfer({ guid, companyGuid, actor, mapping = {} }) {
  await prepare();
  return withTx(async (conn) => {
    const t = await lockTransfer(conn, guid);
    if (t.toCompanyGuid !== companyGuid) throw bad("Transfer not found.", 404);
    if (t.status !== "awaiting_approval") throw bad("This transfer is not waiting for approval.", 409);

    const items = await loadLines(conn, guid);
    const picked = [];
    for (const i of items) {
      const variantId = mapping[i.guid] || i.receivedVariantId;
      if (!variantId) throw bad(`Choose which of your items matches "${i.itemName} ${i.variantName || ""}".`.replace("  ", " "));
      const [[mine]] = await conn.query(
        `SELECT v.itemVariantId, v.variantName, im.itemName, im.isTrackable, im.unitId
         FROM inventoryitemvariant v JOIN inventoryitemmaster im ON im.itemId = v.itemId
         WHERE v.itemVariantId = ? AND v.companyGuid = ? AND v.isDeleted = 0`,
        [variantId, companyGuid]
      );
      if (!mine) throw bad("A selected item was not found in your Item Master.", 404);
      if (!!mine.isTrackable !== !!i.isSerialized) {
        throw bad(`"${mine.itemName}" is ${mine.isTrackable ? "serialized" : "not serialized"} but the item sent is ${i.isSerialized ? "serialized" : "not serialized"}. Choose a matching item.`);
      }
      const [[combo]] = await conn.query("SELECT 1 AS x FROM inventorycombomapping WHERE parentVariantId = ? AND isDeleted = 0 LIMIT 1", [variantId]);
      if (combo) throw bad(`"${mine.itemName}" is a combo; choose a normal item.`);
      picked.push({ item: i, mine });
    }

    const allSerials = items.flatMap((i) => i.serials.map((s) => s.serialNumber));
    if (allSerials.length) {
      const [dups] = await conn.query(`SELECT serialNumber FROM inventorystockinserial WHERE serialNumber IN (?) AND isDeleted = 0 AND companyGuid = ? AND ${HOLDING_SQL} LIMIT 1`, [allSerials, companyGuid]);
      if (dups.length) throw bad(`Serial number ${dups[0].serialNumber} already exists in your stock. Reject the transfer with a reason.`, 409);
    }

    const [[from]] = await conn.query("SELECT * FROM companies WHERE guid = ?", [t.fromCompanyGuid]);
    const vendorId = await findOrCreateVendor(conn, companyGuid, from);
    const stockInId = `${t.transferNo}-IN`;
    await conn.query(
      `INSERT INTO inventorystockin (stockInId, vendorId, invoiceNo, invoiceDate, remarks, invoiceFile, status, totalAmount, isDue, isRoundOff, companyGuid, createdBy, finalizedOn)
       VALUES (?, ?, ?, ?, ?, ?, 1, ?, 0, 0, ?, ?, NOW())`,
      [stockInId, vendorId, t.invoiceNo, t.invoiceDate, `C-S Transfer ${t.transferNo} from ${from.name}`, t.invoiceFile, t.totalValue, companyGuid, actor]
    );

    for (const { item, mine } of picked) {
      const price = Number(item.price || 0);
      const detailId = randomUUID();
      await conn.query(
        `INSERT INTO inventorystockindetail (stockInDetailId, stockInId, itemVariantId, unitId, stockInQty, defaultPcsQty, finalPcsQty, purchaseRate, companyGuid, createdBy)
         VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?)`,
        [detailId, stockInId, mine.itemVariantId, mine.unitId || null, item.qty, item.qty, price, companyGuid, actor]
      );
      if (item.isSerialized) {
        for (const s of item.serials) {
          const serialId = randomUUID();
          const serialGuid = randomUUID();
          await conn.query(
            `INSERT INTO inventorystockinserial (serialId, guid, stockInDetailId, stockInId, itemVariantId, serialNumber, companyGuid, landingPrice, serialStatus, vendorId)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Available', ?)`,
            [serialId, serialGuid, detailId, stockInId, mine.itemVariantId, s.serialNumber, companyGuid, price, vendorId]
          );
          await recordSerialMovement(conn, {
            companyGuid, serialNumberGuid: serialGuid, serialValue: s.serialNumber, actionType: "InStock", status: "Available",
            firmName: from.name, createdBy: actor, notes: `C-S Transfer ${t.transferNo} from ${from.name}`,
          });
        }
      }
      // Same stock arithmetic as Finalize Stock In (app/Inventory/FinalizeStockIn).
      await conn.query(
        `INSERT INTO inventoryvariantstock (itemVariantId, availablePCS, avgPurchaseRate, lastPurchaseRate) VALUES (?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           avgPurchaseRate = IF(availablePCS + VALUES(availablePCS) = 0, VALUES(avgPurchaseRate), ((availablePCS * avgPurchaseRate) + (VALUES(availablePCS) * VALUES(avgPurchaseRate))) / (availablePCS + VALUES(availablePCS))),
           availablePCS = availablePCS + VALUES(availablePCS),
           lastPurchaseRate = VALUES(lastPurchaseRate)`,
        [mine.itemVariantId, item.qty, price, price]
      );
      await conn.query("UPDATE inventoryitemvariant SET purchasePrice = ? WHERE itemVariantId = ?", [price, mine.itemVariantId]);
      if (!item.isSerialized) {
        await addNonSerializedBatch(conn, { companyGuid, itemVariantId: mine.itemVariantId, godownGuid: null, stockInDetailId: detailId, purchaseRate: price, qty: item.qty, vendorId });
      }
      await conn.query("UPDATE stock_transfer_items SET receivedVariantId = ? WHERE guid = ?", [mine.itemVariantId, item.guid]);
    }

    await conn.query("UPDATE stock_transfers SET status = 'received', receivedBy = ?, receivedAt = NOW(), stockInId = ? WHERE guid = ?", [actor, stockInId, guid]);
    await logEvent(conn, { transferGuid: guid, companyGuid, action: "received", detail: `Stock In ${stockInId}`, by: actor });
    return { transferNo: t.transferNo, stockInId, fromCompanyGuid: t.fromCompanyGuid };
  });
}

/** B rejects: the sender's Stock Out is reversed (stock and serials come back) and Billing sees the reason. */
export async function rejectTransfer({ guid, companyGuid, actor, reason }) {
  await prepare();
  const why = String(reason || "").trim().slice(0, 1000);
  if (!why) throw bad("Write the reason for rejecting this transfer.");
  return withTx(async (conn) => {
    const t = await lockTransfer(conn, guid);
    if (t.toCompanyGuid !== companyGuid) throw bad("Transfer not found.", 404);
    if (t.status !== "awaiting_approval") throw bad("This transfer is not waiting for approval.", 409);
    if (t.stockOutId) {
      try {
        await reverseStockOut(conn, { companyGuid: t.fromCompanyGuid, stockOutId: t.stockOutId, actor, note: `C-S Transfer ${t.transferNo} rejected: ${why}`.slice(0, 250) });
      } catch (e) { throw bad(e.message, 409); }
    }
    await conn.query("UPDATE stock_transfers SET status = 'returned', stockOutId = NULL, returnReason = ?, returnedBy = ?, returnedAt = NOW() WHERE guid = ?", [why, actor, guid]);
    await logEvent(conn, { transferGuid: guid, companyGuid, action: "rejected", detail: why, by: actor });
    return { transferNo: t.transferNo, fromCompanyGuid: t.fromCompanyGuid };
  });
}

// ------------------------------------------------------------------ reading

export async function listTransfers({ companyGuid, dir = "out", status = "", q = "", deleted = false, page = 1, pageSize = 20 }) {
  await ensureStockTransferTables();
  const out = dir !== "in";
  const base = out
    ? "t.fromCompanyGuid = ?"
    : `t.toCompanyGuid = ? AND t.status IN (${B_VISIBLE.map(() => "?").join(",")})`;
  const baseArgs = out ? [companyGuid] : [companyGuid, ...B_VISIBLE];

  // Deleted transfers show only to the sender, in the "Deleted" view; the receiver never sees them.
  const showDeleted = out && !!deleted;
  const where = [base, showDeleted ? "t.deletedAt IS NOT NULL" : "t.deletedAt IS NULL"];
  const args = [...baseArgs];
  if (status) { where.push("t.status = ?"); args.push(status); }
  if (q) {
    where.push("(t.transferNo LIKE ? OR t.invoiceNo LIKE ? OR EXISTS (SELECT 1 FROM stock_transfer_serials s WHERE s.transferGuid = t.guid AND s.serialNumber LIKE ?) OR EXISTS (SELECT 1 FROM stock_transfer_items i WHERE i.transferGuid = t.guid AND (i.itemName LIKE ? OR i.variantName LIKE ?)))");
    const like = `%${q}%`;
    args.push(like, like, like, like, like);
  }
  const size = Math.min(Math.max(Number(pageSize) || 20, 1), 100);
  const offset = (Math.max(Number(page) || 1, 1) - 1) * size;

  const [rows] = await mysqlPool.query(
    `SELECT t.guid, t.transferNo, t.status, t.remark, t.invoiceNo, t.invoiceDate, t.totalValue, t.createdBy, t.createdAt, t.sentToBillingAt, t.billedAt, t.receivedAt,
            t.returnReason, t.returnedAt, t.deletedAt, t.deletedBy, fc.name AS fromCompany, tc.name AS toCompany,
            (SELECT COALESCE(SUM(i.qty),0) FROM stock_transfer_items i WHERE i.transferGuid = t.guid) AS totalQty,
            (SELECT COUNT(*) FROM stock_transfer_items i WHERE i.transferGuid = t.guid) AS lineCount
     FROM stock_transfers t
     JOIN companies fc ON fc.guid = t.fromCompanyGuid JOIN companies tc ON tc.guid = t.toCompanyGuid
     WHERE ${where.join(" AND ")} ORDER BY t.createdAt DESC LIMIT ? OFFSET ?`,
    [...args, size, offset]
  );
  const [[{ total }]] = await mysqlPool.query(`SELECT COUNT(*) AS total FROM stock_transfers t WHERE ${where.join(" AND ")}`, args);
  const [countRows] = await mysqlPool.query(`SELECT t.status, COUNT(*) AS n FROM stock_transfers t WHERE ${base} AND t.deletedAt IS NULL GROUP BY t.status`, baseArgs);
  const counts = Object.fromEntries(countRows.map((r) => [r.status, Number(r.n)]));
  let deletedCount = 0;
  if (out) [[{ n: deletedCount }]] = await mysqlPool.query("SELECT COUNT(*) AS n FROM stock_transfers t WHERE t.fromCompanyGuid = ? AND t.deletedAt IS NOT NULL", [companyGuid]);
  return { rows, total: Number(total), page: Number(page) || 1, pageSize: size, counts, deletedCount: Number(deletedCount) };
}

/** One transfer, for the sender, or for the receiver once Billing has filed it. */
export async function getTransfer({ guid, companyGuid }) {
  await ensureStockTransferTables();
  const [[t]] = await mysqlPool.query(
    `SELECT t.*, fc.name AS fromCompany, tc.name AS toCompany FROM stock_transfers t
     JOIN companies fc ON fc.guid = t.fromCompanyGuid JOIN companies tc ON tc.guid = t.toCompanyGuid WHERE t.guid = ?`,
    [guid]
  );
  const isFrom = t?.fromCompanyGuid === companyGuid;
  const isTo = t?.toCompanyGuid === companyGuid;
  if (!t || (!isFrom && !(isTo && B_VISIBLE.includes(t.status) && !t.deletedAt))) throw bad("Transfer not found.", 404);

  const items = await loadLines(mysqlPool, guid);
  if (isTo && t.status === "awaiting_approval") {
    // Suggest the receiver's item with the same name, so the receiver mostly just confirms.
    for (const i of items) {
      const [[m]] = await mysqlPool.query(
        `SELECT v.itemVariantId FROM inventoryitemvariant v JOIN inventoryitemmaster im ON im.itemId = v.itemId
         WHERE v.companyGuid = ? AND v.isDeleted = 0 AND LOWER(v.variantName) = LOWER(?) AND im.isTrackable = ?
         ORDER BY (LOWER(im.itemName) = LOWER(?)) DESC LIMIT 1`,
        [companyGuid, i.variantName || "", i.isSerialized ? 1 : 0, i.itemName || ""]
      );
      i.suggestedVariantId = i.receivedVariantId || m?.itemVariantId || null;
    }
    const ids = items.map((i) => i.suggestedVariantId).filter(Boolean);
    if (ids.length) {
      const [names] = await mysqlPool.query(
        "SELECT v.itemVariantId, v.variantName, im.itemName FROM inventoryitemvariant v JOIN inventoryitemmaster im ON im.itemId = v.itemId WHERE v.itemVariantId IN (?)", [ids]);
      const byId = new Map(names.map((n) => [n.itemVariantId, n]));
      for (const i of items) i.suggested = byId.get(i.suggestedVariantId) || null;
    }
  }
  const [events] = await mysqlPool.query("SELECT action, detail, byUser, createdAt FROM stock_transfer_events WHERE transferGuid = ? ORDER BY id", [guid]);
  return { ...t, side: isFrom ? "from" : "to", items, events };
}

/** Items of the user's company with the stock that can still be transferred (combos are left out). */
export async function searchItems({ companyGuid, q }) {
  await ensureStockTransferTables();
  const term = String(q || "").trim();
  if (term.length < 2) return [];
  const like = `%${term}%`;
  const [rows] = await mysqlPool.query(
    `SELECT v.itemVariantId, v.variantName, im.itemName, im.isTrackable,
            CASE WHEN im.isTrackable = 1
              THEN (SELECT COUNT(*) FROM inventorystockinserial s WHERE s.itemVariantId = v.itemVariantId AND s.companyGuid = v.companyGuid AND s.isDeleted = 0 AND s.serialStatus = 'Available')
              ELSE COALESCE((SELECT st.availablePCS FROM inventoryvariantstock st WHERE st.itemVariantId = v.itemVariantId), 0) END AS available
     FROM inventoryitemvariant v JOIN inventoryitemmaster im ON im.itemId = v.itemId
     WHERE v.companyGuid = ? AND v.isDeleted = 0 AND im.isDeleted = 0 AND (im.itemName LIKE ? OR v.variantName LIKE ?)
       AND NOT EXISTS (SELECT 1 FROM inventorycombomapping c WHERE c.parentVariantId = v.itemVariantId AND c.isDeleted = 0)
     ORDER BY im.itemName, v.variantName LIMIT 20`,
    [companyGuid, like, like]
  );
  return rows.map((r) => ({ ...r, isTrackable: !!r.isTrackable, available: Number(r.available) }));
}

export async function availableSerials({ companyGuid, itemVariantId }) {
  const [rows] = await mysqlPool.query(
    "SELECT serialId, serialNumber FROM inventorystockinserial WHERE itemVariantId = ? AND companyGuid = ? AND isDeleted = 0 AND serialStatus = 'Available' ORDER BY serialNumber",
    [itemVariantId, companyGuid]
  );
  return rows;
}

/** Companies the user's company can send to. */
export async function targetCompanies(companyGuid) {
  const [rows] = await mysqlPool.query("SELECT guid, name FROM companies WHERE isActive = 1 AND guid <> ? ORDER BY name", [companyGuid]);
  return rows;
}
