import { randomUUID } from "node:crypto";
import { mysqlPool } from "./db";
import { getSetting, putSetting } from "./appSettings";

// Format master: formats a user designs on the Quotations > Formats tab (no code). A quotation that uses one keeps a COPY of the format
// as it was when the quotation was saved, so editing or deleting a format later never changes quotations that were already made.

export const COLUMN_KEYS = ["sn", "name", "spec", "hsn", "qty", "rate", "gst", "total"];
export const COLUMN_LABELS = { sn: "S.N.", name: "Item Description", spec: "Specification", hsn: "HSN/SAC", qty: "Qty.", rate: "Unit Rate (without taxes)", gst: "GST (in %)", total: "Total (with taxes)" };
export const ITEM_STYLES = ["table", "spec", "text", "invoice"]; // table = one table with chosen columns | spec = Particulars / Specification table (+ price box) | text = no table | invoice = tax invoice goods table (HSN, CGST / SGST) with tax summary
export const TO_STYLES = ["letter", "boxes"]; // letter = To, ... | boxes = Quotation to / Shipped to boxes
export const SECTIONS = ["extras", "terms"]; // order of the sections after the items (leave one out to hide it)

const bad = (status, message) => Object.assign(new Error(message), { status });
const clean = (v, n) => String(v ?? "").replace(/[\u0000-\u001F]/g, " ").trim().slice(0, n);
const bool = (v, d) => (v === undefined || v === null ? d : !(v === false || v === 0 || v === "0" || v === "false"));

export const DEFAULT_CONFIG = {
  toStyle: "letter", showSubject: true, showReference: true, showIntro: true,
  itemsStyle: "table", itemsHeading: "Price Quotation", columns: ["sn", "name", "qty", "rate", "gst", "total"], priceBox: true, showGrandTotal: true, showWords: true,
  sections: ["extras", "terms"], termsHeading: "Terms & Conditions",
};

// The four standard formats. They are copied into the Formats tab the first time it is opened, where they can be edited or deleted like any other.
export const STANDARD_FORMATS = [
  { name: "Letter (item table)", config: { ...DEFAULT_CONFIG, itemsHeading: "A. Price Quotation", columns: ["name", "qty", "rate", "gst", "total"], termsHeading: "B. Terms & Conditions" } },
  { name: "Specification table (Particulars / Specification)", config: { ...DEFAULT_CONFIG, itemsStyle: "spec", itemsHeading: "Particulars & Specification", priceBox: true } },
  { name: "Plain letter (no table, text only)", config: { ...DEFAULT_CONFIG, itemsStyle: "text", itemsHeading: "Details" } },
  { name: "Tax invoice (HSN, CGST / SGST)", config: { ...DEFAULT_CONFIG, toStyle: "boxes", itemsStyle: "invoice", itemsHeading: "Goods", showIntro: false } },
];

export function normalizeConfig(input = {}) {
  const c = input && typeof input === "object" ? input : {};
  const columns = COLUMN_KEYS.filter((k) => Array.isArray(c.columns) && c.columns.includes(k)); // always in the canonical order
  const sections = [];
  for (const s of Array.isArray(c.sections) ? c.sections : DEFAULT_CONFIG.sections) if (SECTIONS.includes(s) && !sections.includes(s)) sections.push(s);
  const itemsStyle = ITEM_STYLES.includes(c.itemsStyle) ? c.itemsStyle : "table";
  if (itemsStyle === "table" && !columns.includes("name")) columns.unshift("name"); // an item table without the item name makes no sense
  return {
    toStyle: TO_STYLES.includes(c.toStyle) ? c.toStyle : "letter",
    showSubject: bool(c.showSubject, true), showReference: bool(c.showReference, true), showIntro: bool(c.showIntro, true),
    itemsStyle, itemsHeading: clean(c.itemsHeading, 80), columns: columns.length ? columns : DEFAULT_CONFIG.columns,
    priceBox: bool(c.priceBox, true), showGrandTotal: bool(c.showGrandTotal, true), showWords: bool(c.showWords, true),
    sections, termsHeading: clean(c.termsHeading, 80),
  };
}

