import fs from "node:fs";
import path from "node:path";
import crypto, { randomUUID } from "node:crypto";
import { mysqlPool } from "@/lib/db";
import { ensureEcomReturnTables } from "@/lib/ecomMigration";
import { consumeNonSerializedBatch, releaseNonSerializedBatch } from "@/lib/nonSerializedBatchHelpers";
import { ensureNonSerializedBatchTable } from "@/lib/nonSerializedBatchMigration";
import { recordSerialMovement } from "@/lib/helpers";
import { withTx, audit, ecomUploadsDir } from "./service";
import { EcomInputError } from "./stockOut";
import { isUsableCarrierStatus, DELIVERED_CODE } from "./carrierStatus";
import { computeReturn, receiptFingerprint, STATUS } from "./returnCalc";

// Marketplace returns, ported from the Amazon Label Scanner (returnService.js) and tied to IMS stock:
//   register  a return AWB against one stocked-out order line (expected quantity)
//   receive   what physically arrived (receipts, duplicate-safe)
//   inspect   good / damaged / wrong units -> good units go back into stock, serials are checked one by one
//   close     reconcile: units that never came back count as missing
// Stock rules: a good non-serialized unit is added back to variant stock (combos: to their parts);
// a damaged non-serialized unit is a write-off (IMS has no damaged stock for non-serialized items), so it is
// only recorded. A serialized unit is checked against the serials that were sent: the same serial goes back to
// Available (good) or Damaged; a serial that was not sent counts as Wrong and nothing is changed for it.

const bad = (m, status) => new EcomInputError(m, status);
const cleanAwb = (v) => String(v ?? "").trim().toUpperCase();
const parseJson = (v, fallback) => { try { return typeof v === "string" ? JSON.parse(v) : v ?? fallback; } catch { return fallback; } };

/** The units actually sent for an order line (the Sent product / quantity, else what was ordered). */
async function lockLine(conn, companyGuid, itemGuid) {
  const [[row]] = await conn.query(
    `SELECT i.*, o.orderId, o.awb AS outboundAwb, o.stockOutId, o.deletedAt AS orderDeletedAt, o.platform, s.sku, s.itemVariantId AS orderedVariantId
     FROM ecom_order_items i JOIN ecom_orders o ON o.guid = i.orderGuid
     LEFT JOIN ecom_sku_master s ON s.guid = i.skuGuid
     WHERE i.guid = ? AND i.companyGuid = ? AND o.companyGuid = ? FOR UPDATE`,
    [itemGuid, companyGuid, companyGuid]
  );
  if (!row || row.orderDeletedAt) throw bad("Order item not found.", 404);
  if (!row.stockOutId) throw bad("This order has not been stocked out, so nothing can be returned yet.", 409);
  return { ...row, sentVariant: row.sentVariantId || row.orderedVariantId, sentQuantity: row.sentQty ?? row.quantity, sentSerialList: parseJson(row.sentSerials, []) };
}

/** An item's returns (receipts + inspections) in the shape computeReturn() expects. */
async function loadReturnsForCalc(conn, itemGuid) {
  const [rs] = await conn.query("SELECT guid, expectedQty, closed FROM ecom_returns WHERE itemGuid = ? AND deletedAt IS NULL ORDER BY createdAt, guid", [itemGuid]);
  const out = [];
  for (const r of rs) {
    const [rc] = await conn.query(
      `SELECT rr.guid, rr.qtyReceived AS qty, i.guid AS inspGuid, i.qtyGood, i.qtyDamaged, i.qtyWrong
       FROM ecom_return_receipts rr LEFT JOIN ecom_return_inspections i ON i.receiptGuid = rr.guid WHERE rr.returnGuid = ?`,
      [r.guid]
    );
    out.push({
      guid: r.guid, expected: r.expectedQty, closed: !!r.closed,
      receipts: rc.map((x) => ({ qty: x.qty, inspection: x.inspGuid ? { good: x.qtyGood, damaged: x.qtyDamaged, wrong: x.qtyWrong } : null })),
    });
  }
  return out;
}

async function statusOf(conn, item) {
  return computeReturn(item.sentQty ?? item.quantity, await loadReturnsForCalc(conn, item.guid));
}

async function logStatusChange(conn, companyGuid, item, before, after, actor) {
  if (before !== after) {
    await audit(conn, { companyGuid, orderGuid: item.orderGuid, entity: "item", entityId: item.guid, action: "return_status", oldValue: before, newValue: after, by: actor });
  }
}

