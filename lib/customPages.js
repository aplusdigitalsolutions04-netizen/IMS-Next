import { randomUUID } from "crypto";
import { mysqlPool } from "./db";
import { ApiError, isSuperUser } from "./auth";
import { normalizeRole, safeStr } from "./helpers";

// Custom Pages: an Admin designs a simple list-and-form page (a name, fields, who may see / add & edit / delete) without any code.
// The page's design lives in custom_pages; every row people enter lives in custom_page_records as JSON keyed by the field's id, so
// renaming a field never loses its data. Records belong to one company, like the rest of the app. Self-migrating on first use.
let ensured = false;
export async function ensureCustomPageTables() {
  if (ensured) return;
  await mysqlPool.query(`
    CREATE TABLE IF NOT EXISTS custom_pages (
      guid CHAR(36) NOT NULL PRIMARY KEY,
      name VARCHAR(120) NOT NULL,
      slug VARCHAR(140) NOT NULL,
      description VARCHAR(500) NULL,
      fields JSON NOT NULL,
      viewRoles JSON NULL,
      editRoles JSON NULL,
      deleteRoles JSON NULL,
      menuGroup VARCHAR(60) NULL,
      isDeleted TINYINT(1) NOT NULL DEFAULT 0,
      createdBy VARCHAR(128) NULL,
      createdAt DATETIME DEFAULT CURRENT_TIMESTAMP,
      updatedAt DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_custom_pages_slug (slug)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  await mysqlPool.query(`
    CREATE TABLE IF NOT EXISTS custom_page_records (
      guid CHAR(36) NOT NULL PRIMARY KEY,
      pageGuid CHAR(36) NOT NULL,
      companyGuid CHAR(36) NOT NULL,
      data JSON NOT NULL,
      isDeleted TINYINT(1) NOT NULL DEFAULT 0,
      createdBy VARCHAR(128) NULL,
      createdAt DATETIME DEFAULT CURRENT_TIMESTAMP,
      updatedBy VARCHAR(128) NULL,
      updatedAt DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_cpr_page_company (pageGuid, companyGuid, isDeleted)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  // older installs made the table before the menu choice existed
  try { await mysqlPool.query("ALTER TABLE custom_pages ADD COLUMN menuGroup VARCHAR(60) NULL"); } catch (e) { if (e?.code !== "ER_DUP_FIELDNAME") throw e; }
  ensured = true;
}

export const FIELD_TYPES = ["text", "number", "date", "dropdown", "checkbox"];
const parseJson = (v, fallback) => {
  if (v === null || v === undefined) return fallback;
  if (typeof v !== "string") return v;
  try { return JSON.parse(v); } catch { return fallback; }
};

export const isPageAdmin = (user) => isSuperUser(normalizeRole(user.role));

// What this person may do on a page. Admin may do everything. Everyone else needs the page's permissions, which an Admin gives in
// Manage Roles (under the sub-menu the page sits in): cp_<guid> = see, cp_add_<guid> = add and edit, cp_del_<guid> = delete.
// Add/edit and delete also include seeing the page.
export function accessOf(page, user) {
  if (isPageAdmin(user)) return { view: true, edit: true, del: true };
  const perms = Array.isArray(user.permissions) ? user.permissions : [];
  const edit = perms.includes(`cp_add_${page.guid}`), del = perms.includes(`cp_del_${page.guid}`);
  return { view: perms.includes(`cp_${page.guid}`) || edit || del, edit, del };
}

// A page row as the API shows it
export function publicPage(r) {
  return {
    guid: r.guid, name: r.name, slug: r.slug, description: r.description || "", menuGroup: r.menuGroup || "customPages",
    fields: parseJson(r.fields, []),
  };
}

export async function loadPage(guid) {
  await ensureCustomPageTables();
  const [[row]] = await mysqlPool.query("SELECT * FROM custom_pages WHERE guid = ? AND isDeleted = 0", [guid]);
  if (!row) throw new ApiError(404, "Page not found.");
  return publicPage(row);
}

const slugOf = (name) => String(name || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
export async function uniqueSlug(name, exceptGuid = null) {
  const base = slugOf(name) || "page";
  for (let i = 0; i < 50; i += 1) {
    const slug = i === 0 ? base : `${base}-${i + 1}`;
    const [[hit]] = await mysqlPool.query("SELECT guid FROM custom_pages WHERE slug = ? AND guid <> ? LIMIT 1", [slug, exceptGuid || ""]);
    if (!hit) return slug;
  }
  return `${base}-${randomUUID().slice(0, 6)}`;
}


// Checks and tidies the design sent by the admin form. A field keeps its id when it already had one, so its saved data stays attached.
export function cleanPageDesign(body) {
  const name = safeStr(body.name, "").slice(0, 120);
  if (!name) throw new ApiError(400, "Give the page a name.");
  const fieldsIn = Array.isArray(body.fields) ? body.fields : [];
  if (!fieldsIn.length) throw new ApiError(400, "Add at least one field.");
  if (fieldsIn.length > 60) throw new ApiError(400, "At most 60 fields are allowed.");
  const seen = new Set();
  const fields = fieldsIn.map((f) => {
    const label = safeStr(f?.label, "").slice(0, 100);
    if (!label) throw new ApiError(400, "Every field needs a name.");
    if (!FIELD_TYPES.includes(f?.type)) throw new ApiError(400, `"${label}": choose a valid field type.`);
    let id = /^[A-Za-z0-9_-]{4,40}$/.test(String(f?.id || "")) ? String(f.id) : `f${randomUUID().replace(/-/g, "").slice(0, 10)}`;
    while (seen.has(id)) id = `f${randomUUID().replace(/-/g, "").slice(0, 10)}`;
    seen.add(id);
    const options = f.type === "dropdown" ? [...new Set((Array.isArray(f.options) ? f.options : String(f.options || "").split(",")).map((o) => String(o).trim().slice(0, 100)).filter(Boolean))].slice(0, 100) : [];
    if (f.type === "dropdown" && !options.length) throw new ApiError(400, `"${label}": add at least one dropdown choice.`);
    return { id, label, type: f.type, required: !!f.required && f.type !== "checkbox", options };
  });
  return {
    name, description: safeStr(body.description, "").slice(0, 500) || null, fields: JSON.stringify(fields),
    menuGroup: /^[A-Za-z0-9_-]{1,60}$/.test(String(body.menuGroup || "")) ? String(body.menuGroup) : "customPages",
  };
}

// Checks one record against the page's fields: only real fields are kept, each coerced to its type.
export function cleanRecordData(page, input) {
  const src = input && typeof input === "object" && !Array.isArray(input) ? input : {};
  const out = {};
  for (const f of page.fields) {
    const raw = src[f.id];
    const empty = raw === undefined || raw === null || String(raw).trim() === "";
    if (f.type === "checkbox") { out[f.id] = raw === true || raw === "true" || raw === 1 || raw === "1"; continue; }
    if (empty) { if (f.required) throw new ApiError(400, `"${f.label}" is required.`); continue; }
    const v = String(raw).trim();
    if (f.type === "number") { if (!Number.isFinite(Number(v))) throw new ApiError(400, `"${f.label}" must be a number.`); out[f.id] = Number(v); }
    else if (f.type === "date") { if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new ApiError(400, `"${f.label}" must be a date.`); out[f.id] = v; }
    else if (f.type === "dropdown") { if (!f.options.includes(v)) throw new ApiError(400, `"${f.label}": choose one of the listed values.`); out[f.id] = v; }
    else out[f.id] = v.slice(0, 2000);
  }
  return out;
}

export const withData = (r) => ({ guid: r.guid, data: parseJson(r.data, {}), createdBy: r.createdBy, createdAt: r.createdAt, updatedBy: r.updatedBy, updatedAt: r.updatedAt });
