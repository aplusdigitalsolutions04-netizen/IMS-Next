import { NextResponse } from "next/server";
import * as xlsx from "xlsx";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireCompany, ApiError } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { ensureWorkflowTables } from "@/lib/contractWorkflowMigration";
import { isWorkflowAdmin } from "@/lib/contractWorkflow";
import { sheetFromObjects, workbookResponse } from "@/lib/contractGroupsExcel";

// Where the time goes in the contract workflow, from the stages that were started in the period (?from=YYYY-MM-DD&to=YYYY-MM-DD):
//   byStage      per stage: how many, average days it took, how many were late, how many are open now
//   byEmployee   per employee: open now, finished, late, average days
//   late         the open stages that are past their deadline right now (the oldest first)
// ?format=xlsx gives the same as an Excel file. Admins (or anyone with the Manage Contract Workflow permission) only.
const day = (v, fallback) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || "")) ? v : fallback);
const r1 = (n) => Math.round(Number(n || 0) * 10) / 10;

export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  await ensureWorkflowTables();
  if (!isWorkflowAdmin(user)) throw new ApiError(403, "Only an admin, or someone with the \"Manage Contract Workflow\" permission, can see the workflow report.");
  const url = new URL(request.url);
  const today = new Date().toISOString().slice(0, 10);
  const from = day(url.searchParams.get("from"), new Date(Date.now() - 90 * 86400000).toISOString().slice(0, 10));
  const to = day(url.searchParams.get("to"), today);

  const [steps] = await mysqlPool.query(
    `SELECT s.name, s.stageNo, s.assigneeGuid, s.status, s.startedAt, s.dueAt, s.completedAt,
            COALESCE(u.fullName, u.username) AS employee, w.contractNumber, w.guid AS workflowGuid
     FROM contract_workflow_steps s
     JOIN contract_workflows w ON w.guid = s.workflowGuid
     LEFT JOIN users u ON u.userid = s.assigneeGuid
     WHERE w.companyGuid = ? AND DATE(s.startedAt) BETWEEN ? AND ?`,
    [user.companyId, from, to]
  );

  const now = Date.now();
  const bucket = (map, key, label) => { if (!map.has(key)) map.set(key, { label, total: 0, done: 0, open: 0, late: 0, days: 0, doneForAvg: 0 }); return map.get(key); };
  const stageMap = new Map(), empMap = new Map();
  const lateNow = [];
  for (const s of steps) {
    const started = new Date(s.startedAt).getTime();
    const due = s.dueAt ? new Date(s.dueAt).getTime() : null;
    const done = s.status === "Done" || s.completedAt;
    const completed = s.completedAt ? new Date(s.completedAt).getTime() : null;
    const isLate = done ? (completed && due && completed > due) : (due && due < now && s.status === "Open");
    const days = done && completed ? (completed - started) / 86400000 : 0;
    for (const b of [bucket(stageMap, `${s.stageNo}|${s.name}`, s.name), bucket(empMap, s.assigneeGuid || "-", s.employee || "(nobody)")]) {
      b.total += 1;
      if (done) { b.done += 1; b.days += days; b.doneForAvg += 1; } else if (s.status === "Open") b.open += 1;
      if (isLate) b.late += 1;
    }
    if (!done && s.status === "Open" && due && due < now) {
      lateNow.push({ contract: s.contractNumber || "", stage: s.name, employee: s.employee || "(nobody)", daysLate: r1((now - due) / 86400000), workflowGuid: s.workflowGuid });
    }
  }
  const shape = (m) => [...m.entries()].map(([key, b]) => ({ key, name: b.label, total: b.total, finished: b.done, open: b.open, late: b.late, avgDays: b.doneForAvg ? r1(b.days / b.doneForAvg) : null }));
  const byStage = shape(stageMap).sort((a, b) => Number(a.key.split("|")[0]) - Number(b.key.split("|")[0]));
  const byEmployee = shape(empMap).sort((a, b) => b.late - a.late || b.open - a.open);
  lateNow.sort((a, b) => b.daysLate - a.daysLate);
  const slowest = [...byStage].filter((s) => s.avgDays != null).sort((a, b) => b.avgDays - a.avgDays)[0] || null;

  const [statusRows] = await mysqlPool.query("SELECT status, COUNT(*) AS n FROM contract_workflows WHERE companyGuid = ? AND DATE(startedAt) BETWEEN ? AND ? GROUP BY status", [user.companyId, from, to]);
  const payload = { from, to, byStage, byEmployee, late: lateNow.slice(0, 100), slowestStage: slowest ? { name: slowest.name, avgDays: slowest.avgDays } : null, contracts: Object.fromEntries(statusRows.map((r) => [r.status, Number(r.n)])) };

  if (url.searchParams.get("format") === "xlsx") {
    const wb = xlsx.utils.book_new();
    const sh1 = ["Stage", "Started", "Finished", "Open now", "Late", "Average days"];
    xlsx.utils.book_append_sheet(wb, sheetFromObjects(byStage.map((s) => ({ Stage: s.name, Started: s.total, Finished: s.finished, "Open now": s.open, Late: s.late, "Average days": s.avgDays ?? "" })), sh1), "By stage");
    const sh2 = ["Employee", "Stages", "Finished", "Open now", "Late", "Average days"];
    xlsx.utils.book_append_sheet(wb, sheetFromObjects(byEmployee.map((s) => ({ Employee: s.name, Stages: s.total, Finished: s.finished, "Open now": s.open, Late: s.late, "Average days": s.avgDays ?? "" })), sh2), "By employee");
    const sh3 = ["Contract", "Stage", "Employee", "Days late"];
    xlsx.utils.book_append_sheet(wb, sheetFromObjects(lateNow.map((l) => ({ Contract: l.contract, Stage: l.stage, Employee: l.employee, "Days late": l.daysLate })), sh3), "Late now");
    return workbookResponse(wb, `contract-workflow-report-${from}-to-${to}.xlsx`);
  }
  return NextResponse.json(payload);
});
