import { markLocalStorage } from "@/lib/storageNotice";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { randomUUID } from "node:crypto";
import { mysqlPool } from "@/lib/db";
import { logApiRequest } from "@/lib/apiRequestLog";
import { ensureEcomOrderTables } from "@/lib/ecomMigration";
import { readPages } from "./ocr";
import { parsePage, normalizeKey } from "./parse";
import { cutOrderDocs } from "./docs";

// Ported from the Amazon Label Scanner (shipmentService.js, retention.js and the
// upload queue in routes/api.js), re-keyed on guids + companyGuid.

// How long an uploaded PDF can be opened after upload (never moved by viewing it).
export const FILE_HOURS = Number(process.env.ECOM_FILE_HOURS || 48);
const STALE_CLAIM_MINUTES = 15;

export const ALLOWED_MIME = { "application/pdf": ".pdf", "image/png": ".png", "image/jpeg": ".jpg" };
export const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;

// Same folder convention as lib/upload.js (UPLOAD_DIR env or ./uploads), in its own sub-folder.
export const ecomUploadsDir = () =>
  path.join(process.env.UPLOAD_DIR ? path.resolve(process.env.UPLOAD_DIR) : path.resolve(process.cwd(), "uploads"), "ecom");

/** Run fn(conn) in a transaction. */
export async function withTx(fn) {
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

/** Write an audit row. Pass a transaction connection so it commits atomically with the change. */
export async function audit(conn, { companyGuid, orderGuid = null, entity, entityId = null, action, oldValue = null, newValue = null, details = null, by }) {
  await (conn || mysqlPool).query(
    `INSERT INTO ecom_audit (companyGuid, orderGuid, entityType, entityId, action, oldValue, newValue, details, actedBy)
     VALUES (?,?,?,?,?,?,?,?,?)`,
    [companyGuid, orderGuid, entity, entityId, action, oldValue, newValue, details ? JSON.stringify(details) : null, by || "system"]
  );
}

// ------------------------------------------------------------------ orders

async function mappedSku(conn, companyGuid, matchKey) {
  const [rows] = await conn.query("SELECT skuGuid FROM ecom_sku_mappings WHERE companyGuid = ? AND matchKey = ?", [companyGuid, matchKey]);
  return rows[0]?.skuGuid ?? null;
}

async function addItem(conn, companyGuid, orderGuid, platform, d, actor) {
  const key = normalizeKey(d.description);
  let skuGuid = await mappedSku(conn, companyGuid, key);
  let fromInvoice = false;
  if (!skuGuid && d.sku) {
    // The invoice prints the seller SKU: reuse it, or add it to the SKU master (not linked to an item yet), and save the mapping once.
    const [[known]] = await conn.query("SELECT guid, deletedAt FROM ecom_sku_master WHERE companyGuid = ? AND platform = ? AND sku = ?", [companyGuid, platform, d.sku]);
    skuGuid = known?.guid;
    // A deleted SKU that comes back on a new order is brought back (its code is unique, so it cannot be added twice).
    if (known?.deletedAt) await conn.query("UPDATE ecom_sku_master SET deletedAt = NULL, deletedBy = NULL WHERE guid = ?", [known.guid]);
    if (!skuGuid) {
      skuGuid = randomUUID();
      await conn.query(
        "INSERT INTO ecom_sku_master (guid, companyGuid, platform, sku, productName, asin, createdBy) VALUES (?,?,?,?,?,?,?)",
        [skuGuid, companyGuid, platform, d.sku, d.description.slice(0, 500), d.asin || null, actor]
      );
    }
    await conn.query(
      "INSERT IGNORE INTO ecom_sku_mappings (guid, companyGuid, matchKey, sampleDescription, skuGuid, createdBy) VALUES (?,?,?,?,?,?)",
      [randomUUID(), companyGuid, key, d.description, skuGuid, actor]
    );
    fromInvoice = true;
  }
  const itemGuid = randomUUID();
  await conn.query(
    `INSERT INTO ecom_order_items (guid, companyGuid, orderGuid, description, matchKey, skuGuid, asin, quantity, unitPrice, netAmount, taxAmount, totalAmount)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
    [itemGuid, companyGuid, orderGuid, d.description, key, skuGuid, d.asin || null, d.quantity || 1,
      d.unit_price ?? null, d.net_amount ?? null, d.tax_amount ?? null, d.total_amount ?? null]
  );
  if (skuGuid) {
    await audit(conn, { companyGuid, orderGuid, entity: "item", entityId: itemGuid, action: "sku_mapped", newValue: skuGuid,
      details: { auto: true, reused: !fromInvoice, fromInvoice }, by: actor });
  }
  return itemGuid;
}

const itemsOf = (p) => (p.items?.length ? p.items
  : p.description ? [{ description: p.description, quantity: p.quantity, asin: p.asin, sku: p.sku }] : []);

/**
 * Create (or merge into) an order from parsed label/invoice data.
 * Returns { orderGuid, created, duplicate }.
 *  - same AWB already present   -> duplicate, nothing inserted (missing fields are merged in)
 *  - same Order ID, AWB unknown -> merged (a label and its invoice may arrive as separate pages / files)
 */
// createdThisRun: orders this same file has just created. The label (OCR, often garbled) is read before the invoice
// (clean text), so for those orders the invoice's customer name replaces the label's; a name typed in by a user,
// or one from an earlier run, is never overwritten.
export async function ingestParsed(companyGuid, parsed, { actor, source = "ocr", uploadGuid = null, platform = "Amazon", conn: outer = null, createdThisRun = null }) {
  const run = async (conn) => {
    let order = null;
    if (parsed.awb) [[order]] = await conn.query("SELECT * FROM ecom_orders WHERE companyGuid = ? AND awb = ?", [companyGuid, parsed.awb]);
    if (!order && parsed.orderId) {
      [[order]] = await conn.query(
        "SELECT * FROM ecom_orders WHERE companyGuid = ? AND deletedAt IS NULL AND orderId = ? AND (awb IS NULL OR ? IS NULL) ORDER BY createdAt LIMIT 1",
        [companyGuid, parsed.orderId, parsed.awb]
      );
    }
    // The same AWB as a deleted order is not read again: it would clash with the deleted one. Restore it instead.
    if (order?.deletedAt) return { orderGuid: order.guid, created: false, duplicate: true, deleted: true };
    if (order) {
      const duplicate = !!(parsed.awb && order.awb === parsed.awb);
      const sets = []; const vals = [];
      if (!order.orderId && parsed.orderId) { sets.push("orderId=?"); vals.push(parsed.orderId); }
      if (!order.awb && parsed.awb) { sets.push("awb=?"); vals.push(parsed.awb); }
      if (!order.dispatchDate && parsed.date) { sets.push("dispatchDate=?"); vals.push(parsed.date); }
      if (parsed.customer && (!order.customerName || (createdThisRun?.has(order.guid) && parsed.items.length))) { sets.push("customerName=?"); vals.push(parsed.customer); }
      if (order.invoiceTotal == null && parsed.invoice_total != null) { sets.push("invoiceTotal=?"); vals.push(parsed.invoice_total); }
      if (order.shippingCharges == null && parsed.shipping_charges != null) { sets.push("shippingCharges=?"); vals.push(parsed.shipping_charges); }
      if (sets.length) await conn.query(`UPDATE ecom_orders SET ${sets.join(",")} WHERE guid = ?`, [...vals, order.guid]);
      const [items] = await conn.query("SELECT guid, asin FROM ecom_order_items WHERE orderGuid = ?", [order.guid]);
      if (items.length === 0) {
        for (const it of itemsOf(parsed)) await addItem(conn, companyGuid, order.guid, platform, it, actor);
      } else if (parsed.asin && items[0] && !items[0].asin) {
        await conn.query("UPDATE ecom_order_items SET asin = ? WHERE guid = ?", [parsed.asin, items[0].guid]);
      }
      // Fill amounts on items read from a label-only first scan.
      for (const it of itemsOf(parsed)) {
        if (it.total_amount == null) continue;
        await conn.query(
          `UPDATE ecom_order_items SET unitPrice=?, netAmount=?, taxAmount=?, totalAmount=?
           WHERE orderGuid=? AND matchKey=? AND totalAmount IS NULL`,
          [it.unit_price ?? null, it.net_amount ?? null, it.tax_amount ?? null, it.total_amount, order.guid, normalizeKey(it.description)]
        );
      }
      const [[nowItems]] = await conn.query("SELECT COUNT(*) AS n FROM ecom_order_items WHERE orderGuid = ?", [order.guid]);
      // An order is only "read" when it has an Order ID, an AWB and a product; otherwise it stays in review.
      if ((order.orderId || parsed.orderId) && (order.awb || parsed.awb) && nowItems.n > 0) await conn.query("UPDATE ecom_orders SET needsReview = 0 WHERE guid = ?", [order.guid]);
      await audit(conn, { companyGuid, orderGuid: order.guid, entity: "order", entityId: order.guid,
        action: duplicate ? "duplicate_scan" : "order_merged", details: { uploadGuid, awb: parsed.awb, orderId: parsed.orderId }, by: actor });
      return { orderGuid: order.guid, created: false, duplicate };
    }

    const orderGuid = randomUUID();
    await conn.query(
      `INSERT INTO ecom_orders (guid, companyGuid, platform, orderId, awb, dispatchDate, needsReview, source, createdBy, invoiceTotal, shippingCharges, customerName)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      [orderGuid, companyGuid, platform, parsed.orderId, parsed.awb, parsed.date || new Date().toISOString().slice(0, 10),
        parsed.orderId && parsed.awb && itemsOf(parsed).length ? 0 : 1, source, actor, parsed.invoice_total ?? null, parsed.shipping_charges ?? null, parsed.customer || null]
    );
    await audit(conn, { companyGuid, orderGuid, entity: "order", entityId: orderGuid, action: "order_identified",
      newValue: parsed.orderId, details: { source, uploadGuid }, by: actor });
    for (const it of itemsOf(parsed)) await addItem(conn, companyGuid, orderGuid, platform, it, actor);
    await audit(conn, { companyGuid, orderGuid, entity: "order", entityId: orderGuid, action: "order_recorded",
      newValue: parsed.awb, details: { awb: parsed.awb, dispatchDate: parsed.date }, by: actor });
    return { orderGuid, created: true, duplicate: false };
  };
  return outer ? run(outer) : withTx(run);
}