// ------------------------------------------------------------------ register / carrier / close

export async function registerReturn({ companyGuid, itemGuid, returnAwb, expectedQty, actor }) {
  await ensureEcomReturnTables();
  const awb = cleanAwb(returnAwb);
  if (!awb) throw bad("Return AWB is required.");
  if (!/^[A-Z0-9-]{6,40}$/.test(awb)) throw bad("Return AWB must be 6-40 letters or digits.");
  const expected = Number(expectedQty);
  if (!Number.isInteger(expected) || expected < 1 || expected > 10000) throw bad("Expected quantity must be a whole number between 1 and 10000.");

  return withTx(async (conn) => {
    const line = await lockLine(conn, companyGuid, itemGuid);
    if (line.outboundAwb && line.outboundAwb === awb) throw bad("The return AWB cannot be the same as the outbound AWB.");
    const [[dup]] = await conn.query("SELECT guid, deletedAt FROM ecom_returns WHERE companyGuid = ? AND returnAwb = ?", [companyGuid, awb]);
    if (dup?.deletedAt) throw bad(`Return AWB ${awb} was deleted. Restore it from the Deleted view of Returns.`, 409);
    if (dup) throw bad(`Return AWB ${awb} is already registered.`, 409);
    const [[{ already }]] = await conn.query("SELECT CAST(COALESCE(SUM(expectedQty),0) AS SIGNED) AS already FROM ecom_returns WHERE itemGuid = ? AND deletedAt IS NULL", [itemGuid]);
    if (already + expected > line.sentQuantity) {
      throw bad(`Expected return quantity ${expected} is more than what is left to return (${line.sentQuantity - already} of ${line.sentQuantity} sent).`);
    }
    const before = (await statusOf(conn, line)).status;
    const guid = randomUUID();
    await conn.query(
      "INSERT INTO ecom_returns (guid, companyGuid, orderGuid, itemGuid, returnAwb, expectedQty, carrierStatus, createdBy) VALUES (?,?,?,?,?,?,'in_transit',?)",
      [guid, companyGuid, line.orderGuid, itemGuid, awb, expected, actor]
    );
    await audit(conn, { companyGuid, orderGuid: line.orderGuid, entity: "return", entityId: guid, action: "return_registered", newValue: awb, details: { expectedQty: expected, itemGuid }, by: actor });
    const after = (await statusOf(conn, line)).status;
    await logStatusChange(conn, companyGuid, line, before, after, actor);
    return { guid, status: after };
  });
}

export async function setCarrierStatus({ companyGuid, returnGuid, carrierStatus, actor }) {
  await ensureEcomReturnTables();
  if (!(await isUsableCarrierStatus(companyGuid, carrierStatus))) throw bad("This tracking status is not available. Choose one from the list.");
  return withTx(async (conn) => {
    const [[r]] = await conn.query("SELECT * FROM ecom_returns WHERE guid = ? AND companyGuid = ? FOR UPDATE", [returnGuid, companyGuid]);
    if (!r) throw bad("Return not found.", 404);
    if (r.deletedAt) throw bad("This return is deleted. Restore it first.", 409);
    await conn.query("UPDATE ecom_returns SET carrierStatus = ? WHERE guid = ?", [carrierStatus, returnGuid]);
    await audit(conn, { companyGuid, orderGuid: r.orderGuid, entity: "return", entityId: returnGuid, action: "carrier_status", oldValue: r.carrierStatus, newValue: carrierStatus, by: actor });
    return { ok: true };
  });
}

/** Close (reconcile) a return: units never received become "missing". Or reopen it. */
export async function setClosed({ companyGuid, returnGuid, closed, actor }) {
  await ensureEcomReturnTables();
  return withTx(async (conn) => {
    const [[r]] = await conn.query("SELECT * FROM ecom_returns WHERE guid = ? AND companyGuid = ? FOR UPDATE", [returnGuid, companyGuid]);
    if (!r) throw bad("Return not found.", 404);
    if (r.deletedAt) throw bad("This return is deleted. Restore it first.", 409);
    if (!!r.closed === !!closed) return { ok: true, unchanged: true };
    const [[item]] = await conn.query("SELECT * FROM ecom_order_items WHERE guid = ?", [r.itemGuid]);
    const before = (await statusOf(conn, item)).status;
    await conn.query("UPDATE ecom_returns SET closed = ?, closedAt = ?, closedBy = ? WHERE guid = ?", [closed ? 1 : 0, closed ? new Date() : null, closed ? actor : null, returnGuid]);
    await audit(conn, { companyGuid, orderGuid: r.orderGuid, entity: "return", entityId: returnGuid, action: closed ? "return_closed" : "return_reopened", by: actor });
    const after = (await statusOf(conn, item)).status;
    await logStatusChange(conn, companyGuid, item, before, after, actor);
    return { ok: true, status: after };
  });
}

