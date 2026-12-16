import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { mysqlPool } from "@/lib/db";
import { ensureEcomOrderTables } from "@/lib/ecomMigration";
import { ecomUploadsDir } from "./service";

// One small PDF per order: just that order's label and invoice pages, cut out of the uploaded file.
// The uploaded file itself is deleted after 48 hours, but these are KEPT, so a label can be opened or printed
// at any time and an order that could not be read can be fixed while looking at its own pages.

export const docsDir = () => path.join(path.dirname(ecomUploadsDir()), "ecom-docs");

/** The listed pages (1-based) of a PDF as a new PDF. */
export async function cutPages(buffer, pageNos) {
  const { PDFDocument } = await import("pdf-lib");
  const src = await PDFDocument.load(buffer, { ignoreEncryption: true });
  const total = src.getPageCount();
  const idx = [...new Set(pageNos)].filter((n) => n >= 1 && n <= total).sort((a, b) => a - b).map((n) => n - 1);
  if (!idx.length) return null;
  const out = await PDFDocument.create();
  const pages = await out.copyPages(src, idx);
  pages.forEach((p) => out.addPage(p));
  return { buffer: Buffer.from(await out.save()), pages: idx.map((i) => i + 1) };
}

async function writeDoc({ companyGuid, orderGuid, uploadGuid, name, mime, buffer, pages, actor }) {
  fs.mkdirSync(docsDir(), { recursive: true });
  const stored = `${randomUUID()}${mime === "application/pdf" ? ".pdf" : mime === "image/png" ? ".png" : ".jpg"}`;
  fs.writeFileSync(path.join(docsDir(), stored), buffer, { flag: "wx" });
  const guid = randomUUID();
  await mysqlPool.query(
    `INSERT INTO ecom_order_docs (guid, companyGuid, orderGuid, uploadGuid, originalName, storedName, mime, sizeBytes, pages, createdBy)
     VALUES (?,?,?,?,?,?,?,?,?,?)`,
    [guid, companyGuid, orderGuid, uploadGuid, name.slice(0, 500), stored, mime, buffer.length, JSON.stringify(pages), actor || null]
  );
  return guid;
}

/**
 * After a file has been read: save a document for every order found on it. `buffer` is the uploaded file.
 * A PDF is cut page by page; a PNG / JPG is kept as it is (it is one order).
 * Returns the number of documents written. Never throws for one bad order: it returns what it managed.
 */
export async function cutOrderDocs({ companyGuid, uploadGuid, buffer, mime, originalName, actor }) {
  await ensureEcomOrderTables();
  const [rows] = await mysqlPool.query(
    "SELECT orderGuid, pageNo FROM ecom_file_orders WHERE uploadGuid = ? ORDER BY orderGuid, pageNo", [uploadGuid]);
  const byOrder = new Map();
  for (const r of rows) {
    if (!byOrder.has(r.orderGuid)) byOrder.set(r.orderGuid, []);
    byOrder.get(r.orderGuid).push(r.pageNo);
  }
  let written = 0;
  for (const [orderGuid, pageNos] of byOrder) {
    try {
      // The same file uploaded again (same content) does not make a second copy of an order's document.
      const [[have]] = await mysqlPool.query(
        `SELECT COUNT(*) AS n FROM ecom_order_docs d JOIN ecom_uploads u ON u.guid = d.uploadGuid
         WHERE d.orderGuid = ? AND u.sha256 = (SELECT sha256 FROM ecom_uploads WHERE guid = ?)`, [orderGuid, uploadGuid]);
      if (have.n > 0) continue;
      if (mime === "application/pdf") {
        const cut = await cutPages(buffer, pageNos);
        if (!cut) continue;
        await writeDoc({ companyGuid, orderGuid, uploadGuid, name: originalName.replace(/\.pdf$/i, "") + ` - pages ${cut.pages.join(",")}.pdf`, mime, buffer: cut.buffer, pages: cut.pages, actor });
      } else {
        await writeDoc({ companyGuid, orderGuid, uploadGuid, name: originalName, mime, buffer, pages: [1], actor });
      }
      written++;
    } catch (err) {
      console.error("[ecom] could not cut the document of order", orderGuid, err.message);
    }
  }
  return written;
}

/**
 * Orders read before documents were cut have none. If the uploaded file is still on disk (inside its 48 hours),
 * cut it now; otherwise there is nothing to cut from.
 */