// ------------------------------------------------------------------ uploads

/** Validate and store the file and start its 48h window. Returns at once; reading runs later. */
export async function saveUpload(companyGuid, { buffer, name, mime }, actor) {
  await ensureEcomOrderTables();
  const ext = ALLOWED_MIME[mime];
  const stored = `${randomUUID()}${ext}`;
  fs.mkdirSync(ecomUploadsDir(), { recursive: true });
  fs.writeFileSync(path.join(ecomUploadsDir(), stored), buffer, { flag: "wx" });
  markLocalStorage("label files are kept in the uploads/ecom folder");
  const sha = crypto.createHash("sha256").update(buffer).digest("hex");
  const guid = randomUUID();
  // expiresAt is computed by the database clock, same statement as the insert.
  await mysqlPool.query(
    `INSERT INTO ecom_uploads (guid, companyGuid, originalName, storedName, mime, sizeBytes, sha256, uploadedBy, uploadedAt, expiresAt)
     VALUES (?,?,?,?,?,?,?,?,NOW(),DATE_ADD(NOW(), INTERVAL ? HOUR))`,
    [guid, companyGuid, name.slice(0, 500), stored, mime, buffer.length, sha, actor, FILE_HOURS]
  );
  await audit(null, { companyGuid, entity: "file", entityId: guid, action: "file_uploaded", newValue: name, details: { size: buffer.length }, by: actor });
  return guid;
}