let ready = false;
async function ensure() {
  if (ready) return;
  await mysqlPool.query(`
    CREATE TABLE IF NOT EXISTS quotation_formats (
      guid CHAR(36) NOT NULL PRIMARY KEY, companyGuid CHAR(36) NOT NULL, name VARCHAR(80) NOT NULL, configJson TEXT NOT NULL,
      createdBy VARCHAR(100) NULL, createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP, updatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      isDeleted TINYINT(1) NOT NULL DEFAULT 0, INDEX idx_qf_company (companyGuid, isDeleted)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  ready = true;
}

const row = (r) => ({ guid: r.guid, name: r.name, config: normalizeConfig(JSON.parse(r.configJson || "{}")), createdBy: r.createdBy, updatedAt: r.updatedAt });

/** Adds the standard formats that are missing (by name). */
export async function restoreStandardFormats(companyGuid, by) {
  await ensure();
  const [have] = await mysqlPool.query("SELECT LOWER(name) AS n FROM quotation_formats WHERE companyGuid = ? AND isDeleted = 0", [companyGuid]);
  const names = new Set(have.map((r) => r.n));
  for (const s of STANDARD_FORMATS) {
    if (names.has(s.name.toLowerCase())) continue;
    await mysqlPool.query("INSERT INTO quotation_formats (guid, companyGuid, name, configJson, createdBy) VALUES (?, ?, ?, ?, ?)", [randomUUID(), companyGuid, s.name, JSON.stringify(normalizeConfig(s.config)), by || "system"]);
  }
}

export async function listFormats(companyGuid) {
  await ensure();
  const key = `quotation_formats_seeded_${companyGuid}`;
  if (!(await getSetting(key, ""))) { // first time: the standard formats appear here (once; deleting them later does not bring them back by itself)
    await restoreStandardFormats(companyGuid, "system");
    await putSetting(key, "1", { label: "Standard quotation formats added to the Formats tab", by: "system" });
  }
  const [rows] = await mysqlPool.query("SELECT guid, name, configJson, createdBy, updatedAt FROM quotation_formats WHERE companyGuid = ? AND isDeleted = 0 ORDER BY name", [companyGuid]);
  return rows.map(row);
}

export async function getFormat(companyGuid, guid) {
  await ensure();
  const [[r]] = await mysqlPool.query("SELECT guid, name, configJson, createdBy, updatedAt FROM quotation_formats WHERE guid = ? AND companyGuid = ? AND isDeleted = 0", [String(guid || ""), companyGuid]);
  return r ? row(r) : null;
}

function validName(name) {
  const n = clean(name, 80);
  if (!n) throw bad(400, "Give the format a name.");
  return n;
}

export async function createFormat(companyGuid, { name, config }, by) {
  await ensure();
  const n = validName(name);
  const [[dup]] = await mysqlPool.query("SELECT guid FROM quotation_formats WHERE companyGuid = ? AND isDeleted = 0 AND LOWER(name) = LOWER(?)", [companyGuid, n]);
  if (dup) throw bad(409, "A format with this name already exists.");
  const guid = randomUUID();
  await mysqlPool.query("INSERT INTO quotation_formats (guid, companyGuid, name, configJson, createdBy) VALUES (?, ?, ?, ?, ?)", [guid, companyGuid, n, JSON.stringify(normalizeConfig(config)), by]);
  return getFormat(companyGuid, guid);
}

export async function updateFormat(companyGuid, guid, { name, config }) {
  await ensure();
  const n = validName(name);
  const [[dup]] = await mysqlPool.query("SELECT guid FROM quotation_formats WHERE companyGuid = ? AND isDeleted = 0 AND LOWER(name) = LOWER(?) AND guid <> ?", [companyGuid, n, guid]);
  if (dup) throw bad(409, "A format with this name already exists.");
  const [res] = await mysqlPool.query("UPDATE quotation_formats SET name = ?, configJson = ? WHERE guid = ? AND companyGuid = ? AND isDeleted = 0", [n, JSON.stringify(normalizeConfig(config)), guid, companyGuid]);
  if (!res.affectedRows) throw bad(404, "Format not found.");
  return getFormat(companyGuid, guid);
}

export async function deleteFormat(companyGuid, guid) {
  await ensure();
  const [res] = await mysqlPool.query("UPDATE quotation_formats SET isDeleted = 1 WHERE guid = ? AND companyGuid = ? AND isDeleted = 0", [guid, companyGuid]);
  if (!res.affectedRows) throw bad(404, "Format not found.");
}

/** Made-up quotation used to preview a format on the Formats tab (nothing is saved). */
export function sampleQuotation(config, { accent, showPrice = true } = {}) {
  return {
    guid: "sample", quotationNo: "SAMPLE/2026-27/1", quotationDate: new Date().toISOString().slice(0, 10), layout: "custom", format: normalizeConfig(config), gstMode: "exclusive",
    showPrice, accent: accent || "#2563a8", buyerName: "Sample Government Office", buyerAddress: "Civil Lines\nNew Delhi - 110054", shipTo: "", buyerGstin: "07AAAAA0000A1Z5",
    subject: "Quotation for supply of computer systems", reference: "Tender No. SAMPLE/123", intro: "With reference to the above, we are pleased to submit our quotation as below.",
    items: [
      { name: "All-in-One Desktop System - Model X", spec: ["Processor - Intel Core i7", "RAM - 16 GB DDR5", "Storage - 512 GB SSD", "Warranty - 3 years"], hsn: "84715000", unit: "Nos.", qty: 2, rate: 62000, gstPct: 18 },
      { name: "Wireless Keyboard and Mouse", spec: ["2.4 GHz wireless"], hsn: "84716060", unit: "Nos.", qty: 2, rate: 1200, gstPct: 18 },
    ],
    extras: [{ title: "Installation", text: "Installation and configuration at the delivery location is included." }],
    terms: [{ title: "Delivery", text: "Within 7 days from the date of the Purchase Order." }, { title: "Payment", text: "Within 15 days after delivery." }],
    closing: "We hope the above is in line with your requirement and look forward to your order.", signatoryName: "Authorized Person", signatoryTitle: "Authorized Signatory",
  };
}