export async function ensureDocsForOrder(companyGuid, orderGuid) {
  await ensureEcomOrderTables();
  const [[have]] = await mysqlPool.query("SELECT COUNT(*) AS n FROM ecom_order_docs WHERE orderGuid = ? AND companyGuid = ?", [orderGuid, companyGuid]);
  if (have.n > 0) return 0;
  const [uploads] = await mysqlPool.query(
    `SELECT DISTINCT u.guid, u.storedName, u.mime, u.originalName, u.uploadedBy FROM ecom_file_orders fo JOIN ecom_uploads u ON u.guid = fo.uploadGuid
     WHERE fo.orderGuid = ? AND u.companyGuid = ? AND u.fileStatus = 'active' AND NOW() < u.expiresAt`,
    [orderGuid, companyGuid]
  );
  let written = 0;
  for (const u of uploads) {
    const full = path.join(ecomUploadsDir(), u.storedName);
    if (!fs.existsSync(full)) continue;
    const [pagesRows] = await mysqlPool.query("SELECT pageNo FROM ecom_file_orders WHERE uploadGuid = ? AND orderGuid = ? ORDER BY pageNo", [u.guid, orderGuid]);
    const buffer = fs.readFileSync(full);
    try {
      if (u.mime === "application/pdf") {
        const cut = await cutPages(buffer, pagesRows.map((r) => r.pageNo));
        if (cut) { await writeDoc({ companyGuid, orderGuid, uploadGuid: u.guid, name: u.originalName.replace(/\.pdf$/i, "") + ` - pages ${cut.pages.join(",")}.pdf`, mime: u.mime, buffer: cut.buffer, pages: cut.pages, actor: u.uploadedBy }); written++; }
      } else {
        await writeDoc({ companyGuid, orderGuid, uploadGuid: u.guid, name: u.originalName, mime: u.mime, buffer, pages: [1], actor: u.uploadedBy }); written++;
      }
    } catch (err) {
      console.error("[ecom] could not cut the document of order", orderGuid, err.message);
    }
  }
  return written;
}

export async function listOrderDocs(companyGuid, orderGuid) {
  await ensureEcomOrderTables();
  const [rows] = await mysqlPool.query(
    "SELECT guid, originalName, mime, sizeBytes, pages, createdAt FROM ecom_order_docs WHERE orderGuid = ? AND companyGuid = ? ORDER BY createdAt, guid", [orderGuid, companyGuid]);
  return rows.map((r) => ({ ...r, pages: typeof r.pages === "string" ? JSON.parse(r.pages) : r.pages }));
}

export async function getOrderDoc(companyGuid, docGuid) {
  await ensureEcomOrderTables();
  const [[d]] = await mysqlPool.query("SELECT * FROM ecom_order_docs WHERE guid = ? AND companyGuid = ?", [docGuid, companyGuid]);
  if (!d) return null;
  const full = path.join(docsDir(), d.storedName);
  return fs.existsSync(full) ? { ...d, buffer: fs.readFileSync(full) } : null;
}

/** Remove an order's documents (rows and files), e.g. when the order is deleted. */
export async function deleteOrderDocs(companyGuid, orderGuid) {
  const [rows] = await mysqlPool.query("SELECT guid, storedName FROM ecom_order_docs WHERE orderGuid = ? AND companyGuid = ?", [orderGuid, companyGuid]);
  for (const r of rows) {
    try { fs.rmSync(path.join(docsDir(), r.storedName), { force: true }); } catch { /* a file already gone is fine */ }
  }
  await mysqlPool.query("DELETE FROM ecom_order_docs WHERE orderGuid = ? AND companyGuid = ?", [orderGuid, companyGuid]);
  return rows.length;
}

/**
 * One PDF of the labels for the given orders, in the order given (the pick list's order).
 * labelOnly: just the first page of each order's document (the shipping label); otherwise all its pages (label + invoice).
 * An order without a saved PDF is cut from its uploaded file if that is still on disk (48 hours). Orders that still have
 * none (the file expired before documents were kept, or it was an image) are returned in `missing`.
 */
export async function buildLabelsPdf(companyGuid, orderGuids, labelOnly = true) {
  await ensureEcomOrderTables();
  const { PDFDocument } = await import("pdf-lib");
  const out = await PDFDocument.create();
  const missing = [];
  let count = 0;
  for (const orderGuid of orderGuids) {
    const findDoc = async () => (await mysqlPool.query(
      "SELECT storedName FROM ecom_order_docs WHERE orderGuid = ? AND companyGuid = ? AND mime = 'application/pdf' ORDER BY createdAt, guid LIMIT 1", [orderGuid, companyGuid]))[0][0];
    let d = await findDoc();
    // An order read before its pages were cut into their own PDF still has its uploaded file for 48 hours: cut it now.
    if (!d) {
      try { await ensureDocsForOrder(companyGuid, orderGuid); d = await findDoc(); } catch (err) { console.error("[ecom] could not cut the label of order", orderGuid, err.message); }
    }
    const full = d && path.join(docsDir(), d.storedName);
    if (!full || !fs.existsSync(full)) { missing.push(orderGuid); continue; }
    try {
      const src = await PDFDocument.load(fs.readFileSync(full), { ignoreEncryption: true });
      const idx = labelOnly ? [0] : src.getPageIndices();
      (await out.copyPages(src, idx)).forEach((p) => out.addPage(p));
      count++;
    } catch (err) {
      console.error("[ecom] could not add the label of order", orderGuid, err.message);
      missing.push(orderGuid);
    }
  }
  return { buffer: count ? Buffer.from(await out.save()) : null, count, missing };
}