// Reading a large PDF takes a while, so it runs in the background, one file at a time.
// Kept on globalThis so a dev hot-reload does not start a second chain.
const g = globalThis;
g.__ecomQueue = g.__ecomQueue || Promise.resolve();
export const enqueue = (job) => {
  g.__ecomQueue = g.__ecomQueue.then(job).catch((e) => console.error("[ecom] processing failed", e));
  return g.__ecomQueue;
};

/** Read one uploaded file page by page and create / merge the orders found on it. */
export async function processUpload(uploadGuid) {
  // Claim in the database so two app workers can never read the same file twice.
  const [claim] = await mysqlPool.query(
    "UPDATE ecom_uploads SET status='processing', claimedAt=NOW() WHERE guid = ? AND status = 'pending'", [uploadGuid]);
  if (!claim.affectedRows) return;
  const [[file]] = await mysqlPool.query("SELECT * FROM ecom_uploads WHERE guid = ?", [uploadGuid]);
  const { companyGuid, uploadedBy: actor } = file;
  const full = path.join(ecomUploadsDir(), file.storedName);
  if (!fs.existsSync(full)) {
    await mysqlPool.query("UPDATE ecom_uploads SET status='failed', message='File missing on disk' WHERE guid = ?", [uploadGuid]);
    return;
  }

  let status = "processed"; let message = null;
  let firstAwb = null; let firstOrder = null;
  const seen = new Map(); // order guid -> { created, duplicate }
  let incomplete = 0;
  let held = null; // newest page, held back one step so a label can be paired with the invoice after it
  const MIN_PAGE_TEXT = 40; // a page with less text than this and no barcode is a blank / separator page
  let anyText = false;
  const createdThisRun = new Set();

  // Each page is saved as soon as it is read, so orders appear in the list one by one.
  const saveHeld = async () => {
    if (!held) return;
    const { parsed, pageNo, textLen } = held;
    held = null;
    // Nothing read from a blank page is skipped. Nothing read from a page that HAS content (an unreadable label) is
    // kept as an order that needs review, with its own page document, so it can be filled in by hand.
    if (!parsed.orderId && !parsed.awb && !parsed.items.length && textLen < MIN_PAGE_TEXT) return;
    const out = await ingestParsed(companyGuid, parsed, { actor, uploadGuid, platform: file.platform, createdThisRun });
    if (out.created) createdThisRun.add(out.orderGuid);
    await mysqlPool.query("INSERT IGNORE INTO ecom_file_orders (uploadGuid, orderGuid, pageNo) VALUES (?,?,?)", [uploadGuid, out.orderGuid, pageNo]);
    firstAwb = firstAwb || parsed.awb; firstOrder = firstOrder || parsed.orderId;
    const prev = seen.get(out.orderGuid);
    seen.set(out.orderGuid, { created: out.created || prev?.created, duplicate: out.duplicate || prev?.duplicate });
    if (!parsed.orderId) incomplete++;
  };

  try {
    const buffer = fs.readFileSync(full);
    for await (const pg of readPages(buffer, file.mime)) {
      if (pg.text.trim()) anyText = true;
      await mysqlPool.query("UPDATE ecom_uploads SET pagesTotal=?, pagesDone=? WHERE guid = ?", [pg.total, pg.pageNo, uploadGuid]);
      const parsed = parsePage(pg.text);
      // A label whose Order ID the OCR could not read is paired with the invoice page right after it.
      if (held && !held.parsed.orderId && !held.parsed.items.length && parsed.orderId && parsed.items.length && !parsed.awb) {
        held.parsed.orderId = parsed.orderId;
      }
      await saveHeld();
      held = { parsed, pageNo: pg.pageNo, textLen: pg.text.trim().length };
    }
    await saveHeld();

    // Each order's own pages, cut out and kept for good (the uploaded file goes after 48 hours).
    try {
      await cutOrderDocs({ companyGuid, uploadGuid, buffer, mime: file.mime, originalName: file.originalName, actor });
    } catch (err) {
      console.error("[ecom] cutting order documents failed:", err.message);
    }

    if (!anyText) {
      status = "needs_review";
      message = "No readable text found. Upload it as a clearer PNG/JPG or enter the details manually.";
    } else {
      const found = seen.size;
      const created = [...seen.values()].filter((v) => v.created).length;
      const dup = [...seen.values()].filter((v) => v.duplicate && !v.created).length;
      const merged = found - created - dup;
      if (!found) { status = "needs_review"; message = "No Order ID, AWB or product found on any page."; }
      else {
        const parts = [`${found} order${found === 1 ? "" : "s"} found`];
        if (created) parts.push(`${created} new`);
        if (merged) parts.push(`${merged} already in list (updated)`);
        if (dup) parts.push(`${dup} already scanned`);
        if (incomplete) parts.push(`${incomplete} page(s) without Order ID — check them`);
        message = parts.join(", ");
        if (incomplete) status = "needs_review";
        else if (dup === found) status = "duplicate";
      }
    }
  } catch (e) {
    // The person who uploaded the file only needs to know it could not be read, not a server file path or a library
    // message. The real reason (with the stack) goes to Settings > API Logs, where the admin looks for it.
    console.error("[ecom] processing failed:", uploadGuid, e.message);
    await logApiRequest({
      user: { username: actor || null, companyId: companyGuid },
      method: "JOB", path: "/ecom/process-upload/" + uploadGuid, statusCode: 500, isError: true,
      errorMessage: `Processing failed: ${e.message}`, errorStack: e.stack, durationMs: null,
    });
    status = "failed"; message = "This file could not be read on the server. Please try again later or enter the details manually. The technical reason is in the API Logs.";
  }
  await mysqlPool.query(
    "UPDATE ecom_uploads SET status=?, message=?, awb=?, orderId=? WHERE guid = ?",
    [status, message, firstAwb || null, firstOrder || null, uploadGuid]
  );
}

