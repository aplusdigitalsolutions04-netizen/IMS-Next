import { mysqlPool } from "@/lib/db";
import { ensureEcomStockOutTables, ensureEcomReturnTables } from "@/lib/ecomMigration";
import { postStockOut, reverseStockOut, prepareStockOut } from "@/lib/stockOutPosting";
import { withTx, audit } from "./service";

// Confirming an e-commerce order = posting its Stock Out through the shared lib/stockOutPosting.js.
// The user checks quantity and price first; each line is either "sent as ordered" (one click) or the
// product / quantity actually sent is changed, which needs a reason from the Reason master.
// For EDIT_HOURS after the Stock Out the Sent product can still be corrected: the old Stock Out is
// reversed and a new one posted in the same transaction (correctStockOut).

// How long the Sent product can still be corrected after Stock Out.
export const EDIT_HOURS = Number(process.env.ECOM_EDIT_HOURS || 48);

/** A user-fixable problem (bad input / wrong state). Routes turn it into a 400 / 403 / 409. */
export class EcomInputError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

const bad = (m, status) => new EcomInputError(m, status);

const parseSerials = (json) => { try { return json ? JSON.parse(json) : []; } catch { return []; } };

async function loadItems(conn, orderGuid) {
  const [items] = await conn.query(
    `SELECT i.*, s.sku, s.itemVariantId AS orderedVariantId
     FROM ecom_order_items i LEFT JOIN ecom_sku_master s ON s.guid = i.skuGuid
     WHERE i.orderGuid = ? ORDER BY i.guid FOR UPDATE`,
    [orderGuid]
  );
  if (!items.length) throw bad("This order has no products.", 409);
  const unlinked = items.filter((i) => !i.orderedVariantId);
  if (unlinked.length) throw bad(`Link the SKU to an Item Master item first: ${unlinked.map((i) => i.sku || i.description.slice(0, 30)).join(", ")}.`, 409);
  return items;
}

/**
 * Turn the user's input into validated lines.
 *   inputs    [{ guid, sentVariantId?, sentQty?, reasonGuid?, remark?, serialIds? }]
 *   baseline  Map(item guid -> current Sent state) used for a line that is not listed; without it, an unlisted
 *             line is "sent as ordered". A listed line is taken exactly as given (missing fields = as ordered).
 * Must run when the stock the lines need is available (after a reverse, in a correction).
 */
