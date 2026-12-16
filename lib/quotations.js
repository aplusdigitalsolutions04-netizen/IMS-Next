import { randomUUID } from "node:crypto";
import { mysqlPool } from "./db";
import { getSetting, putSetting } from "./appSettings";
import { ApiError } from "./auth";
import { computeQuotation, financialYear } from "./quotationMath";
import { getFormat, normalizeConfig } from "./quotationFormats";
import { detectLetterheadMargins, renderLetterheadPng } from "./letterheadDetect";

// Quotations for ONE firm (the one an Admin picks on the Quotations > Settings tab). Everything the PDF needs lives here:
// the letterhead images (header / footer / signature / stamp), the number series, the saved quotations.
// Images are kept in the database (private, no Drive upload needed).

export const FIRM_KEY = "quotation_company_guid"; // old single-company setting (still read)
export const FIRMS_KEY = "quotation_company_guids"; // JSON list of the companies that have Quotations on
export const ASSET_KINDS = ["header", "footer", "signature", "stamp", "letterhead"];
// "letterhead" = the firm's whole letterhead as ONE file (a PDF page or a full-page picture), drawn behind every page. When it is set it
// replaces the separate header / footer pictures.
export const MAX_LETTERHEAD_BYTES = 3 * 1024 * 1024;
export const MAX_ASSET_BYTES = 1.5 * 1024 * 1024;
// letter  = letter with a price table | invoice = tax-invoice style (HSN, CGST/SGST) | spec = Particulars / Specification table + price box | plain = no table, items as text
export const LAYOUTS = ["letter", "invoice", "spec", "plain", "custom"]; // custom = a format made on the Formats tab
export const GST_MODES = ["exclusive", "inclusive"];
export const DEFAULT_ACCENT = "#2563a8"; // colour of headings and table headers in the PDF

