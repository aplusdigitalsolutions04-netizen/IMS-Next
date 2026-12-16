import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requirePermission } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { ensureAuditTable } from "@/lib/auditTrail";

const like = (v) => `%${String(v).replace(/[\%_]/g, (c) => `\${c}`)}%`;
const parse = (s) => { try { const j = JSON.parse(s); return Array.isArray(j) ? j : []; } catch { return []; } };

// Audit Trail: who changed roles, permissions, users, settings and backups, and from which value to which. Newest first.
// ?page&pageSize&q (searches the name / summary / person)&action&actor&from&to (YYYY-MM-DD)
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requirePermission(user, "auditTrail", "You do not have permission to view the audit trail.");
  await ensureAuditTable();

  const sp = new URL(request.url).searchParams;
  const page = Math.max(1, Number(sp.get("page")) || 1);
  const pageSize = Math.min(200, Math.max(5, Number(sp.get("pageSize")) || 25));
  const parts = ["category = 'security'"];
  const params = [];
  if (sp.get("q")) { parts.push("(entityName LIKE ? OR summary LIKE ? OR actorName LIKE ? OR action LIKE ?)"); params.push(like(sp.get("q")), like(sp.get("q")), like(sp.get("q")), like(sp.get("q"))); }
  if (sp.get("action")) { parts.push("action = ?"); params.push(sp.get("action")); }
  if (sp.get("actor")) { parts.push("actorName LIKE ?"); params.push(like(sp.get("actor"))); }
  if (/^\d{4}-\d{2}-\d{2}$/.test(sp.get("from") || "")) { parts.push("createdAt >= ?"); params.push(`${sp.get("from")} 00:00:00`); }
  if (/^\d{4}-\d{2}-\d{2}$/.test(sp.get("to") || "")) { parts.push("createdAt <= ?"); params.push(`${sp.get("to")} 23:59:59`); }
  const whereSql = parts.join(" AND ");

  const [[c]] = await mysqlPool.query(`SELECT COUNT(*) AS n FROM audit_trail WHERE ${whereSql}`, params);
  const [rows] = await mysqlPool.query(
    `SELECT guid, createdAt, actorName, actorRole, action, entityType, entityId, entityName, summary, details, ipAddress
       FROM audit_trail WHERE ${whereSql} ORDER BY createdAt DESC LIMIT ? OFFSET ?`, [...params, pageSize, (page - 1) * pageSize]);
  const [actions] = await mysqlPool.query("SELECT DISTINCT action FROM audit_trail WHERE category = 'security' ORDER BY action");
  return NextResponse.json({ data: rows.map((r) => ({ ...r, changes: parse(r.details), details: undefined })), total: Number(c.n), page, pageSize, actions: actions.map((a) => a.action) });
});