async function buildLines(conn, { companyGuid, items, inputs, baseline = null }) {
  const byGuid = new Map(inputs.map((x) => [x.guid, x]));
  for (const guid of byGuid.keys()) if (!items.some((i) => i.guid === guid)) throw bad("An item in the request does not belong to this order.");

  const lines = [];
  for (const item of items) {
    const inp = byGuid.get(item.guid) || baseline?.get(item.guid) || {};
    const sentVariantId = inp.sentVariantId || item.orderedVariantId;
    const sentQty = inp.sentQty === undefined || inp.sentQty === null || inp.sentQty === "" ? item.quantity : Number(inp.sentQty);
    if (!Number.isInteger(sentQty) || sentQty < 1 || sentQty > 10000) throw bad("Quantity sent must be a whole number between 1 and 10000.");
    const changed = sentVariantId !== item.orderedVariantId || sentQty !== item.quantity;

    // A different item needs a reason; a different quantity of the same item may carry one but does not need it.
    let reasonGuid = null;
    const itemChanged = sentVariantId !== item.orderedVariantId;
    if (changed && !inp.reasonGuid && itemChanged) throw bad(`Choose a reason for sending a different item for "${item.description.slice(0, 40)}".`);
    if (changed && inp.reasonGuid) {
      const [[reason]] = await conn.query("SELECT guid FROM ecom_reasons WHERE guid = ? AND companyGuid = ? AND isActive = 1 AND deletedAt IS NULL", [inp.reasonGuid, companyGuid]);
      // A reason that was switched off after it was recorded can stay on an unchanged correction, but not be newly chosen.
      if (!reason && inp.reasonGuid !== item.reasonGuid) throw bad("The selected reason is not available.");
      reasonGuid = inp.reasonGuid;
    }
    const remark = String(inp.remark || "").trim().slice(0, 1000) || null;

    const [[variant]] = await conn.query(
      `SELECT v.itemVariantId, v.variantName, im.itemName, im.isTrackable
       FROM inventoryitemvariant v JOIN inventoryitemmaster im ON im.itemId = v.itemId AND im.companyGuid = v.companyGuid
       WHERE v.itemVariantId = ? AND v.companyGuid = ? AND v.isDeleted = 0`,
      [sentVariantId, companyGuid]
    );
    if (!variant) throw bad("The product to send was not found in Item Master.");

    // Serialized items need exactly one available serial per unit; non-serialized never ask for one.
    let serials = [];
    if (variant.isTrackable) {
      const ids = [...new Set((inp.serialIds || []).map(String))];
      if (ids.length !== sentQty) throw bad(`Pick ${sentQty} serial number(s) for "${variant.itemName}" (${ids.length} picked).`);
      const [rows] = await conn.query(
        `SELECT serialId, serialNumber FROM inventorystockinserial
         WHERE serialId IN (?) AND itemVariantId = ? AND companyGuid = ? AND isDeleted = 0 AND serialStatus = 'Available' FOR UPDATE`,
        [ids, sentVariantId, companyGuid]
      );
      if (rows.length !== ids.length) throw bad("One or more picked serial numbers are not available any more. Refresh and pick again.", 409);
      serials = rows.map((r) => ({ stockInSerialId: r.serialId, serialNumber: r.serialNumber }));
    } else if (inp.serialIds?.length) {
      throw bad(`"${variant.itemName}" is not serialized; no serial numbers are needed.`);
    }

    // Revenue per unit stays what the customer was charged for the ordered line (ex-tax).
    const unit = item.unitPrice != null ? Number(item.unitPrice) : (item.totalAmount != null ? Number(item.totalAmount) / item.quantity : 0);
    lines.push({ item, variant, sentVariantId, sentQty, changed, reasonGuid, remark, serials, unit });
  }
  return lines;
}

/** Post the Stock Out for the lines and write the Sent state onto the order. Returns { stockOutId }. */
async function postLines(conn, { companyGuid, order, lines, actor, isCorrection }) {
  const { stockOutId, detailIds } = await postStockOut(conn, {
    companyGuid, refNo: order.orderId, orderId: order.orderId, trackingId: order.awb, issueDate: null, issuedBy: actor,
    platformId: order.platform, dispatchSerials: true, uniqueId: true, actor,
    movementNote: `E-commerce order ${order.orderId || order.guid}${isCorrection ? " (corrected)" : ""}`,
    items: lines.map((l) => ({ itemVariantId: l.sentVariantId, issueQty: l.sentQty, sellingPrice: l.unit, serials: l.serials })),
  });
  for (let n = 0; n < lines.length; n++) {
    const l = lines[n];
    await conn.query(
      `UPDATE ecom_order_items SET sentVariantId=?, sentQty=?, reasonGuid=?, remark=?, changedBy=?, changedAt=?, stockOutDetailId=?, sentSerials=? WHERE guid=?`,
      [l.sentVariantId !== l.item.orderedVariantId ? l.sentVariantId : null, l.sentQty !== l.item.quantity ? l.sentQty : null,
        l.reasonGuid, l.remark, l.changed || l.remark ? actor : null, l.changed || l.remark ? new Date() : null, detailIds[n],
        l.serials.length ? JSON.stringify(l.serials) : null, l.item.guid]
    );
  }
  return stockOutId;
}

const describeSent = (l) => `${l.variant.itemName} · ${l.variant.variantName} x${l.sentQty}`;

/**
 * Confirm an order: the user has checked quantity and price, so its Stock Out is posted now.
 * @param inputs  [{ guid, sentVariantId?, sentQty?, reasonGuid?, remark?, serialIds? }] — a line that is
 *                not listed (or has no changes) is sent exactly as ordered.
 */