let ready = false;
export async function ensureQuotationTables() {
  if (ready) return;
  await mysqlPool.query(`
    CREATE TABLE IF NOT EXISTS quotation_assets (
      companyGuid CHAR(36) NOT NULL, kind VARCHAR(20) NOT NULL, mime VARCHAR(40) NOT NULL, data MEDIUMBLOB NOT NULL,
      updatedBy VARCHAR(100) NULL, updatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (companyGuid, kind)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  await mysqlPool.query(`
    CREATE TABLE IF NOT EXISTS quotation_settings (
      companyGuid CHAR(36) NOT NULL PRIMARY KEY,
      numberPrefix VARCHAR(60) NOT NULL DEFAULT 'QTN',
      signatoryName VARCHAR(120) NULL, signatoryTitle VARCHAR(120) NULL,
      deliveryDays INT NOT NULL DEFAULT 7, paymentDays INT NOT NULL DEFAULT 15, validityDays INT NOT NULL DEFAULT 30, gstPct DECIMAL(5,2) NOT NULL DEFAULT 18,
      updatedBy VARCHAR(100) NULL, updatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  await mysqlPool.query(`
    CREATE TABLE IF NOT EXISTS quotation_counters (
      companyGuid CHAR(36) NOT NULL, fy VARCHAR(10) NOT NULL, lastNo INT NOT NULL DEFAULT 0, PRIMARY KEY (companyGuid, fy)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  await mysqlPool.query(`
    CREATE TABLE IF NOT EXISTS quotations (
      guid CHAR(36) NOT NULL PRIMARY KEY, companyGuid CHAR(36) NOT NULL, quotationNo VARCHAR(80) NOT NULL, quotationDate DATE NOT NULL,
      layout VARCHAR(20) NOT NULL DEFAULT 'letter', gstMode VARCHAR(20) NOT NULL DEFAULT 'exclusive',
      buyerName VARCHAR(255) NULL, buyerAddress TEXT NULL, shipTo TEXT NULL, buyerGstin VARCHAR(40) NULL, subject VARCHAR(500) NULL, reference VARCHAR(255) NULL,
      intro TEXT NULL, itemsJson MEDIUMTEXT NULL, termsJson MEDIUMTEXT NULL, closing TEXT NULL,
      signatoryName VARCHAR(120) NULL, signatoryTitle VARCHAR(120) NULL, grandTotal DECIMAL(14,2) NOT NULL DEFAULT 0,
      createdBy VARCHAR(100) NULL, createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP, updatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      isDeleted TINYINT(1) NOT NULL DEFAULT 0,
      UNIQUE KEY uq_quotation_no (companyGuid, quotationNo), INDEX idx_quotation_buyer_ref (buyerName, reference)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  for (const col of ["letterheadTop", "letterheadBottom"]) {
    try { await mysqlPool.query(`ALTER TABLE quotation_settings ADD COLUMN ${col} INT NULL`); } catch (err) { if (err.code !== "ER_DUP_FIELDNAME") throw err; }
  }
  ready = true;
}

const bad = (status, message) => Object.assign(new Error(message), { status });

// ---------------------------------------------------------------- which companies have Quotations
// Any number of companies can have Quotations switched on (Company Master > Edit company > Features). Each one is independent:
// its own letterhead images, number series, formats and quotations.
async function enabledGuids() {
  const raw = await getSetting(FIRMS_KEY, "");
  if (raw) { try { const arr = JSON.parse(raw); if (Array.isArray(arr)) return arr.map(String); } catch { /* fall through */ } }
  const legacy = await getSetting(FIRM_KEY, ""); // the single company chosen before this list existed
  return legacy ? [String(legacy)] : [];
}

/** [{ guid, name }] of the companies that have Quotations on */
export async function getQuotationFirms() {
  const guids = await enabledGuids();
  if (!guids.length) return [];
  const [rows] = await mysqlPool.query("SELECT guid, name FROM companies WHERE guid IN (?) ORDER BY name", [guids]);
  return rows.map((r) => ({ guid: r.guid, name: r.name }));
}

/** The company's own record when Quotations is on for it, else null */
export async function getQuotationFirm(companyGuid) {
  const firms = await getQuotationFirms();
  return firms.find((f) => String(f.guid) === String(companyGuid)) || null;
}

/** Switches Quotations on or off for ONE company; the others stay as they are. */
export async function setQuotationEnabled(companyGuid, enabled, by) {
  const [[co]] = await mysqlPool.query("SELECT guid FROM companies WHERE guid = ? LIMIT 1", [companyGuid]);
  if (!co) throw bad(400, "Company not found.");
  const set = new Set(await enabledGuids());
  if (enabled) set.add(String(companyGuid)); else set.delete(String(companyGuid));
  await putSetting(FIRMS_KEY, JSON.stringify([...set]), { label: "Companies that use Quotations", by });
}

/** The user's active company must have Quotations switched on. */
export async function requireQuotationFirm(user) {
  await ensureQuotationTables();
  const firms = await getQuotationFirms();
  if (!firms.length) throw bad(409, "Quotations are not switched on yet. An Admin can switch it on in Company Master > Edit company > Features.");
  const mine = firms.find((f) => String(f.guid) === String(user.companyId));
  if (!mine) throw bad(403, "Quotations are not switched on for this company. An Admin can switch it on in Company Master > Edit company > Features.");
  return mine;
}

// ---------------------------------------------------------------- settings + images
export async function getSettings(companyGuid) {
  await ensureQuotationTables();
  const [[row]] = await mysqlPool.query("SELECT * FROM quotation_settings WHERE companyGuid = ?", [companyGuid]);
  const [assets] = await mysqlPool.query("SELECT kind, mime, LENGTH(data) AS bytes, updatedAt FROM quotation_assets WHERE companyGuid = ?", [companyGuid]);
  const [[nx]] = await mysqlPool.query("SELECT fy, lastNo FROM quotation_counters WHERE companyGuid = ? ORDER BY fy DESC LIMIT 1", [companyGuid]);
  return {
    numberPrefix: row?.numberPrefix || "QTN", signatoryName: row?.signatoryName || "", signatoryTitle: row?.signatoryTitle || "Authorized Signatory",
    deliveryDays: row?.deliveryDays ?? 7, paymentDays: row?.paymentDays ?? 15, validityDays: row?.validityDays ?? 30, gstPct: Number(row?.gstPct ?? 18),
    letterheadTop: row?.letterheadTop ?? null, letterheadBottom: row?.letterheadBottom ?? null, // points of empty space kept at the top / bottom of each page for the full letterhead
    assets: Object.fromEntries(assets.map((a) => [a.kind, { mime: a.mime, bytes: Number(a.bytes), updatedAt: a.updatedAt }])),
    lastNumber: nx ? { fy: nx.fy, lastNo: nx.lastNo } : null,
  };
}

export async function saveSettings(companyGuid, s, by) {
  await ensureQuotationTables();
  const prefix = String(s.numberPrefix || "").trim().replace(/[^\w/\-. ]/g, "").slice(0, 60) || "QTN";
  const int = (v, min, max, label) => { const n = Number(v); if (!Number.isInteger(n) || n < min || n > max) throw bad(400, `${label} must be a whole number from ${min} to ${max}.`); return n; };
  const gst = Number(s.gstPct);
  if (!Number.isFinite(gst) || gst < 0 || gst > 40) throw bad(400, "GST must be from 0 to 40.");
  await mysqlPool.query(
    `INSERT INTO quotation_settings (companyGuid, numberPrefix, signatoryName, signatoryTitle, deliveryDays, paymentDays, validityDays, gstPct, updatedBy)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE numberPrefix = VALUES(numberPrefix), signatoryName = VALUES(signatoryName), signatoryTitle = VALUES(signatoryTitle), deliveryDays = VALUES(deliveryDays),
       paymentDays = VALUES(paymentDays), validityDays = VALUES(validityDays), gstPct = VALUES(gstPct), updatedBy = VALUES(updatedBy)`,
    [companyGuid, prefix, String(s.signatoryName || "").trim().slice(0, 120), String(s.signatoryTitle || "").trim().slice(0, 120) || "Authorized Signatory",
      int(s.deliveryDays, 0, 365, "Delivery days"), int(s.paymentDays, 0, 365, "Payment days"), int(s.validityDays, 1, 365, "Validity days"), gst, by]
  );
  if (s.letterheadTop !== undefined || s.letterheadBottom !== undefined) {
    const pt = (v, label) => { if (v === "" || v === null || v === undefined) return null; const n = Number(v); if (!Number.isFinite(n) || n < 0 || n > 400) throw bad(400, `${label} must be from 0 to 400.`); return Math.round(n); };
    await mysqlPool.query("UPDATE quotation_settings SET letterheadTop = ?, letterheadBottom = ? WHERE companyGuid = ?",
      [pt(s.letterheadTop, "Space at the top"), pt(s.letterheadBottom, "Space at the bottom"), companyGuid]);
  }
  if (s.nextNumber !== undefined && s.nextNumber !== null && s.nextNumber !== "") {
    const next = int(s.nextNumber, 1, 9999999, "Next quotation number");
    const fy = financialYear(new Date());
    await mysqlPool.query("INSERT INTO quotation_counters (companyGuid, fy, lastNo) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE lastNo = VALUES(lastNo)", [companyGuid, fy, next - 1]);
  }
  return getSettings(companyGuid);
}

/** dataUrl: "data:image/png;base64,...." (png or jpeg, up to 1.5 MB). The full letterhead may also be a PDF ("data:application/pdf;base64,..."), up to 3 MB. */
export async function saveAsset(companyGuid, kind, dataUrl, by) {
  await ensureQuotationTables();
  if (!ASSET_KINDS.includes(kind)) throw bad(400, "Unknown image type.");
  const isLetterhead = kind === "letterhead";
  const m = (isLetterhead ? /^data:(image\/(?:png|jpeg)|application\/pdf);base64,([A-Za-z0-9+/=]+)$/ : /^data:(image\/(?:png|jpeg));base64,([A-Za-z0-9+/=]+)$/).exec(String(dataUrl || ""));
  if (!m) throw bad(400, isLetterhead ? "Upload the letterhead as a PDF, PNG or JPG." : "Upload a PNG or JPG image.");
  const buf = Buffer.from(m[2], "base64");
  if (!buf.length) throw bad(400, "The file is empty.");
  const limit = isLetterhead ? MAX_LETTERHEAD_BYTES : MAX_ASSET_BYTES;
  if (buf.length > limit) throw bad(413, `The file is too large (limit ${isLetterhead ? "3" : "1.5"} MB). Reduce its size and try again.`);
  const isPng = buf.length > 8 && buf[0] === 0x89 && buf[1] === 0x50;
  const isJpg = buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8;
  const isPdf = buf.length > 5 && buf.subarray(0, 5).toString("latin1") === "%PDF-";
  if ((m[1] === "image/png" && !isPng) || (m[1] === "image/jpeg" && !isJpg) || (m[1] === "application/pdf" && !isPdf)) throw bad(400, "This file is not what its type says it is.");
  if (isLetterhead && isPdf) { // it must be a PDF the quotation can draw
    try { const { PDFDocument } = await import("pdf-lib"); const d = await PDFDocument.load(buf, { ignoreEncryption: false }); if (!d.getPageCount()) throw new Error("no pages"); }
    catch { throw bad(400, "This PDF could not be read (it may be password-protected or damaged). Export the letterhead again, or upload it as a PNG / JPG."); }
  }
  await mysqlPool.query(
    "INSERT INTO quotation_assets (companyGuid, kind, mime, data, updatedBy) VALUES (?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE mime = VALUES(mime), data = VALUES(data), updatedBy = VALUES(updatedBy)",
    [companyGuid, kind, m[1], buf, by]);
  if (isLetterhead) { // where the body text may start / stop: measured from the letterhead itself (the Admin can change the two numbers)
    const mg = await detectLetterheadMargins(buf, m[1]);
    await mysqlPool.query(
      `INSERT INTO quotation_settings (companyGuid, letterheadTop, letterheadBottom, updatedBy) VALUES (?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE letterheadTop = VALUES(letterheadTop), letterheadBottom = VALUES(letterheadBottom)`,
      [companyGuid, mg?.top ?? null, mg?.bottom ?? null, by]);
    // the same letterhead as one picture, for documents that are HTML pages (the Warranty certificate); the PDF itself stays the master
    const png = m[1] === "application/pdf" ? await renderLetterheadPng(buf, m[1]) : null;
    if (png) await mysqlPool.query("INSERT INTO quotation_assets (companyGuid, kind, mime, data, updatedBy) VALUES (?, 'letterheadImg', 'image/png', ?, ?) ON DUPLICATE KEY UPDATE mime = VALUES(mime), data = VALUES(data), updatedBy = VALUES(updatedBy)", [companyGuid, png, by]);
    else await mysqlPool.query("DELETE FROM quotation_assets WHERE companyGuid = ? AND kind = 'letterheadImg'", [companyGuid]);
    return { margins: mg };
  }
  return {};
}

export async function deleteAsset(companyGuid, kind) {
  await ensureQuotationTables();
  if (!ASSET_KINDS.includes(kind)) throw bad(400, "Unknown image type.");
  await mysqlPool.query("DELETE FROM quotation_assets WHERE companyGuid = ? AND kind = ?", [companyGuid, kind]);
  if (kind === "letterhead") {
    await mysqlPool.query("DELETE FROM quotation_assets WHERE companyGuid = ? AND kind = 'letterheadImg'", [companyGuid]);
    await mysqlPool.query("UPDATE quotation_settings SET letterheadTop = NULL, letterheadBottom = NULL WHERE companyGuid = ?", [companyGuid]);
  }
}

/** Everything buildQuotationPdf draws: header / footer / signature / stamp, and the full letterhead with its two margins. */
export async function loadPdfAssets(companyGuid) {
  const assets = {};
  for (const kind of ASSET_KINDS) assets[kind] = await getAsset(companyGuid, kind);
  // a Header / Footer picture uploaded in Quotations > Settings is the quotation's OWN letterhead and wins over the company letterhead
  if (assets.header || assets.footer) assets.letterhead = null;
  if (assets.letterhead) {
    const st = await getSettings(companyGuid);
    assets.margins = { top: st.letterheadTop, bottom: st.letterheadBottom };
  }
  return assets;
}

export async function getAsset(companyGuid, kind) {
  await ensureQuotationTables();
  const [[row]] = await mysqlPool.query("SELECT mime, data FROM quotation_assets WHERE companyGuid = ? AND kind = ?", [companyGuid, kind]);
  return row ? { mime: row.mime, data: row.data } : null;
}

// ---------------------------------------------------------------- numbering
/** PREFIX/26-27/2511/1156 = prefix of the company, financial year (short), day+month and hour+minute (India time) of the moment it is made. */
function numberParts(dateLike) {
  const now = new Date();
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(now).map((p) => [p.type, p.value]));
  const fy = financialYear(dateLike || now); // "2026-27"
  return { fy: `${fy.slice(2, 4)}-${fy.slice(-2)}`, ddmm: `${parts.day}${parts.month}`, hh: Number(parts.hour) % 24, mm: Number(parts.minute) };
}

async function buildNumber(q, companyGuid, dateLike) {
  const [[s]] = await q.query("SELECT numberPrefix FROM quotation_settings WHERE companyGuid = ?", [companyGuid]);
  const { fy, ddmm, hh, mm } = numberParts(dateLike);
  const base = `${s?.numberPrefix || "QTN"}/${fy}/${ddmm}/`;
  let t = hh * 60 + mm;
  // two made in the same minute: the second gets the next minute
  for (let i = 0; i < 1440; i++, t++) {
    const no = `${base}${String(Math.floor(t / 60) % 24).padStart(2, "0")}${String(t % 60).padStart(2, "0")}`;
    const [[x]] = await q.query("SELECT 1 AS used FROM quotations WHERE companyGuid = ? AND quotationNo = ? LIMIT 1", [companyGuid, no]);
    if (!x) return no;
  }
  return `${base}${String(hh).padStart(2, "0")}${String(mm).padStart(2, "0")}`;
}

/** The number a quotation made now gets (not reserved). */
export async function suggestNumber(companyGuid, dateLike) {
  await ensureQuotationTables();
  return buildNumber(mysqlPool, companyGuid, dateLike);
}

async function takeNumber(conn, companyGuid, dateLike) {
  return buildNumber(conn, companyGuid, dateLike);
}

// ---------------------------------------------------------------- the quotations
const clean = (v, max) => String(v ?? "").trim().slice(0, max);
const normName = (v) => String(v || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** For layout "custom": the format chosen on the Formats tab, copied into the quotation so later changes to the format never alter it. */
async function resolveFormat(companyGuid, input) {
  if (input.layout !== "custom") return null;
  const f = await getFormat(companyGuid, input.formatGuid);
  if (f) return { formatGuid: f.guid, formatName: f.name, format: f.config };
  if (input.format && typeof input.format === "object") return { formatGuid: String(input.formatGuid || ""), formatName: clean(input.formatName, 80), format: normalizeConfig(input.format) }; // its format was deleted: keep the copy
  throw bad(400, "Choose a format.");
}

function normalize(input, fmt) {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(input.quotationDate || "")) ? input.quotationDate : null;
  if (!date) throw bad(400, "Date is required.");
  const layout = LAYOUTS.includes(input.layout) ? input.layout : "letter";
  const gstMode = GST_MODES.includes(input.gstMode) ? input.gstMode : "exclusive";
  // prices can be left out of a quotation (only a tax invoice style one always has them)
  const showPrice = layout === "invoice" || fmt?.format?.itemsStyle === "invoice" ? true : !(input.showPrice === false || input.showPrice === 0 || input.showPrice === "0" || input.showPrice === "false");
  const items = (Array.isArray(input.items) ? input.items : []).map((it) => ({
    name: clean(it.name, 300), spec: (Array.isArray(it.spec) ? it.spec : String(it.spec || "").split("\n")).map((l) => clean(l, 400)).filter(Boolean).slice(0, 60),
    hsn: clean(it.hsn, 20), unit: clean(it.unit, 12) || "Nos.", qty: Number(it.qty), rate: showPrice ? Number(it.rate) : Number(it.rate) || 0, gstPct: showPrice ? Number(it.gstPct) : Number(it.gstPct) || 0,
  }));
  if (!items.length) throw bad(400, "Add at least one item.");
  items.forEach((it, i) => {
    if (!it.name) throw bad(400, `Item ${i + 1}: the name is required.`);
    if (!(it.qty > 0) || !Number.isFinite(it.qty)) throw bad(400, `Item ${i + 1}: the quantity must be more than 0.`);
    if (!(it.rate >= 0) || !Number.isFinite(it.rate)) throw bad(400, `Item ${i + 1}: the rate must be 0 or more.`);
    if (!(it.gstPct >= 0 && it.gstPct <= 40)) throw bad(400, `Item ${i + 1}: GST must be from 0 to 40.`);
  });
  if (items.length > 40) throw bad(400, "At most 40 items.");
  // extra sections of any kind (a heading and free text), shown after the items: anything this quotation needs beyond the standard parts
  const accent = /^#[0-9a-fA-F]{6}$/.test(String(input.accent || "")) ? String(input.accent).toLowerCase() : DEFAULT_ACCENT;
  const extras = (Array.isArray(input.extras) ? input.extras : []).map((e) => ({ title: clean(e.title, 120), text: String(e.text ?? "").replace(/\r/g, "").trim().slice(0, 4000) })).filter((e) => e.text || e.title).slice(0, 15);
  const terms = (Array.isArray(input.terms) ? input.terms : []).map((t) => ({ title: clean(t.title, 80), text: clean(t.text, 1200) })).filter((t) => t.text).slice(0, 30);
  const buyerName = clean(input.buyerName, 255);
  if (!buyerName) throw bad(400, "The buyer (To) is required.");
  return {
    date, layout, gstMode, showPrice, accent, formatGuid: fmt?.formatGuid || "", formatName: fmt?.formatName || "", format: fmt?.format || null, extras, items, terms, buyerName, buyerAddress: clean(input.buyerAddress, 1500), shipTo: clean(input.shipTo, 1500), buyerGstin: clean(input.buyerGstin, 40),
    subject: clean(input.subject, 500), reference: clean(input.reference, 255), intro: clean(input.intro, 3000), closing: clean(input.closing, 2000),
    signatoryName: clean(input.signatoryName, 120), signatoryTitle: clean(input.signatoryTitle, 120), quotationNo: clean(input.quotationNo, 80),
  };
}

/** One buyer + one reference must not be quoted by two different companies of this IMS (that would be two "competing" quotations for one tender). */
async function assertNoOtherFirmQuoted(companyGuid, buyerName, reference, exceptGuid) {
  if (!reference) return;
  const [rows] = await mysqlPool.query(
    "SELECT guid, companyGuid, buyerName FROM quotations WHERE isDeleted = 0 AND companyGuid <> ? AND reference = ? AND guid <> ?", [companyGuid, reference, exceptGuid || ""]);
  if (rows.some((r) => normName(r.buyerName) === normName(buyerName))) {
    throw bad(409, "Another company of this system has already quoted this buyer for this reference. Only one firm may quote one tender, so this quotation was not saved.");
  }
}

export function totalsOf(q) {
  return computeQuotation(q.items, q.gstMode);
}

export function rowToQuotation(r) {
  const stored = JSON.parse(r.itemsJson || "[]");
  const items = Array.isArray(stored) ? stored : stored.items || [];
  const q = {
    accent: Array.isArray(stored) ? DEFAULT_ACCENT : stored.accent || DEFAULT_ACCENT,
    formatGuid: Array.isArray(stored) ? "" : stored.formatGuid || "", formatName: Array.isArray(stored) ? "" : stored.formatName || "", format: Array.isArray(stored) ? null : stored.format || null,
    extras: Array.isArray(stored) ? [] : stored.extras || [], showPrice: Array.isArray(stored) ? true : stored.showPrice !== false,
    guid: r.guid, companyGuid: r.companyGuid, quotationNo: r.quotationNo, quotationDate: typeof r.quotationDate === "string" ? r.quotationDate : r.quotationDate.toISOString().slice(0, 10),
    layout: r.layout, gstMode: r.gstMode, buyerName: r.buyerName || "", buyerAddress: r.buyerAddress || "", shipTo: r.shipTo || "", buyerGstin: r.buyerGstin || "",
    subject: r.subject || "", reference: r.reference || "", intro: r.intro || "", items, terms: JSON.parse(r.termsJson || "[]"), closing: r.closing || "",
    signatoryName: r.signatoryName || "", signatoryTitle: r.signatoryTitle || "", grandTotal: Number(r.grandTotal), createdBy: r.createdBy, createdAt: r.createdAt, updatedAt: r.updatedAt,
  };
  return q;
}

const COLS = "guid, companyGuid, quotationNo, DATE_FORMAT(quotationDate, '%Y-%m-%d') AS quotationDate, layout, gstMode, buyerName, buyerAddress, shipTo, buyerGstin, subject, reference, intro, itemsJson, termsJson, closing, signatoryName, signatoryTitle, grandTotal, createdBy, createdAt, updatedAt";

export async function listQuotations(companyGuid, { q, from, to } = {}) {
  await ensureQuotationTables();
  const where = ["isDeleted = 0", "companyGuid = ?"];
  const params = [companyGuid];
  if (q) { const like = `%${String(q).replace(/[\\%_]/g, (c) => `\\${c}`)}%`; where.push("(quotationNo LIKE ? OR buyerName LIKE ? OR subject LIKE ? OR reference LIKE ?)"); params.push(like, like, like, like); }
  if (/^\d{4}-\d{2}-\d{2}$/.test(from || "")) { where.push("quotationDate >= ?"); params.push(from); }
  if (/^\d{4}-\d{2}-\d{2}$/.test(to || "")) { where.push("quotationDate <= ?"); params.push(to); }
  const [rows] = await mysqlPool.query(
    `SELECT guid, quotationNo, DATE_FORMAT(quotationDate, '%Y-%m-%d') AS quotationDate, buyerName, subject, reference, grandTotal, createdBy, layout FROM quotations WHERE ${where.join(" AND ")} ORDER BY quotationDate DESC, createdAt DESC LIMIT 1000`, params);
  return rows.map((r) => ({ ...r, grandTotal: Number(r.grandTotal) }));
}

export async function getQuotation(companyGuid, guid) {
  await ensureQuotationTables();
  const [[r]] = await mysqlPool.query(`SELECT ${COLS} FROM quotations WHERE guid = ? AND companyGuid = ? AND isDeleted = 0`, [guid, companyGuid]);
  if (!r) throw bad(404, "Quotation not found.");
  return rowToQuotation(r);
}

export async function createQuotation(companyGuid, input, by) {
  await ensureQuotationTables();
  const n = normalize(input, await resolveFormat(companyGuid, input));
  await assertNoOtherFirmQuoted(companyGuid, n.buyerName, n.reference, null);
  const guid = randomUUID();
  const grand = computeQuotation(n.items, n.gstMode).totals.grand;
  const conn = await mysqlPool.getConnection();
  try {
    await conn.beginTransaction();
    const [[s]] = await conn.query("SELECT signatoryName, signatoryTitle FROM quotation_settings WHERE companyGuid = ?", [companyGuid]);
    let no = n.quotationNo;
    if (!no) no = await takeNumber(conn, companyGuid, n.date);
    await conn.query(
      `INSERT INTO quotations (guid, companyGuid, quotationNo, quotationDate, layout, gstMode, buyerName, buyerAddress, shipTo, buyerGstin, subject, reference, intro, itemsJson, termsJson, closing,
         signatoryName, signatoryTitle, grandTotal, createdBy) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [guid, companyGuid, no, n.date, n.layout, n.gstMode, n.buyerName, n.buyerAddress, n.shipTo, n.buyerGstin, n.subject, n.reference, n.intro, JSON.stringify({ items: n.items, extras: n.extras, showPrice: n.showPrice, accent: n.accent, formatGuid: n.formatGuid, formatName: n.formatName, format: n.format }), JSON.stringify(n.terms), n.closing,
        n.signatoryName || s?.signatoryName || "", n.signatoryTitle || s?.signatoryTitle || "", grand, by]);
    await conn.commit();
    return { guid, quotationNo: no };
  } catch (err) {
    await conn.rollback();
    if (err.code === "ER_DUP_ENTRY") throw bad(409, "This quotation number is already used. Clear it to get the next number automatically.");
    throw err;
  } finally {
    conn.release();
  }
}

export async function updateQuotation(companyGuid, guid, input) {
  await ensureQuotationTables();
  const cur = await getQuotation(companyGuid, guid);
  const inp = { ...input, quotationNo: input.quotationNo || cur.quotationNo };
  const n = normalize(inp, await resolveFormat(companyGuid, inp));
  await assertNoOtherFirmQuoted(companyGuid, n.buyerName, n.reference, guid);
  const grand = computeQuotation(n.items, n.gstMode).totals.grand;
  try {
    await mysqlPool.query(
      `UPDATE quotations SET quotationNo = ?, quotationDate = ?, layout = ?, gstMode = ?, buyerName = ?, buyerAddress = ?, shipTo = ?, buyerGstin = ?, subject = ?, reference = ?, intro = ?,
         itemsJson = ?, termsJson = ?, closing = ?, signatoryName = ?, signatoryTitle = ?, grandTotal = ? WHERE guid = ? AND companyGuid = ?`,
      [n.quotationNo, n.date, n.layout, n.gstMode, n.buyerName, n.buyerAddress, n.shipTo, n.buyerGstin, n.subject, n.reference, n.intro, JSON.stringify({ items: n.items, extras: n.extras, showPrice: n.showPrice, accent: n.accent, formatGuid: n.formatGuid, formatName: n.formatName, format: n.format }), JSON.stringify(n.terms), n.closing,
        n.signatoryName, n.signatoryTitle, grand, guid, companyGuid]);
  } catch (err) {
    if (err.code === "ER_DUP_ENTRY") throw bad(409, "This quotation number is already used by another quotation.");
    throw err;
  }
  return { guid, quotationNo: n.quotationNo };
}

export async function deleteQuotation(companyGuid, guid) {
  await ensureQuotationTables();
  const [res] = await mysqlPool.query("UPDATE quotations SET isDeleted = 1 WHERE guid = ? AND companyGuid = ? AND isDeleted = 0", [guid, companyGuid]);
  if (!res.affectedRows) throw bad(404, "Quotation not found.");
}

/** Turns the plain { status, message } errors of this module into the ApiError the route wrapper answers with. */
export function toApiError(err) {
  return err && err.status ? new ApiError(err.status, err.message) : err;
}

export async function duplicateQuotation(companyGuid, guid, by) {
  const q = await getQuotation(companyGuid, guid);
  return createQuotation(companyGuid, { ...q, quotationNo: "", quotationDate: new Date().toISOString().slice(0, 10), reference: "" }, by);
}