// ------------------------------------------------------------------ receipts

/**
 * Record physical receipt. Duplicate protection: the same idempotency key returns the original receipt
 * (double click / retry); the same return + time + quantity + receiver is refused; it cannot exceed what is expected.
 */
export async function receiveReturn({ companyGuid, returnGuid, qtyReceived, receivedAt, receivedBy, packagingCondition, productCondition, receivedVariantId, receivedProductNote, idempotencyKey, actor }) {
  await ensureEcomReturnTables();
  const qty = Number(qtyReceived);
  if (!Number.isInteger(qty) || qty < 1 || qty > 10000) throw bad("Quantity received must be a whole number between 1 and 10000.");
  const by = String(receivedBy || "").trim() || actor;
  const at = receivedAt ? String(receivedAt).replace("T", " ").slice(0, 19) : null;
  if (at && !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2})?$/.test(at)) throw bad("The receipt date / time is not valid.");
  const key = idempotencyKey ? String(idempotencyKey).slice(0, 64) : null;

  return withTx(async (conn) => {
    const [[r]] = await conn.query("SELECT * FROM ecom_returns WHERE guid = ? AND companyGuid = ? FOR UPDATE", [returnGuid, companyGuid]);
    if (!r) throw bad("Return not found.", 404);
    if (r.deletedAt) throw bad("This return is deleted. Restore it first.", 409);
    if (r.closed) throw bad("This return is closed. Reopen it before recording more receipts.", 409);
    if (key) {
      const [[same]] = await conn.query("SELECT guid FROM ecom_return_receipts WHERE returnGuid = ? AND idempotencyKey = ?", [returnGuid, key]);
      if (same) return { guid: same.guid, duplicate: true };
    }
    const when = at || (await conn.query("SELECT DATE_FORMAT(NOW(), '%Y-%m-%d %H:%i:%s') AS n"))[0][0].n;
    const fp = crypto.createHash("sha1").update(receiptFingerprint({ returnShipmentId: returnGuid, receivedAt: when, qty, receivedBy: by })).digest("hex");
    const [[dup]] = await conn.query("SELECT guid FROM ecom_return_receipts WHERE returnGuid = ? AND fingerprint = ?", [returnGuid, fp]);
    if (dup) throw bad("An identical receipt is already recorded and was not counted again.", 409);
    const [[{ got }]] = await conn.query("SELECT CAST(COALESCE(SUM(qtyReceived),0) AS SIGNED) AS got FROM ecom_return_receipts WHERE returnGuid = ?", [returnGuid]);
    if (got + qty > r.expectedQty) throw bad(`Received quantity ${qty} is more than the ${r.expectedQty - got} still expected on return ${r.returnAwb}.`);

    const [[item]] = await conn.query("SELECT * FROM ecom_order_items WHERE guid = ?", [r.itemGuid]);
    const before = (await statusOf(conn, item)).status;

    // Which product came back. Normally the one that was sent; if a different Item Master product (and / or a note) is
    // given, the receipt is marked as a different product and its units are counted as Wrong product when inspected.
    const sentVariant = (await lockLine(conn, companyGuid, r.itemGuid)).sentVariant;
    let receivedVariant = String(receivedVariantId || "").trim() || null;
    const productNote = String(receivedProductNote || "").trim().slice(0, 255) || null;
    if (receivedVariant === sentVariant) receivedVariant = null;
    if (receivedVariant) {
      const [[v]] = await conn.query("SELECT itemVariantId FROM inventoryitemvariant WHERE itemVariantId = ? AND companyGuid = ? AND isDeleted = 0", [receivedVariant, companyGuid]);
      if (!v) throw bad("The product that came back was not found in Item Master.", 404);
    }
    const guid = randomUUID();
    await conn.query(
      `INSERT INTO ecom_return_receipts (guid, companyGuid, returnGuid, idempotencyKey, fingerprint, receivedAt, qtyReceived, packagingCondition, productCondition, receivedBy, receivedVariantId, receivedProductNote)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      [guid, companyGuid, returnGuid, key, fp, when, qty, packagingCondition || null, productCondition || null, by, receivedVariant, productNote]
    );
    await conn.query("UPDATE ecom_returns SET carrierStatus = ? WHERE guid = ?", [DELIVERED_CODE, returnGuid]);
    await audit(conn, { companyGuid, orderGuid: r.orderGuid, entity: "receipt", entityId: guid, action: "return_received", newValue: String(qty),
      details: { returnAwb: r.returnAwb, receivedAt: when, receivedBy: by, packaging: packagingCondition || null, differentProduct: !!(receivedVariant || productNote), receivedVariantId: receivedVariant, productNote }, by: actor });
    const after = (await statusOf(conn, item)).status;
    await logStatusChange(conn, companyGuid, item, before, after, actor);
    return { guid, status: after, duplicate: false };
  });
}

// ------------------------------------------------------------------ inspection (stock actions)

/** Give back `qty` units of a variant to stock (combo parents give back their parts, as the Stock Out took them). */
async function restoreVariantStock(conn, variantId, qty, effects) {
  const [parts] = await conn.query("SELECT childVariantId, quantity FROM inventorycombomapping WHERE parentVariantId = ? AND isDeleted = 0", [variantId]);
  const targets = parts.length ? parts.map((p) => ({ variantId: p.childVariantId, qty: p.quantity * qty })) : [{ variantId, qty }];
  for (const t of targets) {
    await conn.execute("UPDATE inventoryvariantstock SET availablePCS = availablePCS + ? WHERE itemVariantId = ?", [t.qty, t.variantId]);
    await releaseNonSerializedBatch(conn, t.variantId, t.qty);
    effects.push({ type: "variantQty", variantId: t.variantId, qty: t.qty });
  }
}

/** Undo what an earlier inspection did, before a revised one is applied. Refuses if the stock has moved on. */
async function undoEffects(conn, companyGuid, effects, actor) {
  for (const e of effects) {
    if (e.type === "variantQty") {
      const [res] = await conn.execute("UPDATE inventoryvariantstock SET availablePCS = availablePCS - ? WHERE itemVariantId = ? AND availablePCS >= ?", [e.qty, e.variantId, e.qty]);
      if (!res.affectedRows) throw bad("The units this inspection put back in stock have already been used, so the inspection can no longer be changed.", 409);
      await consumeNonSerializedBatch(conn, e.variantId, e.qty);
    } else if (e.type === "serial") {
      const [[row]] = await conn.query("SELECT guid, serialNumber, serialStatus, returnCount FROM inventorystockinserial WHERE serialId = ? AND companyGuid = ? FOR UPDATE", [e.serialId, companyGuid]);
      if (!row) continue;
      if (row.serialStatus !== e.to) throw bad(`Serial ${row.serialNumber} is now "${row.serialStatus}", so this inspection can no longer be changed.`, 409);
      await conn.execute("UPDATE inventorystockinserial SET serialStatus = 'Dispatched', returnCount = GREATEST(COALESCE(returnCount,0) - 1, 0) WHERE serialId = ? AND companyGuid = ?", [e.serialId, companyGuid]);
      await recordSerialMovement(conn, { companyGuid, serialNumberGuid: row.guid, serialValue: row.serialNumber, actionType: "Dispatched", status: "Dispatched", createdBy: actor, notes: "Return inspection revised" });
    }
  }
}

/**
 * Save (or revise) the inspection of one receipt and apply it to stock.
 *   non-serialized line: { qtyGood, qtyDamaged, qtyWrong } (total must not exceed the received units)
 *   serialized line:     { serials: [{ serialNumber, result: "good" | "damaged" }] } covering every received unit;
 *                        a serial that was not sent counts as Wrong and nothing is changed for it.
 */
export async function inspectReceipt({ companyGuid, receiptGuid, qtyGood, qtyDamaged, qtyWrong, serials, remarks, actor }) {
  await ensureEcomReturnTables();
  await ensureNonSerializedBatchTable(); // DDL has to run before the transaction

  return withTx(async (conn) => {
    const [[rc]] = await conn.query(
      `SELECT rr.*, r.itemGuid, r.orderGuid, r.returnAwb FROM ecom_return_receipts rr JOIN ecom_returns r ON r.guid = rr.returnGuid
       WHERE rr.guid = ? AND rr.companyGuid = ? FOR UPDATE`,
      [receiptGuid, companyGuid]
    );
    if (!rc) throw bad("Receipt not found.", 404);
    const line = await lockLine(conn, companyGuid, rc.itemGuid);
    const [[variant]] = await conn.query(
      `SELECT v.itemVariantId, im.itemName, im.isTrackable FROM inventoryitemvariant v
       JOIN inventoryitemmaster im ON im.itemId = v.itemId AND im.companyGuid = v.companyGuid WHERE v.itemVariantId = ? AND v.companyGuid = ?`,
      [line.sentVariant, companyGuid]
    );
    if (!variant) throw bad("The product that was sent is no longer in Item Master.", 409);

    const before = (await statusOf(conn, line)).status;
    const [[old]] = await conn.query("SELECT * FROM ecom_return_inspections WHERE receiptGuid = ? FOR UPDATE", [receiptGuid]);
    if (old) await undoEffects(conn, companyGuid, parseJson(old.effects, []), actor);

    const effects = [];
    let good = 0; let damaged = 0; let wrong = 0;
    let serialRecords = null;

    if (rc.receivedVariantId || rc.receivedProductNote) {
      // A different product came back: every unit is Wrong product and nothing goes back into stock as the sent product.
      wrong = rc.qtyReceived;
      const list = Array.isArray(serials) ? serials : [];
      const given = list.map((e) => String(e?.serialNumber || "").trim()).filter(Boolean);
      serialRecords = variant.isTrackable && given.length ? given.map((sn) => ({ serialNumber: sn, result: "wrong", note: "different product received" })) : null;
    } else if (variant.isTrackable) {
      const list = Array.isArray(serials) ? serials : [];
      if (list.length !== rc.qtyReceived) throw bad(`Enter all ${rc.qtyReceived} received serial number(s) (${list.length} entered).`);
      const seen = new Set();
      // A serial cannot be inspected twice on the same order line (e.g. in another receipt).
      const [others] = await conn.query(
        `SELECT i.serials FROM ecom_return_inspections i JOIN ecom_return_receipts rr ON rr.guid = i.receiptGuid JOIN ecom_returns r ON r.guid = rr.returnGuid
         WHERE r.itemGuid = ? AND i.receiptGuid <> ?`, [rc.itemGuid, receiptGuid]);
      const already = new Set(others.flatMap((o) => parseJson(o.serials, []).map((s) => String(s.serialNumber).toUpperCase())));
      const sent = new Map(line.sentSerialList.map((s) => [String(s.serialNumber).toUpperCase(), s]));
      serialRecords = [];
      for (const entry of list) {
        const sn = String(entry.serialNumber || "").trim();
        const key = sn.toUpperCase();
        const result = entry.result === "damaged" ? "damaged" : "good";
        if (!sn) throw bad("A serial number is empty.");
        if (seen.has(key)) throw bad(`Serial ${sn} is entered twice.`);
        if (already.has(key)) throw bad(`Serial ${sn} was already inspected on another receipt of this order line.`, 409);
        seen.add(key);
        const match = sent.get(key);
        if (!match) { wrong++; serialRecords.push({ serialNumber: sn, result: "wrong", note: "not one of the serials sent" }); continue; }
        const [[row]] = await conn.query("SELECT guid, serialNumber, serialStatus, returnCount FROM inventorystockinserial WHERE serialId = ? AND companyGuid = ? FOR UPDATE", [match.stockInSerialId, companyGuid]);
        if (!row || row.serialStatus !== "Dispatched") throw bad(`Serial ${sn} is "${row?.serialStatus || "missing"}" in stock, not Dispatched, so it cannot be returned.`, 409);
        const to = result === "damaged" ? "Damaged" : "Available";
        await conn.execute("UPDATE inventorystockinserial SET serialStatus = ?, returnCount = COALESCE(returnCount,0) + 1 WHERE serialId = ? AND companyGuid = ?", [to, match.stockInSerialId, companyGuid]);
        await recordSerialMovement(conn, { companyGuid, serialNumberGuid: row.guid, serialValue: row.serialNumber, actionType: "Returned", status: "Returned", firmName: line.platform, customerName: line.orderId, createdBy: actor, notes: `E-commerce return ${rc.returnAwb}` });
        await recordSerialMovement(conn, { companyGuid, serialNumberGuid: row.guid, serialValue: row.serialNumber, actionType: to === "Damaged" ? "Damaged" : "InStock", status: to, firmName: line.platform, customerName: line.orderId, createdBy: actor, notes: to === "Damaged" ? "Moved to damaged stock after return" : "Restocked after return" });
        effects.push({ type: "serial", serialId: match.stockInSerialId, to });
        serialRecords.push({ serialNumber: sn, result });
        if (to === "Damaged") damaged++; else good++;
      }
      if (good > 0) {
        await conn.execute("UPDATE inventoryvariantstock SET availablePCS = availablePCS + ? WHERE itemVariantId = ?", [good, line.sentVariant]);
        effects.push({ type: "variantQty", variantId: line.sentVariant, qty: good });
      }
    } else {
      good = Number(qtyGood ?? 0); damaged = Number(qtyDamaged ?? 0); wrong = Number(qtyWrong ?? 0);
      for (const n of [good, damaged, wrong]) if (!Number.isInteger(n) || n < 0) throw bad("Quantities must be whole numbers, zero or more.");
      const total = good + damaged + wrong;
      if (total === 0) throw bad("Enter at least one inspected unit.");
      if (total > rc.qtyReceived) throw bad(`Inspected units (${total}) are more than the ${rc.qtyReceived} received.`);
      if (good > 0) await restoreVariantStock(conn, line.sentVariant, good, effects);
    }

    const note = String(remarks || "").trim().slice(0, 2000) || null;
    if (old) {
      await conn.query("UPDATE ecom_return_inspections SET qtyGood=?, qtyDamaged=?, qtyWrong=?, remarks=?, serials=?, effects=?, inspectedBy=?, inspectedAt=NOW() WHERE receiptGuid=?",
        [good, damaged, wrong, note, serialRecords ? JSON.stringify(serialRecords) : null, JSON.stringify(effects), actor, receiptGuid]);
    } else {
      await conn.query("INSERT INTO ecom_return_inspections (guid, companyGuid, receiptGuid, qtyGood, qtyDamaged, qtyWrong, remarks, serials, effects, inspectedBy) VALUES (?,?,?,?,?,?,?,?,?,?)",
        [randomUUID(), companyGuid, receiptGuid, good, damaged, wrong, note, serialRecords ? JSON.stringify(serialRecords) : null, JSON.stringify(effects), actor]);
    }
    const complete = good + damaged + wrong === rc.qtyReceived;
    await audit(conn, { companyGuid, orderGuid: rc.orderGuid, entity: "inspection", entityId: receiptGuid, action: old ? "inspection_revised" : "inspection_saved",
      oldValue: old ? JSON.stringify({ good: old.qtyGood, damaged: old.qtyDamaged, wrong: old.qtyWrong }) : null, newValue: JSON.stringify({ good, damaged, wrong }),
      details: { returnAwb: rc.returnAwb, complete, remarks: note }, by: actor });
    const after = (await statusOf(conn, line)).status;
    await logStatusChange(conn, companyGuid, line, before, after, actor);
    return { ok: true, complete, status: after, good, damaged, wrong };
  });
}

// ------------------------------------------------------------------ attachments

const ATTACH_MIME = { "image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp", "application/pdf": ".pdf" };
export const MAX_ATTACH_BYTES = 10 * 1024 * 1024;
export const attachmentsDir = () => path.join(path.dirname(ecomUploadsDir()), "ecom-returns");

export async function saveAttachment({ companyGuid, returnGuid, receiptGuid = null, file, actor }) {
  await ensureEcomReturnTables();
  if (!ATTACH_MIME[file.mime]) throw bad("Only PNG, JPG, WEBP or PDF files can be attached.");
  if (file.buffer.length > MAX_ATTACH_BYTES) throw bad("A file is larger than 10 MB.");
  const [[r]] = await mysqlPool.query("SELECT guid, orderGuid FROM ecom_returns WHERE guid = ? AND companyGuid = ?", [returnGuid, companyGuid]);
  if (!r) throw bad("Return not found.", 404);
  const stored = `${randomUUID()}${ATTACH_MIME[file.mime]}`;
  fs.mkdirSync(attachmentsDir(), { recursive: true });
  fs.writeFileSync(path.join(attachmentsDir(), stored), file.buffer, { flag: "wx" });
  const guid = randomUUID();
  await mysqlPool.query(
    "INSERT INTO ecom_return_attachments (guid, companyGuid, returnGuid, receiptGuid, originalName, storedName, mime, sizeBytes, uploadedBy) VALUES (?,?,?,?,?,?,?,?,?)",
    [guid, companyGuid, returnGuid, receiptGuid, String(file.name).slice(0, 500), stored, file.mime, file.buffer.length, actor]
  );
  await audit(null, { companyGuid, orderGuid: r.orderGuid, entity: "return", entityId: returnGuid, action: "return_attachment", newValue: file.name, by: actor });
  return { guid };
}

export async function getAttachment(companyGuid, attachmentGuid) {
  await ensureEcomReturnTables();
  const [[a]] = await mysqlPool.query("SELECT * FROM ecom_return_attachments WHERE guid = ? AND companyGuid = ?", [attachmentGuid, companyGuid]);
  if (!a) return null;
  const full = path.join(attachmentsDir(), a.storedName);
  return fs.existsSync(full) ? { ...a, buffer: fs.readFileSync(full) } : null;
}

// ------------------------------------------------------------------ reading

const RETURN_SELECT = `
  SELECT r.guid, r.returnAwb, r.expectedQty, r.carrierStatus, r.closed, r.closedAt, r.closedBy, r.createdBy, r.createdAt,
         r.itemGuid, r.orderGuid, o.orderId, o.awb AS outboundAwb, o.platform,
         i.description, i.quantity, i.sentQty, i.sentVariantId, s.sku, i.sentSerials,
         IF(COALESCE(svm.itemName, im.itemName) = 'SYSTEM_COMBOS', COALESCE(sv.variantName, v.variantName), COALESCE(svm.itemName, im.itemName)) AS itemName, COALESCE(sv.variantName, v.variantName) AS variantName, COALESCE(svm.isTrackable, im.isTrackable) AS isSerialized
  FROM ecom_returns r
  JOIN ecom_orders o ON o.guid = r.orderGuid
  JOIN ecom_order_items i ON i.guid = r.itemGuid
  LEFT JOIN ecom_sku_master s ON s.guid = i.skuGuid
  LEFT JOIN inventoryitemvariant v ON v.itemVariantId = s.itemVariantId AND v.companyGuid = r.companyGuid
  LEFT JOIN inventoryitemmaster im ON im.itemId = v.itemId AND im.companyGuid = r.companyGuid
  LEFT JOIN inventoryitemvariant sv ON sv.itemVariantId = i.sentVariantId AND sv.companyGuid = r.companyGuid
  LEFT JOIN inventoryitemmaster svm ON svm.itemId = sv.itemId AND svm.companyGuid = r.companyGuid`;

/** Register of returns with the 8 dashboard counts. status filters by the item's computed return status. */
export async function listReturns(companyGuid, { q = "", status = "", page = 1, pageSize = 25, deleted = false } = {}) {
  await ensureEcomReturnTables();
  const [rows] = await mysqlPool.query(`${RETURN_SELECT} WHERE r.companyGuid = ? AND r.deletedAt IS ${deleted ? "NOT " : ""}NULL ORDER BY r.createdAt DESC, r.guid`, [companyGuid]);
  const [[{ deletedCount }]] = await mysqlPool.query("SELECT COUNT(*) AS deletedCount FROM ecom_returns WHERE companyGuid = ? AND deletedAt IS NOT NULL", [companyGuid]);
  const itemGuids = [...new Set(rows.map((r) => r.itemGuid))];
  const calcByItem = new Map();
  for (const g of itemGuids) {
    const item = rows.find((r) => r.itemGuid === g);
    calcByItem.set(g, computeReturn(item.sentQty ?? item.quantity, await loadReturnsForCalc(mysqlPool, g)));
  }
  const enriched = rows.map((r) => ({ ...r, closed: !!r.closed, sentSerials: parseJson(r.sentSerials, []), ...Object.fromEntries(Object.entries(calcByItem.get(r.itemGuid)).map(([k, v]) => [k === "status" ? "returnStatus" : k, v])) }));

  const [[{ dispatched }]] = await mysqlPool.query("SELECT COUNT(*) AS dispatched FROM ecom_orders WHERE companyGuid = ? AND stockOutId IS NOT NULL AND deletedAt IS NULL", [companyGuid]);
  const itemRows = itemGuids.map((g) => calcByItem.get(g));
  const count = (st) => itemRows.filter((c) => c.status === st).length;
  const cards = {
    dispatched: Number(dispatched), inTransit: count(STATUS.IN_TRANSIT), received: itemRows.filter((c) => c.received > 0).length,
    fullGood: count(STATUS.FULL_GOOD), fullDamaged: count(STATUS.FULL_DAMAGED), partialDamaged: count(STATUS.PARTIAL_DAMAGED),
    missing: count(STATUS.MISSING), pendingInspection: count(STATUS.UNDER_INSPECTION), wrong: count(STATUS.WRONG),
  };

  const needle = String(q).trim().toLowerCase();
  const filtered = enriched.filter((r) => (!status || r.returnStatus === status)
    && (!needle || [r.returnAwb, r.orderId, r.outboundAwb, r.sku, r.description].some((x) => String(x || "").toLowerCase().includes(needle))));
  const total = filtered.length;
  return { data: filtered.slice((page - 1) * pageSize, page * pageSize), total, page, pageSize, pages: Math.max(1, Math.ceil(total / pageSize)), cards, deletedCount: Number(deletedCount) };
}

/** One return with its receipts, inspections, attachments and history. */
export async function getReturn(companyGuid, returnGuid) {
  await ensureEcomReturnTables();
  const [[r]] = await mysqlPool.query(`${RETURN_SELECT} WHERE r.guid = ? AND r.companyGuid = ?`, [returnGuid, companyGuid]);
  if (!r) return null;
  const calc = computeReturn(r.sentQty ?? r.quantity, await loadReturnsForCalc(mysqlPool, r.itemGuid));
  const [receipts] = await mysqlPool.query(
    `SELECT rr.guid, rr.receivedAt, rr.qtyReceived, rr.packagingCondition, rr.productCondition, rr.receivedBy, rr.receivedVariantId, rr.receivedProductNote,
            rv.variantName AS receivedVariantName, IF(rm.itemName = 'SYSTEM_COMBOS', rv.variantName, rm.itemName) AS receivedItemName,
            i.qtyGood, i.qtyDamaged, i.qtyWrong, i.remarks, i.serials, i.inspectedBy, i.inspectedAt, (i.guid IS NOT NULL) AS inspected
     FROM ecom_return_receipts rr LEFT JOIN ecom_return_inspections i ON i.receiptGuid = rr.guid
     LEFT JOIN inventoryitemvariant rv ON rv.itemVariantId = rr.receivedVariantId
     LEFT JOIN inventoryitemmaster rm ON rm.itemId = rv.itemId AND rm.companyGuid = rr.companyGuid
     WHERE rr.returnGuid = ? ORDER BY rr.receivedAt, rr.guid`,
    [returnGuid]
  );
  const [attachments] = await mysqlPool.query("SELECT guid, receiptGuid, originalName, mime, sizeBytes, uploadedBy, uploadedAt FROM ecom_return_attachments WHERE returnGuid = ? ORDER BY uploadedAt", [returnGuid]);
  const [history] = await mysqlPool.query(
    `SELECT action, oldValue, newValue, actedBy, actedAt FROM ecom_audit WHERE companyGuid = ? AND orderGuid = ? AND (entityId = ? OR entityId IN (SELECT guid FROM ecom_return_receipts WHERE returnGuid = ?)
       OR (entityType = 'item' AND entityId = ? AND action = 'return_status'))
     ORDER BY actedAt DESC, id DESC LIMIT 100`,
    [companyGuid, r.orderGuid, returnGuid, returnGuid, r.itemGuid]
  );
  return {
    return: { ...r, closed: !!r.closed, sentSerials: parseJson(r.sentSerials, []) },
    calc: { ...calc, returnStatus: calc.status },
    receipts: receipts.map((x) => ({ ...x, inspected: !!x.inspected, serials: parseJson(x.serials, []), differentProduct: !!(x.receivedVariantId || x.receivedProductNote) })),
    attachments, history,
  };
}

/** Find a return by its return AWB (for the Scan screen). */
export async function findReturnByAwb(companyGuid, code) {
  await ensureEcomReturnTables();
  const [[r]] = await mysqlPool.query("SELECT guid, orderGuid, returnAwb FROM ecom_returns WHERE companyGuid = ? AND returnAwb = ? AND deletedAt IS NULL", [companyGuid, cleanAwb(code)]);
  return r || null;
}
