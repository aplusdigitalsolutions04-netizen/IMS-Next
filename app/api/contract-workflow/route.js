import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireCompany, requirePermission } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { ensureWorkflowTables } from "@/lib/contractWorkflowMigration";
import { runWorkflowTimers, isWorkflowAdmin, syncWorkflowOrderStages } from "@/lib/contractWorkflow";
import { syncOrderStageTasks, runOrderStageTimers } from "@/lib/orderStageTasks";

// Board data. scope: mine (default) | all | needs (Needs assignment) | late | done.
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requirePermission(user, "contracts", "You do not have permission to access contracts.");
  await ensureWorkflowTables();
  await runWorkflowTimers(user.companyId);
  // Draft / Confirm / Billing / Dispatch stages follow the order: bring them in line with it
  try { await syncWorkflowOrderStages(user.companyId); } catch (err) { console.error("[contractWorkflow] order stages sync failed:", err.message); }
  // Billing and Dispatch tasks of the confirmed orders follow the order status (see lib/orderStageTasks.js)
  try { await syncOrderStageTasks(user.companyId); await runOrderStageTimers(user.companyId); } catch (err) { console.error("[orderStages] sync failed:", err.message); }

  const scope = new URL(request.url).searchParams.get("scope") || "mine";
  const where = ["w.companyGuid = ?"];
  const params = [user.companyId];
  if (scope === "mine") {
    where.push("s.assigneeGuid = ?", "w.status IN ('Running','Expired')");
    params.push(user.id);
  } else if (scope === "needs") {
    where.push("w.status = 'Needs assignment'");
  } else if (scope === "late") {
    where.push("w.status IN ('Running','Needs assignment','Expired')", "s.dueAt < NOW()");
  } else if (scope === "done") {
    where.push("w.status IN ('Confirmed','Rejected','Cancelled')");
  }

  const [rows] = await mysqlPool.query(
    `SELECT w.guid, w.contractGuid, w.contractNumber, w.status, w.currentStageNo, w.startedAt, w.completedAt, w.endNote,
            s.guid AS stepGuid, s.name AS stepName, s.assigneeGuid, s.dueAt, s.status AS stepStatus,
            u.fullName AS assigneeFull, u.username AS assigneeUser
     FROM contract_workflows w
     LEFT JOIN contract_workflow_steps s ON s.guid = (
       SELECT x.guid FROM contract_workflow_steps x WHERE x.workflowGuid = w.guid ORDER BY (x.status = 'Open') DESC, x.startedAt DESC LIMIT 1
     )
     LEFT JOIN users u ON u.userid = s.assigneeGuid
     WHERE ${where.join(" AND ")}
     ORDER BY w.startedAt DESC
     LIMIT 300`,
    params
  );

  // Contract details are looked up separately: contracts and these tables do not share a collation on every environment.
  const guids = [...new Set(rows.map((r) => r.contractGuid))];
  const byGuid = new Map();
  if (guids.length) {
    const [contracts] = await mysqlPool.query("SELECT guid, organisation, buyerEmail FROM contracts WHERE guid IN (?)", [guids]);
    for (const c of contracts) byGuid.set(c.guid, c);
  }

  const [[{ totalStages }]] = await mysqlPool.query("SELECT COUNT(*) AS totalStages FROM workflow_stage_config WHERE companyGuid = ? AND isActive = 1", [user.companyId]);
  const now = Date.now();
  return NextResponse.json({
    isAdmin: isWorkflowAdmin(user),
    data: rows.map((r) => {
      const open = r.stepStatus === "Open";
      const due = r.dueAt ? new Date(r.dueAt).getTime() : null;
      return {
        guid: r.guid, contractGuid: r.contractGuid, contractNumber: r.contractNumber, totalStages,
        organisation: byGuid.get(r.contractGuid)?.organisation || null,
        status: r.status, stageNo: r.currentStageNo, stageName: r.stepName,
        assigneeGuid: r.assigneeGuid, assigneeName: r.assigneeFull || r.assigneeUser || null,
        dueAt: r.dueAt, startedAt: r.startedAt, completedAt: r.completedAt, endNote: r.endNote,
        isLate: open && due != null && due < now && ["Running", "Needs assignment", "Expired"].includes(r.status),
        daysLeft: open && due != null && r.status !== "On Hold" ? Math.ceil((due - now) / 86400000) : null,
      };
    }),
  });
});
