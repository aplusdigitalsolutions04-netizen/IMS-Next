import { randomUUID } from "node:crypto";
import { mysqlPool } from "./db";

// One place that records WHO changed WHAT (and from which value to which): roles, permissions, users, settings, backups
// ("security" category) and stock changes that no other log shows ("stock" category). Read by the Audit Trail and Stock Audit pages.
// Writing a log row must never break the action that is being logged, so every failure is swallowed.

let ready = false;
export async function ensureAuditTable() {
  if (ready) return;
  await mysqlPool.query(`
    CREATE TABLE IF NOT EXISTS audit_trail (
      guid CHAR(36) NOT NULL PRIMARY KEY,
      category VARCHAR(20) NOT NULL,
      companyGuid CHAR(36) NULL,
      actorId VARCHAR(64) NULL,
      actorName VARCHAR(120) NULL,
      actorRole VARCHAR(80) NULL,
      action VARCHAR(100) NOT NULL,
      entityType VARCHAR(40) NULL,
      entityId VARCHAR(100) NULL,
      entityName VARCHAR(255) NULL,
      summary VARCHAR(500) NULL,
      details MEDIUMTEXT NULL,
      ipAddress VARCHAR(64) NULL,
      createdAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_audit_cat_time (category, createdAt),
      INDEX idx_audit_entity (entityType, entityId),
      INDEX idx_audit_actor (actorId)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  ready = true;
}

const clip = (v, n) => (v === undefined || v === null ? null : String(v).slice(0, n));
const show = (v) => (v === undefined || v === null || v === "" ? "" : typeof v === "object" ? JSON.stringify(v) : String(v));

/** Compare two plain objects field by field -> [{ field, oldValue, newValue }] for the fields that really changed. */
export function diffFields(before, after, fields) {
  const out = [];
  for (const f of fields) {
    if (after[f] === undefined) continue;
    if (show(before?.[f]) !== show(after[f])) out.push({ field: f, oldValue: show(before?.[f]), newValue: show(after[f]) });
  }
  return out;
}

/** Added / removed entries between two lists, as changes (used for permission lists). */
export function diffLists(field, beforeList, afterList) {
  const b = new Set(beforeList || []);
  const a = new Set(afterList || []);
  const added = [...a].filter((x) => !b.has(x));
  const removed = [...b].filter((x) => !a.has(x));
  const out = [];
  if (added.length) out.push({ field: `${field} added`, oldValue: "", newValue: added.join(", ") });
  if (removed.length) out.push({ field: `${field} removed`, oldValue: removed.join(", "), newValue: "" });
  return out;
}

/**
 * request: the incoming request (for the IP) or null; user: the logged-in actor ({ id, username, fullName, role, companyId }).
 * changes: [{ field, oldValue, newValue }]
 */
export async function logAudit(request, user, { category = "security", action, entityType = null, entityId = null, entityName = null, summary = null, changes = [], companyGuid } = {}) {
  try {
    if (!action) return;
    await ensureAuditTable();
    const ip = request ? (request.headers.get("x-forwarded-for") || "").split(",").pop().trim() || null : null;
    await mysqlPool.query(
      `INSERT INTO audit_trail (guid, category, companyGuid, actorId, actorName, actorRole, action, entityType, entityId, entityName, summary, details, ipAddress)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [randomUUID(), category, companyGuid !== undefined ? companyGuid : user?.companyId || null, clip(user?.id, 64), clip(user?.fullName || user?.username, 120), clip(user?.role, 80),
        clip(action, 100), clip(entityType, 40), clip(entityId, 100), clip(entityName, 255), clip(summary, 500), changes?.length ? JSON.stringify(changes).slice(0, 60000) : null, clip(ip, 64)]
    );
  } catch (err) {
    console.error("[audit] could not write the audit trail:", err.message);
  }
}

/** A stock change of one item variant ("stock" category). The item name is looked up here so callers only pass the variant id. */
export async function logStock(request, user, { action, itemVariantId, summary = null, changes = [] }) {
  try {
    let name = null;
    if (itemVariantId) {
      const [[row]] = await mysqlPool.query(
        "SELECT v.variantName, i.itemName FROM inventoryitemvariant v LEFT JOIN inventoryitemmaster i ON v.itemId = i.itemId WHERE v.itemVariantId = ? LIMIT 1",
        [itemVariantId]
      );
      if (row) name = [row.itemName, row.variantName].filter(Boolean).join(" - ");
    }
    await logAudit(request, user, { category: "stock", action, entityType: "item", entityId: itemVariantId, entityName: name, summary, changes });
  } catch (err) {
    console.error("[audit] could not write the stock audit:", err.message);
  }
}