export async function confirmStockOut({ companyGuid, orderGuid, inputs = [], actor }) {
  await ensureEcomStockOutTables();
  await prepareStockOut(); // DDL must happen before the transaction

  return withTx(async (conn) => {
    const [[order]] = await conn.query("SELECT * FROM ecom_orders WHERE guid = ? AND companyGuid = ? FOR UPDATE", [orderGuid, companyGuid]);
    if (!order) throw bad("Order not found.", 404);
    if (order.deletedAt) throw bad("This order is deleted. Restore it before stock out.", 409);
    if (order.stockOutId) throw bad("This order is already stocked out.", 409);
    if (order.needsReview) throw bad("This order still needs review (Order ID or product missing). Fix it before stock out.", 409);

    const items = await loadItems(conn, orderGuid);
    const lines = await buildLines(conn, { companyGuid, items, inputs });
    const stockOutId = await postLines(conn, { companyGuid, order, lines, actor, isCorrection: false });

    for (const l of lines.filter((x) => x.changed)) {
      await audit(conn, { companyGuid, orderGuid, entity: "item", entityId: l.item.guid, action: "sent_changed",
        oldValue: `${l.item.sku} x${l.item.quantity}`, newValue: describeSent(l), details: { reasonGuid: l.reasonGuid, remark: l.remark }, by: actor });
    }
    await conn.query(
      "UPDATE ecom_orders SET stockOutId=?, stockedOutAt=NOW(), stockedOutBy=?, editUntil=DATE_ADD(NOW(), INTERVAL ? HOUR) WHERE guid=?",
      [stockOutId, actor, EDIT_HOURS, orderGuid]
    );
    await audit(conn, { companyGuid, orderGuid, entity: "order", entityId: orderGuid, action: "stocked_out", newValue: stockOutId,
      details: { items: lines.length, changed: lines.filter((l) => l.changed).length }, by: actor });

    const [[after]] = await conn.query("SELECT editUntil FROM ecom_orders WHERE guid = ?", [orderGuid]);
    return { stockOutId, editUntil: after.editUntil };
  });
}

/**
 * Correct what was sent, while the 48-hour window is open. The old Stock Out is reversed (stock, purchase
 * batches and serials go back exactly) and a new one is posted, all in one transaction: if the new Sent
 * product cannot be stocked out (not enough stock, serial gone, missing reason) nothing changes.
 * `inputs` as in confirmStockOut, except a line that is not listed keeps what it was sent as before.
 * The window is not extended by a correction.
 */
