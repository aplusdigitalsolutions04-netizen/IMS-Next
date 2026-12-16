import dns from "node:dns/promises";
import net from "node:net";
import { mysqlPool } from "./db";
import { columnInfo } from "./dbColumns";
import { isSuperUser } from "./auth";
import { saveBufferToDrive, deleteUploadedFile } from "./upload";

// Stock Check: a page where a person (an employee, or a visitor who came to ask) can look up which models are in stock.
// The Admin decides, in Stock Check Setup:
//   - which models appear at all (visible),
//   - how the stock is shown (the exact number, or only In stock / Low / Out of stock),
//   - whether the price is shown, and to whom: a role or a user is given "Stock Check: price without tax" or "... price with tax"
//     (Manage Roles / a user's custom access); the setting "everyone" below covers all other users of the page,
//   - the GST % of each model (it differs from model to model), used only for the price with tax.
// The price is always the SELLING price, never the purchase or landing price. It is removed on the server for anyone not allowed to see it.

export const QTY_MODES = ["exact", "status"];
export const SHOW_STATUS = ["all", "in", "low", "out", "in_low", "low_out"]; // which stock statuses a visitor / employee gets to see
export const PRICE_MODES = ["none", "ex", "inc", "both"]; // none = no price, ex = without GST, inc = with GST, both = the two prices