/** Re-run files that were still being processed when the server stopped. */
export async function resumePending() {
  await ensureEcomOrderTables();
  // A claim older than this means the worker that held it died; let it be picked up again.
  await mysqlPool.query(
    "UPDATE ecom_uploads SET status='pending' WHERE status='processing' AND claimedAt < DATE_SUB(NOW(), INTERVAL ? MINUTE)", [STALE_CLAIM_MINUTES]);
  const [rows] = await mysqlPool.query("SELECT guid FROM ecom_uploads WHERE status='pending' AND fileStatus='active' ORDER BY uploadedAt");
  for (const r of rows) enqueue(() => processUpload(r.guid));
  return rows.length;
}

/**
 * Scheduled cleanup: mark files whose window has elapsed as expired, then delete them from disk.
 * Order, SKU and audit data is never touched.
 */
export async function runCleanup() {
  await ensureEcomOrderTables();
  const [expired] = await mysqlPool.query("UPDATE ecom_uploads SET fileStatus='expired' WHERE fileStatus='active' AND expiresAt <= NOW()");
  const [rows] = await mysqlPool.query("SELECT guid, storedName FROM ecom_uploads WHERE fileStatus='expired'");
  let purged = 0;
  for (const f of rows) {
    try { fs.rmSync(path.join(ecomUploadsDir(), f.storedName), { force: true }); } catch { continue; }
    await mysqlPool.query("UPDATE ecom_uploads SET fileStatus='purged' WHERE guid = ?", [f.guid]);
    purged++;
  }
  return { expired: expired.affectedRows, purged };
}