export async function correctStockOut({ companyGuid, orderGuid, inputs = [], actor }) {
  await ensureEcomReturnTables(); // also ensures the stock-out tables

  await prepareStockOut();

  return withTx(async (conn) => {
    const [[order]] = await conn.query(
      "SELECT *, (editUntil IS NOT NULL AND editUntil > NOW()) AS windowOpen FROM ecom_orders WHERE guid = ? AND companyGuid = ? FOR UPDATE",
      [orderGuid, companyGuid]
    );
    if (!order) throw bad("Order not found.", 404);
    if (order.deletedAt) throw bad("This order is deleted.", 409);
    if (!order.stockOutId) throw bad("This order has not been stocked out yet.", 409);
    if (!order.windowOpen) throw bad(`The ${EDIT_HOURS}-hour correction window for this order is over; what was sent is locked. An admin can reopen it.`, 403);

    const [[{ returns }]] = await conn.query("SELECT COUNT(*) AS returns FROM ecom_returns WHERE orderGuid = ? AND deletedAt IS NULL", [orderGuid]);
    if (returns > 0) throw bad("A return is already registered for this order, so what was sent can no longer be changed.", 409);

    const items = await loadItems(conn, orderGuid);
    // What each line was sent as until now: the baseline for lines the request does not mention.
    const baseline = new Map(items.map((i) => [i.guid, {
      sentVariantId: i.sentVariantId || null, sentQty: i.sentQty ?? null, reasonGuid: i.reasonGuid, remark: i.remark,
      serialIds: parseSerials(i.sentSerials).map((s) => s.stockInSerialId),
    }]));
    // Readable "what it was" text for the history.
    const wasIds = [...new Set(items.filter((i) => i.sentVariantId || i.sentQty).map((i) => i.sentVariantId || i.orderedVariantId))];
    const [wasRows] = wasIds.length
      ? await conn.query(
          `SELECT v.itemVariantId, v.variantName, im.itemName FROM inventoryitemvariant v
           JOIN inventoryitemmaster im ON im.itemId = v.itemId AND im.companyGuid = v.companyGuid WHERE v.itemVariantId IN (?)`,
          [wasIds]
        )
      : [[]];
    const wasName = new Map(wasRows.map((r) => [r.itemVariantId, `${r.itemName} · ${r.variantName}`]));
    const before = new Map(items.map((i) => [i.guid,
      i.sentVariantId || i.sentQty ? `${wasName.get(i.sentVariantId || i.orderedVariantId) || "item"} x${i.sentQty ?? i.quantity}` : "as ordered"]));

    try {
      await reverseStockOut(conn, { companyGuid, stockOutId: order.stockOutId, actor, note: `Stock Out ${order.stockOutId} reversed for a correction` });
    } catch (e) {
      throw bad(e.message, 409);
    }
    const lines = await buildLines(conn, { companyGuid, items, inputs, baseline });
    const stockOutId = await postLines(conn, { companyGuid, order, lines, actor, isCorrection: true });

    for (const l of lines) {
      const was = before.get(l.item.guid);
      const now = l.changed ? describeSent(l) : "as ordered";
      if (was !== "as ordered" || l.changed) {
        await audit(conn, { companyGuid, orderGuid, entity: "item", entityId: l.item.guid, action: "sent_corrected",
          oldValue: was, newValue: now, details: { reasonGuid: l.reasonGuid, remark: l.remark }, by: actor });
      }
    }
    await conn.query("UPDATE ecom_orders SET stockOutId = ? WHERE guid = ?", [stockOutId, orderGuid]);
    await audit(conn, { companyGuid, orderGuid, entity: "order", entityId: orderGuid, action: "stock_out_corrected", oldValue: order.stockOutId, newValue: stockOutId,
      details: { changed: lines.filter((l) => l.changed).length }, by: actor });
    return { stockOutId, editUntil: order.editUntil };
  });
}

/** Admin: open the correction window again for another EDIT_HOURS (logged). */
export async function reopenWindow({ companyGuid, orderGuid, actor }) {
  await ensureEcomStockOutTables();
  return withTx(async (conn) => {
    const [[order]] = await conn.query("SELECT stockOutId, deletedAt FROM ecom_orders WHERE guid = ? AND companyGuid = ? FOR UPDATE", [orderGuid, companyGuid]);
    if (!order || order.deletedAt) throw bad("Order not found.", 404);
    if (!order.stockOutId) throw bad("This order has not been stocked out yet.", 409);
    await conn.query("UPDATE ecom_orders SET editUntil = DATE_ADD(NOW(), INTERVAL ? HOUR) WHERE guid = ?", [EDIT_HOURS, orderGuid]);
    await audit(conn, { companyGuid, orderGuid, entity: "order", entityId: orderGuid, action: "window_reopened", details: { hours: EDIT_HOURS }, by: actor });
    const [[after]] = await conn.query("SELECT editUntil FROM ecom_orders WHERE guid = ?", [orderGuid]);
    return { editUntil: after.editUntil };
  });
}

/** Available serial numbers of a variant, for the picker. */
export async function listAvailableSerials(companyGuid, variantId, q = "") {
  const like = `%${q}%`;
  const [rows] = await mysqlPool.query(
    `SELECT serialId, serialNumber FROM inventorystockinserial
     WHERE itemVariantId = ? AND companyGuid = ? AND isDeleted = 0 AND serialStatus = 'Available' ${q ? "AND serialNumber LIKE ?" : ""}
     ORDER BY serialNumber LIMIT 300`,
    q ? [variantId, companyGuid, like] : [variantId, companyGuid]
  );
  return rows;
}
