import { mysqlPool } from "./db";
import { ApiError } from "./auth";
import { safeStr } from "./helpers";

// Installer Master: the technicians who do installations (state, city, name, address, phone, pincode, department, fees).
// An admin can add extra columns (text / number / date / dropdown); each installer keeps the values of those columns in
// `customValues`, keyed by the column's guid so renaming a column never loses its data. Self-migrating, like lib/oemMasterMigration.js.
let ensured = false;
export async function ensureInstallerTables() {
  if (ensured) return;
  await mysqlPool.query(`
    CREATE TABLE IF NOT EXISTS installer_master (
      guid CHAR(36) NOT NULL PRIMARY KEY,
      companyGuid CHAR(36) NOT NULL,
      state VARCHAR(100) NULL,
      city VARCHAR(100) NULL,
      name VARCHAR(255) NOT NULL,
      companyName VARCHAR(255) NULL,
      address TEXT NULL,
      phone VARCHAR(20) NULL,
      pincode VARCHAR(10) NULL,
      department VARCHAR(150) NULL,
      fees DECIMAL(12,2) NULL,
      assignments JSON NULL,
      customValues JSON NULL,
      isActive TINYINT(1) NOT NULL DEFAULT 1,
      createdAt DATETIME DEFAULT CURRENT_TIMESTAMP,
      updatedAt DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_installer_company (companyGuid)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  await mysqlPool.query(`
    CREATE TABLE IF NOT EXISTS installer_columns (
      guid CHAR(36) NOT NULL PRIMARY KEY,
      companyGuid CHAR(36) NOT NULL,
      label VARCHAR(100) NOT NULL,
      type ENUM('text','number','date','dropdown') NOT NULL DEFAULT 'text',
      options JSON NULL,
      displayOrder INT NOT NULL DEFAULT 0,
      isActive TINYINT(1) NOT NULL DEFAULT 1,
      createdAt DATETIME DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_installer_cols_company (companyGuid)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  // a table made before the Company name column existed gets it added once
  const [found] = await mysqlPool.query("SHOW COLUMNS FROM installer_master LIKE 'companyName'");
  if (!found.length) await mysqlPool.query("ALTER TABLE installer_master ADD COLUMN companyName VARCHAR(255) NULL AFTER name");
  // a table made before the Department & Fees list existed: add the column, and turn the single department / fees into the first entry
  const [hasAssign] = await mysqlPool.query("SHOW COLUMNS FROM installer_master LIKE 'assignments'");
  if (!hasAssign.length) await mysqlPool.query("ALTER TABLE installer_master ADD COLUMN assignments JSON NULL AFTER fees");
  await mysqlPool.query(
    `UPDATE installer_master SET assignments = JSON_ARRAY(JSON_OBJECT('department', COALESCE(department, ''), 'fees', fees, 'date', NULL))
     WHERE assignments IS NULL AND (department IS NOT NULL OR fees IS NOT NULL)`
  );
  ensured = true;
}

const parseJson = (v, fallback) => {
  if (v === null || v === undefined) return fallback;
  if (typeof v !== "string") return v;
  try { return JSON.parse(v); } catch { return fallback; }
};

export async function getInstallerColumns(companyGuid) {
  const [rows] = await mysqlPool.query(
    "SELECT guid, label, type, options, displayOrder FROM installer_columns WHERE companyGuid = ? AND isActive = 1 ORDER BY displayOrder ASC, createdAt ASC",
    [companyGuid]
  );
  return rows.map((c) => ({ ...c, options: parseJson(c.options, []) }));
}

export const COLUMN_TYPES = ["text", "number", "date", "dropdown"];
export const cleanOptions = (o) => [...new Set((Array.isArray(o) ? o : String(o || "").split(",")).map((x) => String(x).trim().slice(0, 100)).filter(Boolean))].slice(0, 50);

// Keeps only the values of real columns and coerces each to its column's type; a bad value is dropped instead of stored.
function cleanCustomValues(input, columns) {
  const src = input && typeof input === "object" && !Array.isArray(input) ? input : {};
  const out = {};
  for (const c of columns) {
    const raw = src[c.guid];
    if (raw === undefined || raw === null || String(raw).trim() === "") continue;
    const v = String(raw).trim();
    if (c.type === "number") { if (Number.isFinite(Number(v))) out[c.guid] = Number(v); }
    else if (c.type === "date") { if (/^\d{4}-\d{2}-\d{2}$/.test(v)) out[c.guid] = v; }
    else if (c.type === "dropdown") { if ((c.options || []).includes(v)) out[c.guid] = v; }
    else out[c.guid] = v.slice(0, 500);
  }
  return out;
}

// The "Department & Fees" list of one technician: the same person can work in several departments, each with its own fees (or the
// same department with a new fees later), so one technician stays ONE row. Each entry: department, fees, optional "since" date.
// A body that still sends a single department / fees (older client) becomes a one-entry list.
function cleanAssignments(input, body) {
  let list = Array.isArray(input) ? input : null;
  if (!list) list = [{ department: body.department, fees: body.fees }];
  if (list.length > 30) throw new ApiError(400, "At most 30 department & fees entries are allowed.");
  const out = [];
  for (const a of list) {
    const department = safeStr(a?.department, "").slice(0, 150);
    let fees = null;
    if (a?.fees !== undefined && a?.fees !== null && String(a.fees).trim() !== "") {
      fees = Number(a.fees);
      if (!Number.isFinite(fees) || fees < 0) throw new ApiError(400, "Fees must be a number, 0 or more.");
      fees = Math.round(fees * 100) / 100;
    }
    const date = /^\d{4}-\d{2}-\d{2}$/.test(String(a?.date || "")) ? a.date : null;
    // items this department & fees line is for: serialized or non-serialized, each with a quantity
    const items = [];
    for (const it of Array.isArray(a?.items) ? a.items.slice(0, 50) : []) {
      const itemName = safeStr(it?.itemName, "").slice(0, 255);
      if (!itemName) continue;
      const qty = Math.max(1, Math.min(100000, Math.round(Number(it?.qty) || 1)));
      items.push({ itemId: safeStr(it?.itemId, "").slice(0, 60) || null, itemName, serialized: !!it?.serialized, qty });
    }
    if (!department && fees === null && !items.length) continue; // an empty line is ignored
    out.push({ department, fees, date, items });
  }
  return out;
}

// Checks and tidies an installer form body.
export function cleanInstaller(body, columns) {
  const name = safeStr(body.name, "");
  if (!name) throw new ApiError(400, "Name of the technician is required.");
  const phone = safeStr(body.phone, "").replace(/\D/g, "").slice(-10);
  if (phone && phone.length !== 10) throw new ApiError(400, "Phone number must be 10 digits.");
  const pincode = safeStr(body.pincode, "").replace(/\D/g, "");
  if (pincode && pincode.length !== 6) throw new ApiError(400, "Pincode must be 6 digits.");
  const assignments = cleanAssignments(body.assignments, body);
  return {
    state: safeStr(body.state, "").slice(0, 100) || null,
    city: safeStr(body.city, "").slice(0, 100) || null,
    name: name.slice(0, 250),
    companyName: safeStr(body.companyName, "").slice(0, 250) || null, // optional: blank when the technician has no company
    address: safeStr(body.address, "").slice(0, 1000) || null,
    phone: phone || null,
    pincode: pincode || null,
    // department / fees columns keep a plain summary (all departments, the latest fees) for search and old reports
    department: [...new Set(assignments.map((a) => a.department).filter(Boolean))].join(", ").slice(0, 150) || null,
    fees: assignments.length ? assignments[assignments.length - 1].fees : null,
    assignments: JSON.stringify(assignments),
    customValues: JSON.stringify(cleanCustomValues(body.customValues, columns)),
  };
}

export const withValues = (r) => {
  const fees = r.fees === null || r.fees === undefined ? null : Number(r.fees);
  let assignments = parseJson(r.assignments, null);
  // a row without the list yet shows its single department / fees as the first entry
  if (!Array.isArray(assignments)) assignments = r.department || fees !== null ? [{ department: r.department || "", fees, date: null, items: [] }] : [];
  else assignments = assignments.map((a) => ({ ...a, items: Array.isArray(a.items) ? a.items : [] }));
  return { ...r, fees, assignments, customValues: parseJson(r.customValues, {}) };
};

// The same technician must not be added twice. A phone number identifies a person, so the same phone is a duplicate; with no phone,
// the same name + pincode (or name + city) is. `exceptGuid` skips the installer being edited.
export async function assertNotDuplicate(companyGuid, d, exceptGuid = null) {
  const params = [companyGuid];
  let where = "companyGuid = ? AND isActive = 1";
  if (exceptGuid) { where += " AND guid <> ?"; params.push(exceptGuid); }
  if (d.phone) {
    const [rows] = await mysqlPool.query(`SELECT name, city FROM installer_master WHERE ${where} AND phone = ? LIMIT 1`, [...params, d.phone]);
    if (rows.length) throw new ApiError(409, `This phone number is already saved for ${rows[0].name}${rows[0].city ? ` (${rows[0].city})` : ""}.`);
    return;
  }
  const [rows] = await mysqlPool.query(
    `SELECT name FROM installer_master WHERE ${where} AND LOWER(name) = LOWER(?) AND (COALESCE(pincode,'') = COALESCE(?,'') AND COALESCE(LOWER(city),'') = COALESCE(LOWER(?),'')) LIMIT 1`,
    [...params, d.name, d.pincode, d.city]
  );
  if (rows.length) throw new ApiError(409, `${rows[0].name} with the same city and pincode is already saved.`);
}


// ---------------------------------------------------------------------------------------------------------------------------------
// Technicians already typed into installations (Technician Name / Contact) become Installer Master entries by themselves, so the master
// is not filled twice. A technician is the same person when the phone number (last 10 digits) or the name (letters only) matches.
// State, city and pincode are taken from the order the technician worked on (the pincode printed in its address) when it has them.
// ---------------------------------------------------------------------------------------------------------------------------------
const letters = (v) => String(v || "").toLowerCase().replace(/[^a-z0-9]/g, "");
const phone10 = (v) => String(v || "").replace(/\D/g, "").slice(-10);
const pinOf = (text) => { const m = String(text || "").match(/(?<!\d)\d{6}(?!\d)/g); return m ? m[m.length - 1] : ""; };

const INDIAN_STATES = [
  "Andhra Pradesh", "Arunachal Pradesh", "Assam", "Bihar", "Chhattisgarh", "Goa", "Gujarat", "Haryana", "Himachal Pradesh", "Jharkhand",
  "Karnataka", "Kerala", "Madhya Pradesh", "Maharashtra", "Manipur", "Meghalaya", "Mizoram", "Nagaland", "Odisha", "Punjab", "Rajasthan",
  "Sikkim", "Tamil Nadu", "Telangana", "Tripura", "Uttar Pradesh", "Uttarakhand", "West Bengal", "Andaman and Nicobar Islands", "Chandigarh",
  "Dadra and Nagar Haveli and Daman and Diu", "Delhi", "Jammu and Kashmir", "Ladakh", "Lakshadweep", "Puducherry",
];
// The state named in an address text ("... Jaipur, Rajasthan 302001"), "" when none is named. The last one named wins (the state comes at the end).
export function stateOfAddress(text) {
  const t = ` ${String(text || "").toLowerCase().replace(/&/g, "and").replace(/[^a-z ]/g, " ").replace(/\s+/g, " ")} `;
  let best = "", at = -1;
  for (const s of [...INDIAN_STATES, "New Delhi", "Orissa", "Pondicherry", "Uttaranchal"]) {
    const i = t.lastIndexOf(` ${s.toLowerCase()} `);
    if (i > at) { at = i; best = s; }
  }
  if (best === "New Delhi") return "Delhi";
  if (best === "Orissa") return "Odisha";
  if (best === "Pondicherry") return "Puducherry";
  if (best === "Uttaranchal") return "Uttarakhand";
  return best;
}

// The city named in an address: the part just before the state / pincode ("..., Kanpur, Uttar Pradesh 208017" -> "Kanpur"). "" when unsure.
export function cityOfAddress(text, state = "") {
  const parts = String(text || "").split(/[,\n]/).map((x) => x.trim()).filter(Boolean);
  const stateLc = String(state || "").toLowerCase();
  const clean = (x) => x.replace(/(?<!\d)\d{6}(?!\d)/g, " ").replace(new RegExp(stateLc ? stateLc.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") : "$^", "i"), " ").replace(/\bindia\b/i, " ").replace(/[^A-Za-z .'-]/g, " ").replace(/\s+/g, " ").replace(/^[-. ]+|[-. ]+$/g, "").trim();
  for (let i = parts.length - 1; i >= 0; i -= 1) {
    const marker = /(?<!\d)\d{6}(?!\d)/.test(parts[i]) || (stateLc && parts[i].toLowerCase().includes(stateLc)) || /^india$/i.test(parts[i]);
    if (!marker) continue;
    const own = clean(parts[i]);
    if (own.length > 2 && own.split(" ").length <= 3) return own.slice(0, 60);
    for (let k = i - 1; k >= 0; k -= 1) { const c = clean(parts[k]); if (c.length > 2) return c.slice(0, 60); }
    return "";
  }
  return "";
}

// Every installation a technician did or is doing, for this company: one entry per order, matched to the Installer Master row by
// phone (last 10 digits) or name (letters only). Read-only. Returns Map(installerGuid -> jobs[]), newest first.
const OPEN_STATUSES = new Set(["pending", "scheduled", "in progress", ""]);
export async function loadInstallerWork(companyGuid) {
  const [installers] = await mysqlPool.query("SELECT guid, name, phone FROM installer_master WHERE companyGuid = ? AND isActive = 1", [companyGuid]);
  const byPhone = new Map(), byName = new Map();
  for (const i of installers) { const p = phone10(i.phone); if (p.length === 10) byPhone.set(p, i.guid); byName.set(letters(i.name), i.guid); }
  const [rows] = await mysqlPool.query(
    `SELECT ins.technicianName, ins.technicianContact, ins.installationStatus, ins.installationCharges, ins.scheduledDate, ins.installationDate,
            o.guid AS orderGuid, o.orderid, o.customerName, o.consigneeName, o.shippingAddress, o.address, o.buyerAddress, o.status AS orderStatus, o.createdAt
       FROM order_installations ins JOIN orders o ON o.guid = ins.orderGuid
      WHERE ins.companyGuid = ? AND o.isDeleted = 0 AND ins.technicianName IS NOT NULL AND TRIM(ins.technicianName) <> ''
      ORDER BY COALESCE(ins.installationDate, ins.scheduledDate, o.createdAt) DESC`,
    [companyGuid]
  );
  const work = new Map();
  for (const r of rows) {
    const ph = phone10(r.technicianContact);
    const guid = (ph.length === 10 && byPhone.get(ph)) || byName.get(letters(r.technicianName));
    if (!guid) continue;
    const address = String(r.shippingAddress || r.address || r.buyerAddress || "").trim();
    const status = String(r.installationStatus || "Pending");
    const job = {
      orderGuid: r.orderGuid, orderId: r.orderid || "", customer: r.consigneeName || r.customerName || "", address,
      pincode: pinOf(address), state: stateOfAddress(address), city: cityOfAddress(address, stateOfAddress(address)), status,
      scheduledDate: r.scheduledDate || null, installationDate: r.installationDate || null,
      charges: r.installationCharges === null || r.installationCharges === undefined ? null : Number(r.installationCharges),
      cancelled: /cancel/i.test(String(r.orderStatus || "")) || status.toLowerCase() === "cancelled",
    };
    if (!work.has(guid)) work.set(guid, []);
    work.get(guid).push(job);
  }
  return work;
}

// What the list shows for one technician: Working (has an open job), Free (all done) or "No jobs yet", how many jobs, and the states worked in.
export function summarizeWork(jobs = []) {
  const live = jobs.filter((j) => !j.cancelled);
  const open = live.filter((j) => OPEN_STATUSES.has(j.status.toLowerCase()));
  const done = live.filter((j) => j.status.toLowerCase() === "completed");
  const addrs = new Set(live.map((j) => (j.pincode || "") + "|" + letters(j.address).slice(0, 40)).filter((x) => x !== "|"));
  return {
    status: !live.length ? "No jobs yet" : open.length ? "Working" : "Free",
    total: live.length, open: open.length, done: done.length,
    states: [...new Set(live.map((j) => j.state).filter(Boolean))],
    cities: [...new Set(live.map((j) => j.city).filter(Boolean))],
    // the addresses worked at, newest first (the list shows the latest and counts the rest)
    addressList: [...new Set(live.map((j) => j.address).filter(Boolean))].slice(0, 20),
    addresses: addrs.size,
  };
}

export async function syncInstallersFromInstallations(companyGuid) {
  await ensureInstallerTables();
  const [techs] = await mysqlPool.query(
    `SELECT ins.technicianName AS name, ins.technicianContact AS phone, o.shippingAddress, o.address, o.buyerAddress, o.createdAt
     FROM order_installations ins JOIN orders o ON o.guid = ins.orderGuid
     WHERE ins.companyGuid = ? AND ins.technicianName IS NOT NULL AND TRIM(ins.technicianName) <> '' ORDER BY o.createdAt DESC`,
    [companyGuid]
  );
  if (!techs.length) return 0;
  const [existing] = await mysqlPool.query("SELECT name, phone FROM installer_master WHERE companyGuid = ?", [companyGuid]);
  const names = new Set(existing.map((e) => letters(e.name)));
  const phones = new Set(existing.map((e) => phone10(e.phone)).filter(Boolean));
  let added = 0;
  for (const t of techs) {
    const name = String(t.name || "").trim().slice(0, 250);
    const ph = phone10(t.phone);
    if (!name || names.has(letters(name)) || (ph.length === 10 && phones.has(ph))) continue;
    const address = t.shippingAddress || t.address || t.buyerAddress || "";
    await mysqlPool.query(
      "INSERT INTO installer_master (guid, companyGuid, name, phone, pincode, state) VALUES (UUID(), ?, ?, ?, ?, ?)",
      [companyGuid, name, ph.length === 10 ? ph : null, pinOf(address) || null, stateOfAddress(address) || null]
    );
    names.add(letters(name));
    if (ph.length === 10) phones.add(ph);
    added += 1;
  }
  return added;
}

// Installers for an order, best first: the same pincode, then a nearby pincode (same first 3 digits), then the same city, then the same state.
// The order's address text is searched for the pincode and for each installer's city / state.
export async function suggestInstallers(companyGuid, { address = "", pincode = "" } = {}) {
  await ensureInstallerTables();
  const pin = String(pincode || "").replace(/\D/g, "").slice(0, 6) || pinOf(address);
  const text = String(address || "").toLowerCase();
  const [rows] = await mysqlPool.query("SELECT guid, name, companyName, phone, pincode, city, state, department FROM installer_master WHERE isActive = 1 AND companyGuid = ?", [companyGuid]);
  const scored = [];
  for (const r of rows) {
    let score = 0, why = "";
    const rp = String(r.pincode || "");
    if (pin && rp && rp === pin) { score = 100; why = `same pincode ${pin}`; }
    else if (pin && rp && rp.slice(0, 3) === pin.slice(0, 3)) { score = 70; why = `nearby pincode ${rp}`; }
    else if (r.city && text.includes(String(r.city).toLowerCase())) { score = 50; why = `same city ${r.city}`; }
    else if (r.state && text.includes(String(r.state).toLowerCase())) { score = 30; why = `same state ${r.state}`; }
    if (score) scored.push({ guid: r.guid, name: r.name, companyName: r.companyName || "", phone: r.phone || "", pincode: rp, city: r.city || "", state: r.state || "", department: r.department || "", score, why });
  }
  return scored.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name)).slice(0, 6);
}