let ready = false;
export async function ensureStockCheckTables() {
  if (ready) return;
  const make = (sql) => mysqlPool.query(`${sql} ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  await make(`
    CREATE TABLE IF NOT EXISTS stock_check_settings (
      companyGuid CHAR(36) NOT NULL PRIMARY KEY,
      qtyMode VARCHAR(10) NOT NULL DEFAULT 'status',
      everyonePrice VARCHAR(10) NOT NULL DEFAULT 'none',
      defaultGst DECIMAL(5,2) NULL,
      lowLevel INT NOT NULL DEFAULT 5,
      updatedBy VARCHAR(100) NULL,
      updatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    )`);
  await make(`
    CREATE TABLE IF NOT EXISTS stock_check_items (
      companyGuid CHAR(36) NOT NULL,
      itemVariantId VARCHAR(255) NOT NULL,
      visible TINYINT(1) NOT NULL DEFAULT 0,
      gstRate DECIMAL(5,2) NULL,
      imageFile VARCHAR(255) NULL,
      updatedBy VARCHAR(100) NULL,
      updatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (companyGuid, itemVariantId),
      INDEX idx_sci_visible (companyGuid, visible)
    )`);
  if (!(await columnInfo("stock_check_settings", "showStatus")).exists) await mysqlPool.query("ALTER TABLE stock_check_settings ADD COLUMN showStatus VARCHAR(10) NOT NULL DEFAULT 'all'");
  if (!(await columnInfo("stock_check_settings", "defaultMargin")).exists) await mysqlPool.query("ALTER TABLE stock_check_settings ADD COLUMN defaultMargin DECIMAL(5,2) NULL");
  if (!(await columnInfo("stock_check_items", "marginRate")).exists) await mysqlPool.query("ALTER TABLE stock_check_items ADD COLUMN marginRate DECIMAL(5,2) NULL");
  ready = true;
}

const bad = (status, message) => Object.assign(new Error(message), { status });

export async function getSettings(companyGuid) {
  await ensureStockCheckTables();
  const [[r]] = await mysqlPool.query("SELECT qtyMode, everyonePrice, defaultGst, defaultMargin, lowLevel, showStatus FROM stock_check_settings WHERE companyGuid = ?", [companyGuid]);
  return { qtyMode: r?.qtyMode || "status", everyonePrice: r?.everyonePrice || "none", defaultGst: r?.defaultGst == null ? null : Number(r.defaultGst), defaultMargin: r?.defaultMargin == null ? null : Number(r.defaultMargin), lowLevel: r?.lowLevel ?? 5, showStatus: r?.showStatus || "all" };
}

export async function saveSettings(companyGuid, s, by) {
  await ensureStockCheckTables();
  if (!QTY_MODES.includes(s.qtyMode)) throw bad(400, "Choose how the stock is shown.");
  if (!PRICE_MODES.includes(s.everyonePrice)) throw bad(400, "Choose the price setting for everyone.");
  const gst = s.defaultGst === "" || s.defaultGst == null ? null : Number(s.defaultGst);
  if (gst !== null && (!Number.isFinite(gst) || gst < 0 || gst > 100)) throw bad(400, "The default GST % must be from 0 to 100.");
  const margin = s.defaultMargin === "" || s.defaultMargin == null ? null : Number(s.defaultMargin);
  if (margin !== null && (!Number.isFinite(margin) || margin < 0 || margin > 1000)) throw bad(400, "The default margin % must be from 0 to 1000.");
  const showStatus = s.showStatus || "all";
  if (!SHOW_STATUS.includes(showStatus)) throw bad(400, "Choose which stock statuses are shown.");
  const low = Number(s.lowLevel);
  if (!Number.isInteger(low) || low < 0 || low > 100000) throw bad(400, "The low-stock level must be a whole number.");
  await mysqlPool.query(
    `INSERT INTO stock_check_settings (companyGuid, qtyMode, everyonePrice, defaultGst, defaultMargin, lowLevel, showStatus, updatedBy) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE qtyMode = VALUES(qtyMode), everyonePrice = VALUES(everyonePrice), defaultGst = VALUES(defaultGst), defaultMargin = VALUES(defaultMargin), lowLevel = VALUES(lowLevel), showStatus = VALUES(showStatus), updatedBy = VALUES(updatedBy)`,
    [companyGuid, s.qtyMode, s.everyonePrice, gst, margin, low, showStatus, by]);
  return getSettings(companyGuid);
}

const can = (user, id) => isSuperUser(user.role) || (Array.isArray(user.permissions) && user.permissions.includes(id));

/** What price this person may see: "none" | "ex" | "inc". A person given a price permission gets it; others get the setting for everyone. */
export function priceModeFor(user, settings) {
  if (can(user, "stockCheckPriceTax")) return "both";
  if (can(user, "stockCheckPrice")) return "ex";
  return settings.everyonePrice;
}

// the live stock of a variant, counted the same way as the Current Stock page
const QTY_EXPR = "IF(i.isTrackable, IFNULL(sc.availableCount, 0), IFNULL(s.availablePCS, 0))";
const BASE_FROM = `
  FROM inventoryitemvariant v
  JOIN inventoryitemmaster i ON v.itemId = i.itemId
  LEFT JOIN inventoryunitmaster u ON i.unitId = u.unitId
  LEFT JOIN inventorycategorymaster cat ON i.categoryId = cat.categoryId
  LEFT JOIN inventorybrandmaster br ON i.brandId = br.brandId
  LEFT JOIN inventoryvariantstock s ON v.itemVariantId = s.itemVariantId
  LEFT JOIN (SELECT itemVariantId, COUNT(*) AS availableCount FROM inventorystockinserial WHERE serialStatus = 'Available' AND isDeleted = 0 GROUP BY itemVariantId) sc ON v.itemVariantId = sc.itemVariantId
  LEFT JOIN stock_check_items sci ON sci.itemVariantId = v.itemVariantId AND sci.companyGuid = v.companyGuid`;
const BASE_WHERE = `v.isDeleted = 0 AND i.isDeleted = 0 AND v.companyGuid = ? AND i.itemName != 'SYSTEM_COMBOS'
  AND v.itemVariantId NOT IN (SELECT parentVariantId FROM inventorycombomapping WHERE isDeleted = 0)`;

function filters({ q, brandId, categoryId, inStock }) {
  const where = [];
  const params = [];
  if (q) { where.push("(i.itemName LIKE ? OR v.variantName LIKE ? OR v.sku LIKE ? OR br.brandName LIKE ?)"); const like = `%${String(q).replace(/[\\%_]/g, (c) => `\\${c}`)}%`; params.push(like, like, like, like); }
  if (brandId && brandId !== "all") { where.push("i.brandId = ?"); params.push(brandId); }
  if (categoryId && categoryId !== "all") { where.push("i.categoryId = ?"); params.push(categoryId); }
  if (inStock) where.push(`${QTY_EXPR} > 0`);
  return { where, params };
}

export async function brandsAndCategories(companyGuid) {
  const [brands] = await mysqlPool.query("SELECT DISTINCT br.brandId AS id, br.brandName AS name FROM inventoryitemmaster i JOIN inventorybrandmaster br ON i.brandId = br.brandId WHERE i.isDeleted = 0 AND i.companyGuid = ? ORDER BY br.brandName", [companyGuid]);
  const [categories] = await mysqlPool.query("SELECT DISTINCT cat.categoryId AS id, cat.categoryName AS name FROM inventoryitemmaster i JOIN inventorycategorymaster cat ON i.categoryId = cat.categoryId WHERE i.isDeleted = 0 AND i.companyGuid = ? ORDER BY cat.categoryName", [companyGuid]);
  return { brands, categories };
}

/** The Stock Check page: what this person is allowed to see. */
export async function searchStock(user, { q, brandId, categoryId, inStock, page = 1, limit = 24 }) {
  await ensureStockCheckTables();
  const companyGuid = user.companyId;
  const settings = await getSettings(companyGuid);
  const admin = isSuperUser(user.role);
  const exact = settings.qtyMode === "exact" || admin || can(user, "stat_current_stock");
  const priceMode = priceModeFor(user, settings);
  const f = filters({ q, brandId, categoryId });
  const where = [BASE_WHERE, ...f.where];
  if (!admin) where.push("sci.visible = 1"); // visitors and staff see only what the Admin switched on; an Admin sees everything
  if (inStock) where.push(`${QTY_EXPR} > 0`);
  const params = [companyGuid, ...f.params];
  if (!admin && settings.showStatus !== "all") {
    // the Admin chose which stock statuses people may see (same in / low / out rule as the cards below)
    const lowE = "IFNULL(v.lowStockLevel, ?)";
    const OUT = `${QTY_EXPR} <= 0`, LOW = `(${QTY_EXPR} > 0 AND ${QTY_EXPR} <= ${lowE})`, IN = `${QTY_EXPR} > ${lowE}`;
    const parts = { in: [IN], low: [LOW], out: [OUT], in_low: [IN, LOW], low_out: [LOW, OUT] }[settings.showStatus] || [];
    where.push(`(${parts.join(" OR ")})`);
    for (const p of parts) if (p !== OUT) params.push(settings.lowLevel);
  }
  const lim = Math.min(Math.max(Number(limit) || 24, 1), 100);
  const off = (Math.max(Number(page) || 1, 1) - 1) * lim;

  const [rows] = await mysqlPool.query(
    `SELECT v.itemVariantId, v.variantName, v.lowStockLevel, v.sellingPrice, i.itemName, br.brandName, cat.categoryName, u.unitName,
            ${QTY_EXPR} AS qty, sci.visible, sci.gstRate, sci.imageFile, sci.imageBy, sci.imageNote
     ${BASE_FROM} WHERE ${where.join(" AND ")} ORDER BY i.itemName ASC, v.variantName ASC LIMIT ? OFFSET ?`, [...params, lim, off]);
  const [[{ total }]] = await mysqlPool.query(`SELECT COUNT(*) AS total ${BASE_FROM} WHERE ${where.join(" AND ")}`, params);

  const data = rows.map((r) => {
    const qty = Number(r.qty) || 0;
    const low = r.lowStockLevel != null ? Number(r.lowStockLevel) : settings.lowLevel;
    const out = {
      itemVariantId: r.itemVariantId,
      name: r.variantName && r.variantName !== r.itemName ? `${r.itemName} - ${r.variantName}` : r.itemName,
      brand: r.brandName || "", category: r.categoryName || "", unit: r.unitName || "",
      image: r.imageFile || null,
      status: qty <= 0 ? "out" : qty <= low ? "low" : "in",
    };
    if (exact) out.qty = qty;
    if (admin) out.visible = !!r.visible;
    if (priceMode !== "none") {
      // the selling price (landing price + margin) already INCLUDES the GST. The price without GST takes the model's GST % out of it:
      // 105000 at 18% -> 88983.05 without GST. The margin itself is never sent to the people who look at the price.
      const base = Number(r.sellingPrice) || 0;
      const gst = r.gstRate != null ? Number(r.gstRate) : settings.defaultGst;
      if (!(base > 0)) out.priceNote = "Price not set";
      else {
        const inc = Math.round(base * 100) / 100;
        const ex = gst == null ? null : Math.round((base / (1 + gst / 100)) * 100) / 100;
        if (priceMode === "ex" || priceMode === "both") { if (ex != null) out.priceEx = ex; }
        if (priceMode === "inc" || priceMode === "both") out.priceInc = inc;
        if (out.priceEx == null && out.priceInc == null) out.priceNote = "GST not set";
      }
    }
    return out;
  });
  return { data, total, page: Math.max(Number(page) || 1, 1), limit: lim, priceMode, exactQty: exact };
}

// ---------------------------------------------------------------- Admin: the list behind Stock Check Setup
export async function listForSetup(companyGuid, { q, brandId, categoryId, visible, inStock, page = 1, limit = 25 }) {
  await ensureStockCheckTables();
  const f = filters({ q, brandId, categoryId, inStock });
  const where = [BASE_WHERE, ...f.where];
  if (visible === "1") where.push("sci.visible = 1");
  if (visible === "0") where.push("(sci.visible IS NULL OR sci.visible = 0)");
  const lim = Math.min(Math.max(Number(limit) || 25, 1), 200);
  const off = (Math.max(Number(page) || 1, 1) - 1) * lim;
  const params = [companyGuid, ...f.params];
  const [rows] = await mysqlPool.query(
    `SELECT v.itemVariantId, v.variantName, v.sellingPrice, i.itemName, br.brandName, cat.categoryName, ${QTY_EXPR} AS qty, sci.visible, sci.gstRate, sci.marginRate, sci.imageFile, sci.imageBy, sci.imageNote,
            (SELECT AVG(ls.landingPrice) FROM inventorystockinserial ls WHERE ls.itemVariantId = v.itemVariantId AND ls.isDeleted = 0 AND ls.landingPrice > 0) AS landing
     ${BASE_FROM} WHERE ${where.join(" AND ")} ORDER BY i.itemName ASC, v.variantName ASC LIMIT ? OFFSET ?`, [...params, lim, off]);
  const [[{ total }]] = await mysqlPool.query(`SELECT COUNT(*) AS total ${BASE_FROM} WHERE ${where.join(" AND ")}`, params);
  return {
    total,
    data: rows.map((r) => ({
      itemVariantId: r.itemVariantId, itemName: r.itemName, variantName: r.variantName, brand: r.brandName || "", category: r.categoryName || "",
      qty: Number(r.qty) || 0, sellingPrice: r.sellingPrice == null ? null : Number(r.sellingPrice), gstRate: r.gstRate == null ? null : Number(r.gstRate), marginRate: r.marginRate == null ? null : Number(r.marginRate),
      landing: r.landing == null ? null : Math.round(Number(r.landing) * 100) / 100, visible: !!r.visible, image: r.imageFile || null, imageBy: r.imageBy || null, imageNote: r.imageNote || null,
    })),
  };
}

/** Variant ids matching a filter (for "apply to everything the filter shows"), limited to this company. */
async function idsForFilter(companyGuid, filter) {
  const f = filters(filter || {});
  const where = [BASE_WHERE, ...f.where];
  if (filter?.visible === "1") where.push("sci.visible = 1");
  if (filter?.visible === "0") where.push("(sci.visible IS NULL OR sci.visible = 0)");
  const [rows] = await mysqlPool.query(`SELECT v.itemVariantId ${BASE_FROM} WHERE ${where.join(" AND ")}`, [companyGuid, ...f.params]);
  return rows.map((r) => r.itemVariantId);
}

/** set: { visible?, gstRate?, marginRate?, sellingPrice? }; target: { ids: [...] } or { filter: {...} }. Returns how many models were changed. */
export async function bulkSet(companyGuid, target, set, by) {
  await ensureStockCheckTables();
  let ids = Array.isArray(target?.ids) ? target.ids.map(String) : target?.filter ? await idsForFilter(companyGuid, target.filter) : [];
  if (!ids.length) throw bad(400, "No model selected.");
  // only models of this company
  const [own] = await mysqlPool.query("SELECT itemVariantId FROM inventoryitemvariant WHERE companyGuid = ? AND itemVariantId IN (?)", [companyGuid, ids]);
  ids = own.map((r) => r.itemVariantId);
  if (!ids.length) throw bad(400, "No model selected.");

  const has = (k) => Object.prototype.hasOwnProperty.call(set || {}, k);
  let filled = 0;
  if (has("visible")) {
    const v = set.visible ? 1 : 0;
    for (let i = 0; i < ids.length; i += 500) {
      const chunk = ids.slice(i, i + 500);
      await mysqlPool.query(
        "INSERT INTO stock_check_items (companyGuid, itemVariantId, visible, updatedBy) VALUES ? ON DUPLICATE KEY UPDATE visible = VALUES(visible), updatedBy = VALUES(updatedBy)",
        [chunk.map((id) => [companyGuid, id, v, by])]);
    }
  }
  if (has("gstRate")) {
    const g = set.gstRate === "" || set.gstRate == null ? null : Number(set.gstRate);
    if (g !== null && (!Number.isFinite(g) || g < 0 || g > 100)) throw bad(400, "GST % must be from 0 to 100.");
    for (let i = 0; i < ids.length; i += 500) {
      const chunk = ids.slice(i, i + 500);
      await mysqlPool.query(
        "INSERT INTO stock_check_items (companyGuid, itemVariantId, gstRate, updatedBy) VALUES ? ON DUPLICATE KEY UPDATE gstRate = VALUES(gstRate), updatedBy = VALUES(updatedBy)",
        [chunk.map((id) => [companyGuid, id, g, by])]);
    }
  }
  if (has("marginRate")) {
    const g = set.marginRate === "" || set.marginRate == null ? null : Number(set.marginRate);
    if (g !== null && (!Number.isFinite(g) || g < 0 || g > 1000)) throw bad(400, "Margin % must be from 0 to 1000.");
    for (let i = 0; i < ids.length; i += 500) {
      const chunk = ids.slice(i, i + 500);
      await mysqlPool.query(
        "INSERT INTO stock_check_items (companyGuid, itemVariantId, marginRate, updatedBy) VALUES ? ON DUPLICATE KEY UPDATE marginRate = VALUES(marginRate), updatedBy = VALUES(updatedBy)",
        [chunk.map((id) => [companyGuid, id, g, by])]);
    }
    if (g !== null) filled = await fillSellingFromLanding(companyGuid, ids, g, by);
  }
  if (has("fillPrice")) filled += await fillSellingFromLanding(companyGuid, ids, null, by);
  if (has("sellingPrice")) {
    const p = Number(set.sellingPrice);
    if (!Number.isFinite(p) || p < 0 || p > 1e9) throw bad(400, "Enter a valid price.");
    await mysqlPool.query("UPDATE inventoryitemvariant SET sellingPrice = ?, updatedBy = ? WHERE companyGuid = ? AND itemVariantId IN (?)", [p, String(by).slice(0, 100), companyGuid, ids]);
  }
  return { changed: ids.length, filled };
}

/** Selling price (with GST: the landing price already has it) = landing price + margin for models that have no selling price yet (a price already set is never changed).
 *  Landing price = the average landing price of the model's stock; without one, its purchase price. */
async function fillSellingFromLanding(companyGuid, ids, gst, by) { // gst here = the MARGIN %: a number for all, or null = each model's own margin % (else the default margin)
  const dflt = gst == null ? (await getSettings(companyGuid)).defaultMargin : null;
  const own = new Map();
  if (gst == null) { const [g] = await mysqlPool.query("SELECT itemVariantId, marginRate FROM stock_check_items WHERE companyGuid = ? AND itemVariantId IN (?)", [companyGuid, ids]); for (const x of g) if (x.marginRate != null) own.set(x.itemVariantId, Number(x.marginRate)); }
  const [rows] = await mysqlPool.query(
    `SELECT v.itemVariantId, v.purchasePrice, (SELECT AVG(ls.landingPrice) FROM inventorystockinserial ls WHERE ls.itemVariantId = v.itemVariantId AND ls.isDeleted = 0 AND ls.landingPrice > 0) AS landing
     FROM inventoryitemvariant v WHERE v.companyGuid = ? AND v.itemVariantId IN (?) AND (v.sellingPrice IS NULL OR v.sellingPrice = 0)`, [companyGuid, ids]);
  let n = 0;
  for (const r of rows) {
    const base = Number(r.landing) > 0 ? Number(r.landing) : Number(r.purchasePrice) > 0 ? Number(r.purchasePrice) : 0;
    const rate = gst != null ? gst : own.has(r.itemVariantId) ? own.get(r.itemVariantId) : dflt;
    if (!(base > 0) || rate == null) continue;
    await mysqlPool.query("UPDATE inventoryitemvariant SET sellingPrice = ?, updatedBy = ? WHERE itemVariantId = ?", [Math.round(base * (1 + rate / 100) * 100) / 100, String(by).slice(0, 100), r.itemVariantId]);
    n++;
  }
  return n;
}

// ---------------------------------------------------------------- the model's picture
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const EXT = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif" };

export async function setImage(companyGuid, itemVariantId, { buffer, mime }, by) {
  await ensureStockCheckTables();
  const ext = EXT[mime];
  if (!ext) throw bad(400, "Only JPG, PNG, WEBP or GIF pictures are allowed.");
  if (!buffer?.length || buffer.length > MAX_IMAGE_BYTES) throw bad(400, "The picture must be under 5 MB.");
  const [[v]] = await mysqlPool.query("SELECT itemVariantId FROM inventoryitemvariant WHERE companyGuid = ? AND itemVariantId = ?", [companyGuid, itemVariantId]);
  if (!v) throw bad(404, "Model not found.");
  const [[old]] = await mysqlPool.query("SELECT imageFile FROM stock_check_items WHERE companyGuid = ? AND itemVariantId = ?", [companyGuid, itemVariantId]).then((r) => [[r[0][0] || null]]);
  const saved = await saveBufferToDrive(buffer, `stockcheck-${String(itemVariantId).slice(0, 8)}-${Date.now()}.${ext}`, mime, "stockCheck");
  const filename = saved?.filename || saved;
  await mysqlPool.query(
    "INSERT INTO stock_check_items (companyGuid, itemVariantId, imageFile, updatedBy) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE imageFile = VALUES(imageFile), updatedBy = VALUES(updatedBy)",
    [companyGuid, itemVariantId, filename, by]);
  if (old?.imageFile) deleteUploadedFile(old.imageFile); // the replaced picture is not kept (best effort)
  return filename;
}

export async function removeImage(companyGuid, itemVariantId) {
  await ensureStockCheckTables();
  const [[old]] = await mysqlPool.query("SELECT imageFile FROM stock_check_items WHERE companyGuid = ? AND itemVariantId = ?", [companyGuid, itemVariantId]).then((r) => [[r[0][0] || null]]);
  await mysqlPool.query("UPDATE stock_check_items SET imageFile = NULL WHERE companyGuid = ? AND itemVariantId = ?", [companyGuid, itemVariantId]);
  if (old?.imageFile) deleteUploadedFile(old.imageFile);
}

export function isPrivateAddress(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const l = ip.toLowerCase();
  return l === "::1" || l === "::" || l.startsWith("fc") || l.startsWith("fd") || l.startsWith("fe80") || l.startsWith("::ffff:127.") || l.startsWith("::ffff:10.") || l.startsWith("::ffff:192.168.");
}

/** Downloads a picture from a web address an Admin pasted. https only, never a private / internal address, at most 5 MB. */
export async function fetchImageFromUrl(rawUrl) {
  let url = new URL(String(rawUrl || "").trim());
  for (let hop = 0; hop < 4; hop++) {
    if (url.protocol !== "https:") throw bad(400, "The picture link must start with https://");
    if (url.username || url.password) throw bad(400, "That link is not allowed.");
    const addrs = await dns.lookup(url.hostname, { all: true });
    if (!addrs.length || addrs.some((a) => isPrivateAddress(a.address))) throw bad(400, "That link is not allowed.");
    const res = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(15000), headers: { "User-Agent": "Mozilla/5.0 (IMS image fetch)", Accept: "image/*" } });
    if (res.status >= 300 && res.status < 400 && res.headers.get("location")) { url = new URL(res.headers.get("location"), url); continue; }
    if (!res.ok) throw bad(400, `The picture could not be downloaded (${res.status}).`);
    const mime = String(res.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
    if (!EXT[mime]) throw bad(400, "That link is not a JPG, PNG, WEBP or GIF picture.");
    const declared = Number(res.headers.get("content-length") || 0);
    if (declared > MAX_IMAGE_BYTES) throw bad(400, "The picture must be under 5 MB.");
    const chunks = [];
    let size = 0;
    for await (const c of res.body) { size += c.length; if (size > MAX_IMAGE_BYTES) throw bad(400, "The picture must be under 5 MB."); chunks.push(c); }
    return { buffer: Buffer.concat(chunks), mime };
  }
  throw bad(400, "Too many redirects.");
}
