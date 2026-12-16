import { randomUUID } from "crypto";
import { mysqlPool } from "./db";
import { ApiError, isSuperUser } from "./auth";
import { normalizeRole } from "./helpers";
import { createNotification } from "./notifications";
import { ensureWorkflowTables } from "./contractWorkflowMigration";
import { getDefaultTaskStatus, getTerminalTaskStatusValues } from "./tasksMigration";
import { broadcastRealtimeEvent } from "./realtimeEvents";
import { createDraftOrder } from "./draftOrders";
import { sendOrAsk } from "./mailApprovals";

// Contract Approval Workflow engine. A contract goes through the stages the admin configured in Workflow Setup
// (e.g. Stage 1 contract confirmation = 2 days, Stage 2 client confirmation = 7 days). Every stage is owned by one
// employee and mirrored as a task in the Tasks tab: finishing the stage closes the task, and marking the task Done
// finishes the stage. The workflow step is the source of truth; the task follows it.
//
// Route files may only export HTTP handlers, so everything shared lives here.

// Every button of a stage the admin can switch on or off per stage in Workflow Setup. "Confirm stage" is not in the list:
// it always stays, because a stage needs a way to finish. Resume (of a workflow on hold) also always stays.
export const STAGE_ACTIONS = ["reject", "email", "courier", "followup", "reassign", "extend", "hold", "skip", "sendback", "cancel"];
const OLD_OPTIONAL = ["reject", "email", "courier", "followup"];
// The buttons switched OFF for a stage config or a step row. Rows saved by the first version only have an allowedActions
// list of the four optional buttons; that is still understood.
export function hiddenActionsOf(row) {
  const parse = (raw) => {
    if (raw == null || raw === "") return null;
    try { const list = Array.isArray(raw) ? raw : JSON.parse(raw); return Array.isArray(list) ? list : null; } catch { return null; }
  };
  const hidden = parse(row?.hiddenActions);
  if (hidden) return STAGE_ACTIONS.filter((a) => hidden.includes(a));
  const oldAllowed = parse(row?.allowedActions);
  if (oldAllowed) return OLD_OPTIONAL.filter((a) => !oldAllowed.includes(a));
  return [];
}
export const allowedActionsOf = (row) => STAGE_ACTIONS.filter((a) => !hiddenActionsOf(row).includes(a));
export const stepAllows = (step, action) => !hiddenActionsOf(step).includes(action);
export function assertStepAllows(step, action, label) {
  if (!stepAllows(step, action)) throw new ApiError(403, `"${label}" is switched off for the stage "${step?.name || ""}" (Workflow Setup).`);
}

// The ways a client can confirm or be followed up (the Call / Mail / ... dropdowns). A company's list is seeded the
// first time it is read and edited in Workflow Setup.
const DEFAULT_CONFIRM_METHODS = ["Call", "Mail", "WhatsApp", "In person"];
export async function getConfirmMethods(db, companyGuid) {
  let [rows] = await db.query("SELECT guid, name FROM workflow_confirm_methods WHERE companyGuid = ? ORDER BY sortOrder ASC, name ASC", [companyGuid]);
  if (rows.length === 0) {
    for (const [i, name] of DEFAULT_CONFIRM_METHODS.entries()) {
      await db.query("INSERT INTO workflow_confirm_methods (guid, companyGuid, name, sortOrder) VALUES (?,?,?,?)", [randomUUID(), companyGuid, name, i]);
    }
    [rows] = await db.query("SELECT guid, name FROM workflow_confirm_methods WHERE companyGuid = ? ORDER BY sortOrder ASC, name ASC", [companyGuid]);
  }
  return rows;
}
export const confirmMethodNames = async (db, companyGuid) => (await getConfirmMethods(db, companyGuid)).map((m) => m.name);

export const isSuperAdmin = (user) => isSuperUser(normalizeRole(user.role));

// Admins can always manage the workflow. Anyone else needs the "Manage Contract Workflow" permission, given in Manage Roles (a role) or
// Users (one person), the same place every other permission is given.
export const isWorkflowAdmin = (user) => isSuperAdmin(user) || !!user?.allow_manage_workflow;

// What a stage does is a "stage type" the admin picks in Workflow Setup (and can add to). A type says WHEN the stage is finished:
//   manual          a person presses Confirm
//   orderChoice     a person chooses: make the draft order (the stage is done), or confirm it (the usual Confirm Draft flow
//                   opens in Order Processing; the stage is done when the order is confirmed)
//   draftExists     the draft order exists (it is made from the contract when the stage starts)
//   orderConfirmed  the draft order was confirmed in Order Processing
//   billingDone     Billing sent the order for packing
//   dispatchDone    the order was dispatched
//   orderStatus     the order's status is one of the listed ones (finishValue, comma separated)
//   logisticsStatus the order's logistics status is one of the listed ones
// and what it does when it starts (startAction: "createDraft" makes the draft order). The five that ship with the system
// are only the starting list of each company; they can be renamed, changed or deleted.
export const FINISH_WHEN = ["manual", "orderChoice", "draftExists", "orderConfirmed", "billingDone", "dispatchDone", "orderStatus", "logisticsStatus"];
export const START_ACTIONS = ["", "createDraft"];
export const DEFAULT_STAGE_TYPES = [
  { typeKey: "normal", name: "A person confirms it", finishWhen: "manual", finishValue: "", startAction: "" },
  { typeKey: "order", name: "Draft or confirm the order", finishWhen: "orderChoice", finishValue: "", startAction: "" },
  { typeKey: "draft", name: "Make the draft order", finishWhen: "draftExists", finishValue: "", startAction: "createDraft" },
  { typeKey: "confirm", name: "Confirm the order", finishWhen: "orderConfirmed", finishValue: "", startAction: "" },
  { typeKey: "billing", name: "Billing", finishWhen: "billingDone", finishValue: "", startAction: "" },
  { typeKey: "dispatch", name: "Dispatch", finishWhen: "dispatchDone", finishValue: "", startAction: "" },
];
// How a stage (config row) or a running step finishes. A step carries its own copy; older rows fall back to the built-in meaning of their type key.
export function behaviorOf(row) {
  const fallback = DEFAULT_STAGE_TYPES.find((t) => t.typeKey === row?.stageType);
  const finishWhen = FINISH_WHEN.includes(row?.finishWhen) ? row.finishWhen : (fallback?.finishWhen || "manual");
  return { finishWhen, finishValue: row?.finishValue ?? fallback?.finishValue ?? "", startAction: row?.startAction ?? fallback?.startAction ?? "" };
}
export const isAuto = (row) => behaviorOf(row).finishWhen !== "manual";
export const typeOf = (row) => row?.stageType || "normal";
const listOf = (text) => String(text || "").split(/[,\n]/).map((x) => x.trim().toLowerCase()).filter(Boolean);

/** The company's stage types (seeded with the starting list the first time). */
export async function getStageTypes(db, companyGuid) {
  let [rows] = await db.query("SELECT typeKey, name, finishWhen, finishValue, startAction FROM workflow_stage_types WHERE companyGuid = ? ORDER BY sortOrder ASC, name ASC", [companyGuid]);
  if (rows.length === 0) {
    for (const [i, t] of DEFAULT_STAGE_TYPES.entries()) {
      await db.query("INSERT INTO workflow_stage_types (guid, companyGuid, typeKey, name, finishWhen, finishValue, startAction, sortOrder) VALUES (?,?,?,?,?,?,?,?)",
        [randomUUID(), companyGuid, t.typeKey, t.name, t.finishWhen, t.finishValue || null, t.startAction || null, i]);
    }
    [rows] = await db.query("SELECT typeKey, name, finishWhen, finishValue, startAction FROM workflow_stage_types WHERE companyGuid = ? ORDER BY sortOrder ASC, name ASC", [companyGuid]);
  }
  return rows;
}
const LINK = "/contractWorkflow";
const OPEN_STATES = ["Running", "Needs assignment", "Expired"];

// `data` (optional) is a small object kept as JSON with the event: the mail's recipients, the courier and AWB, and so on.
export async function logEvent(db, workflowGuid, stageNo, type, message, actor, data = null) {
  await db.query(
    "INSERT INTO contract_workflow_events (guid, workflowGuid, stageNo, type, message, actor, data) VALUES (?,?,?,?,?,?,?)",
    [randomUUID(), workflowGuid, stageNo ?? null, type, String(message).slice(0, 500), actor || null, data ? JSON.stringify(data) : null]
  );
}

export async function getActiveStages(db, companyGuid) {
  const [rows] = await db.query(
    `SELECT c.guid, c.name, c.assigneeGuid, c.backupGuid, c.maxDays, c.allowedActions, c.hiddenActions, c.stageType, c.afterConfirm, c.reminderMail, c.customButtons, c.requireDocument,
            t.finishWhen, t.finishValue, t.startAction
     FROM workflow_stage_config c LEFT JOIN workflow_stage_types t ON t.companyGuid = c.companyGuid AND t.typeKey = c.stageType
     WHERE c.companyGuid = ? AND c.isActive = 1 ORDER BY c.sortOrder ASC, c.createdAt ASC`,
    [companyGuid]
  );
  await attachAssignees(db, rows);
  return rows;
}

const parseCats = (raw) => { try { const l = raw ? JSON.parse(raw) : []; return Array.isArray(l) ? l.map((x) => String(x)) : []; } catch { return []; } };
// puts `assignees: [{ userGuid, categories: [...] }]` on each stage row (an empty list when the stage has just the one employee)
export async function attachAssignees(db, stages) {
  const guids = stages.map((s) => s.guid).filter(Boolean);
  const by = new Map();
  if (guids.length) {
    const [rows] = await db.query("SELECT stageGuid, userGuid, categories, backupGuid FROM workflow_stage_assignees WHERE stageGuid IN (?) ORDER BY sortOrder ASC", [guids]).catch(() => [[]]);
    for (const r of rows) { if (!by.has(r.stageGuid)) by.set(r.stageGuid, []); by.get(r.stageGuid).push({ userGuid: r.userGuid, categories: parseCats(r.categories), backupGuid: r.backupGuid || "" }); }
  }
  for (const s of stages) s.assignees = by.get(s.guid) || [];
  return stages;
}

// The backup of one employee of a stage: his / her own, else the stage's general backup.
export const backupOf = (stage, userGuid) => (stage?.assignees || []).find((a) => a.userGuid === userGuid)?.backupGuid || stage?.backupGuid || null;

const normCat = (v) => String(v || "").toLowerCase().replace(/\([^)]*\)/g, "").replace(/[^a-z0-9]/g, "");
// The product categories of a contract (Item Master category of each linked product, else the category text printed in the contract),
// as a Set of names with the punctuation removed, to compare with the categories chosen for an employee.
export async function contractCategories(db, contractGuid) {
  const out = new Set();
  if (!contractGuid) return out;
  const [[c]] = await db.query("SELECT products FROM contracts WHERE guid = ?", [contractGuid]);
  let list = [];
  try { list = typeof c?.products === "string" ? JSON.parse(c.products) : c?.products; } catch { list = []; }
  for (const p of Array.isArray(list) ? list : []) {
    let name = "";
    if (p.itemVariantId) {
      const [[r]] = await db.query(
        `SELECT cm.categoryName FROM inventoryitemvariant v JOIN inventoryitemmaster i ON i.itemId = v.itemId
         LEFT JOIN inventorycategorymaster cm ON cm.categoryId = i.categoryId WHERE v.itemVariantId = ?`, [p.itemVariantId]
      ).catch(() => [[null]]);
      name = r?.categoryName || "";
    }
    if (name) out.add(normCat(name));
    if (p.categoryQuadrant) out.add(normCat(p.categoryQuadrant));
  }
  out.delete("");
  return out;
}

const TYPE_HINT = {
  draftExists: "The draft order is made by itself. If it could not be made, fix the cause and press Create draft order on the board.",
  orderChoice: "Choose on the Contract Workflow board: make the draft order, or confirm it (the usual Confirm Draft popup opens in Order Processing). The stage finishes when you do.",
  orderConfirmed: "Open the draft order in Order Processing, pick the serial numbers and confirm it. This stage finishes by itself when the order is confirmed.",
  billingDone: "Make the invoice and send the order for packing. This stage finishes by itself when you do.",
  dispatchDone: "Pack and dispatch the order. This stage finishes by itself when it is dispatched.",
  orderStatus: "This stage finishes by itself when the order reaches the status set for it in Workflow Setup.",
  logisticsStatus: "This stage finishes by itself when the order's logistics status reaches the one set for it in Workflow Setup.",
};

// Creates the task a stage owner sees in the Tasks tab, due when the stage is due.
async function createStepTask(db, { workflow, step, assigneeGuid, assignedBy, title }) {
  const taskGuid = randomUUID();
  await db.query(
    `INSERT INTO tasks (guid, companyGuid, title, description, priority, status, assignedBy, relatedType, relatedId, workflowStepGuid)
     VALUES (?,?,?,?,?,?,?,?,?,?)`,
    [
      taskGuid, workflow.companyGuid, title.slice(0, 250),
      `Contract workflow: ${step.name} for Contract #${workflow.contractNumber || ""}.${TYPE_HINT[step.finishWhen] ? ` ${TYPE_HINT[step.finishWhen]}` : ""}`,
      "Medium", await getDefaultTaskStatus(), assignedBy || assigneeGuid, "Contract", workflow.contractGuid, step.guid,
    ]
  );
  await db.query("UPDATE tasks SET deadline = (SELECT dueAt FROM contract_workflow_steps WHERE guid = ?) WHERE guid = ?", [step.guid, taskGuid]);
  await db.query("INSERT INTO task_assignees (taskGuid, userGuid) VALUES (?, ?)", [taskGuid, assigneeGuid]);
  await db.query("UPDATE contract_workflow_steps SET taskGuid = ? WHERE guid = ?", [taskGuid, step.guid]);
  await createNotification(db, {
    targetUserGuid: assigneeGuid,
    title: "Contract workflow task",
    message: `${step.name}: Contract #${workflow.contractNumber || ""} is waiting for you (due in ${step.maxDays} day${step.maxDays === 1 ? "" : "s"}).`,
    type: "info",
    priority: "high",
    // "/tasks" like every other task alert: those are the ones that also pop up on screen (see NotificationPanel).
    link: "/tasks",
    companyGuid: workflow.companyGuid,
  });
  return taskGuid;
}

// The task of a stage that is opened again: it goes back to "not done" with the new deadline and employee. Returns false when
// the task was deleted in the meantime (a new one is made then).
async function reopenStepTask(db, { workflow, step, assigneeGuid }) {
  const [[task]] = await db.query("SELECT guid FROM tasks WHERE guid = ?", [step.taskGuid]);
  if (!task) return false;
  await db.query("UPDATE tasks SET status = ?, completedAt = NULL, overdueNotifiedAt = NULL, deadline = (SELECT dueAt FROM contract_workflow_steps WHERE guid = ?) WHERE guid = ?", [await getDefaultTaskStatus(), step.guid, step.taskGuid]);
  await db.query("DELETE FROM task_assignees WHERE taskGuid = ?", [step.taskGuid]);
  await db.query("INSERT INTO task_assignees (taskGuid, userGuid) VALUES (?, ?)", [step.taskGuid, assigneeGuid]);
  await createNotification(db, {
    targetUserGuid: assigneeGuid, title: "Contract workflow task",
    message: `${step.name}: Contract #${workflow.contractNumber || ""} came back to this stage (due in ${step.maxDays} day${step.maxDays === 1 ? "" : "s"}).`,
    type: "info", priority: "high", link: "/tasks", companyGuid: workflow.companyGuid,
  });
  return true;
}

// Why an employee cannot take a stage right now, or null when they can: the account is gone, it has no access to this
// company, or the admin marked them on leave (Workflow Setup).
export async function unavailableReason(db, companyGuid, userGuid) {
  const [[u]] = await db.query("SELECT userid, role, allCompaniesAccess FROM users WHERE userid = ?", [userGuid]);
  if (!u) return "no longer exists";
  if (normalizeRole(u.role) !== "Admin" && !u.allCompaniesAccess) {
    const [[link]] = await db.query("SELECT 1 AS ok FROM user_companies WHERE userGuid = ? AND companyGuid = ? LIMIT 1", [userGuid, companyGuid]);
    if (!link) return "has no access to this company";
  }
  const [[leave]] = await db.query("SELECT DATE_FORMAT(untilDate, '%d %b %Y') AS until FROM workflow_leave WHERE companyGuid = ? AND userGuid = ? AND untilDate >= CURDATE() LIMIT 1", [companyGuid, userGuid]);
  if (leave) return `on leave until ${leave.until}`;
  return null;
}

// The employee who should get a stage: the stage's employee, or its backup when that employee cannot take it.
export async function pickAssignee(db, companyGuid, stage, ctx = {}) {
  // Several employees: the one whose category matches the contract's products; no match = the work is shared (the least open work first).
  if (Array.isArray(stage.assignees) && stage.assignees.length > 1) {
    // each employee, or (when he / she is away) his / her own backup in the place, still counted under the employee's categories
    const free = [];
    for (const a of stage.assignees) {
      const why = await unavailableReason(db, companyGuid, a.userGuid);
      if (!why) { free.push({ ...a, who: a.userGuid, usedBackup: false }); continue; }
      const b = a.backupGuid || stage.backupGuid;
      if (b && b !== a.userGuid && !(await unavailableReason(db, companyGuid, b))) free.push({ ...a, who: b, usedBackup: true, reason: why });
    }
    if (free.length) {
      const cats = await contractCategories(db, ctx.contractGuid).catch(() => new Set());
      const matched = free.filter((a) => a.categories.length && a.categories.some((c) => cats.has(normCat(c))));
      const general = free.filter((a) => !a.categories.length);
      const pool = matched.length ? matched : general.length ? general : free;
      const [load] = await db.query(
        "SELECT assigneeGuid, COUNT(*) AS n FROM contract_workflow_steps WHERE status = 'Open' AND assigneeGuid IN (?) GROUP BY assigneeGuid", [pool.map((a) => a.who)]
      ).catch(() => [[]]);
      const open = new Map(load.map((r) => [r.assigneeGuid, Number(r.n)]));
      const best = [...pool].sort((a, b) => (open.get(a.who) || 0) - (open.get(b.who) || 0))[0];
      return { assigneeGuid: best.who, usedBackup: best.usedBackup, reason: best.reason, matchedBy: matched.length ? "category" : "shared" };
    }
    // everybody is away: the first employee / the backup logic below decides
  }
  const main = stage.assigneeGuid || null;
  const bk = backupOf(stage, main);
  const backup = bk && bk !== main ? bk : null;
  const backupOk = backup ? !(await unavailableReason(db, companyGuid, backup)) : false;
  if (main) {
    const why = await unavailableReason(db, companyGuid, main);
    if (!why) return { assigneeGuid: main, usedBackup: false };
    if (backupOk) return { assigneeGuid: backup, usedBackup: true, reason: why };
    // No usable backup: someone on leave still keeps the stage (it waits for them); a missing account cannot.
    return { assigneeGuid: why.startsWith("on leave") ? main : null, usedBackup: false, reason: why };
  }
  if (backupOk) return { assigneeGuid: backup, usedBackup: true, reason: "no employee is set for the stage" };
  return { assigneeGuid: null, usedBackup: false };
}

// "+ 1 day carried over" wording for the log
function carryText(sec) {
  const n = Math.floor(Number(sec) || 0);
  if (n < 3600) return "";
  const days = n / 86400;
  return days >= 1 ? ` + ${Math.floor(days)} day${Math.floor(days) === 1 ? "" : "s"} left over from the previous stage` : ` + ${Math.floor(n / 3600)} hour(s) left over from the previous stage`;
}

// Opens stage number `stageNo` (1-based) of a workflow for the given stage config.
// `carrySeconds` = time the previous stage did not use; it is added to this stage's deadline.
async function openStep(db, workflow, stage, stageNo, actorId, actorName, carrySeconds = 0) {
  const picked = await pickAssignee(db, workflow.companyGuid, stage, { contractGuid: workflow.contractGuid });
  const assigneeGuid = picked.assigneeGuid;
  const maxDays = Math.max(1, Number(stage.maxDays) || 1);
  const behavior = behaviorOf(stage);
  const carry = Math.max(0, Math.floor(Number(carrySeconds) || 0));
  const hidden = hiddenActionsOf(stage).length ? JSON.stringify(hiddenActionsOf(stage)) : null;

  // A stage the contract already went through (it was sent back) is opened AGAIN, not made twice: the same row and the same
  // task come back to life, so the timeline shows one line per stage and the Tasks tab one task.
  const [[old]] = await db.query("SELECT guid, taskGuid FROM contract_workflow_steps WHERE workflowGuid = ? AND stageNo = ? ORDER BY startedAt DESC LIMIT 1", [workflow.guid, stageNo]);
  let stepGuid;
  if (old) {
    stepGuid = old.guid;
    await db.query(
      `UPDATE contract_workflow_steps SET name = ?, assigneeGuid = ?, maxDays = ?, status = 'Open', startedAt = NOW(),
         dueAt = DATE_ADD(DATE_ADD(NOW(), INTERVAL ? DAY), INTERVAL ? SECOND), completedAt = NULL, completedBy = NULL, outcome = NULL,
         confirmedVia = NULL, note = NULL, holdSeconds = NULL, lateNotifiedAt = NULL, reminderSentAt = NULL, backupMovedAt = NULL,
         hiddenActions = ?, stageType = ?, afterConfirm = ?, finishWhen = ?, finishValue = ?, startAction = ?, reminderMail = ?, customButtons = ?, requireDocument = ? WHERE guid = ?`,
      [stage.name, assigneeGuid, maxDays, maxDays, carry, hidden, typeOf(stage), stage.afterConfirm || null, behavior.finishWhen, behavior.finishValue || null, behavior.startAction || null, stage.reminderMail ? 1 : 0, stage.customButtons || null, stage.requireDocument ? 1 : 0, stepGuid]
    );
  } else {
    stepGuid = randomUUID();
    await db.query(
      `INSERT INTO contract_workflow_steps (guid, workflowGuid, stageNo, name, assigneeGuid, maxDays, status, dueAt, hiddenActions, stageType, afterConfirm, finishWhen, finishValue, startAction, reminderMail, customButtons, requireDocument)
       VALUES (?,?,?,?,?,?, 'Open', DATE_ADD(DATE_ADD(NOW(), INTERVAL ? DAY), INTERVAL ? SECOND), ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [stepGuid, workflow.guid, stageNo, stage.name, assigneeGuid, maxDays, maxDays, carry, hidden, typeOf(stage), stage.afterConfirm || null, behavior.finishWhen, behavior.finishValue || null, behavior.startAction || null, stage.reminderMail ? 1 : 0, stage.customButtons || null, stage.requireDocument ? 1 : 0]
    );
  }
  const step = { guid: stepGuid, name: stage.name, maxDays, stageType: typeOf(stage), finishWhen: behavior.finishWhen, taskGuid: old?.taskGuid || null };
  if (assigneeGuid) {
    const reopened = step.taskGuid ? await reopenStepTask(db, { workflow, step, assigneeGuid }) : false;
    if (!reopened) await createStepTask(db, { workflow, step, assigneeGuid, assignedBy: actorId, title: `Contract #${workflow.contractNumber || ""} - ${stage.name}` });
    await db.query("UPDATE contract_workflows SET status = 'Running', currentStageNo = ? WHERE guid = ?", [stageNo, workflow.guid]);
    await logEvent(db, workflow.guid, stageNo, "stage-started", `${stage.name} started (${maxDays} day${maxDays === 1 ? "" : "s"}${carryText(carrySeconds)})${picked.matchedBy === "category" ? ", given to the employee of this product category" : picked.matchedBy === "shared" ? ", given to the employee with the least open work" : ""}`, actorName);
    if (picked.usedBackup) await logEvent(db, workflow.guid, stageNo, "backup-used", `Given to the backup employee because the stage's employee ${picked.reason}`, "system");
  } else {
    await db.query("UPDATE contract_workflows SET status = 'Needs assignment', currentStageNo = ? WHERE guid = ?", [stageNo, workflow.guid]);
    await logEvent(db, workflow.guid, stageNo, "needs-assignment", `${stage.name} started but no employee is set`, actorName);
    await createNotification(db, {
      targetRole: "Admin", targetEditFlag: "allow_manage_workflow",
      title: "Contract needs an assignee",
      message: `${stage.name} for Contract #${workflow.contractNumber || ""} has no employee. Assign one in Contract Workflow.`,
      type: "warning",
      priority: "high",
      link: LINK,
      companyGuid: workflow.companyGuid,
    });
  }
  return step;
}

// Starts the workflow for a freshly uploaded contract. Does nothing when the admin has not set up any stage yet.
// Never throws into the upload: a workflow problem must not lose the contract.
export async function startWorkflowForContract({ companyGuid, contractGuid, contractNumber, user }) {
  try {
    await ensureWorkflowTables();
    const stages = await getActiveStages(mysqlPool, companyGuid);
    if (stages.length === 0) return null;
    const [[existing]] = await mysqlPool.query("SELECT guid FROM contract_workflows WHERE contractGuid = ?", [contractGuid]);
    if (existing) return existing.guid;

    const conn = await mysqlPool.getConnection();
    try {
      await conn.beginTransaction();
      const workflow = { guid: randomUUID(), companyGuid, contractGuid, contractNumber: contractNumber || "" };
      await conn.query(
        "INSERT INTO contract_workflows (guid, companyGuid, contractGuid, contractNumber, status, currentStageNo, startedBy) VALUES (?,?,?,?, 'Running', 1, ?)",
        [workflow.guid, companyGuid, contractGuid, contractNumber || null, user?.id || null]
      );
      await logEvent(conn, workflow.guid, null, "started", `Workflow started for Contract #${contractNumber || ""}`, user?.username);
      await openStep(conn, workflow, stages[0], 1, user?.id, user?.username);
      await conn.commit();
      broadcastRealtimeEvent(companyGuid, "contractWorkflow");
      return workflow.guid;
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  } catch (err) {
    console.error("[contractWorkflow] could not start workflow:", err.message);
    return null;
  }
}

export async function loadWorkflow(db, workflowGuid, companyGuid) {
  const [[workflow]] = await db.query("SELECT * FROM contract_workflows WHERE guid = ? AND companyGuid = ?", [workflowGuid, companyGuid]);
  if (!workflow) throw new ApiError(404, "Workflow not found.");
  const [[step]] = await db.query(
    "SELECT * FROM contract_workflow_steps WHERE workflowGuid = ? AND status = 'Open' ORDER BY stageNo DESC LIMIT 1",
    [workflowGuid]
  );
  return { workflow, step: step || null };
}

async function closeTask(db, taskGuid) {
  if (!taskGuid) return;
  const terminal = [...(await getTerminalTaskStatusValues())][0];
  if (!terminal) return;
  await db.query("UPDATE tasks SET status = ?, completedAt = NOW() WHERE guid = ? AND completedAt IS NULL", [terminal, taskGuid]);
}

async function notifyAdminsAnd(db, workflow, userGuids, title, message, type = "info") {
  const base = { title, message, type, priority: "high", link: LINK, companyGuid: workflow.companyGuid };
  await createNotification(db, { ...base, targetRole: "Admin", targetEditFlag: "allow_manage_workflow" });
  for (const g of [...new Set(userGuids.filter(Boolean))]) await createNotification(db, { ...base, targetUserGuid: g });
}

// Finishes the open stage and starts the next one (or marks the contract Confirmed after the last stage).
// `fromTask` = the employee marked the task Done in the Tasks tab, so the task is already closed and the
// Call/Mail details are not asked for. Safe to call twice: the second call finds the stage closed and does nothing.
// `skip` (admin only, reason required) closes the stage without its work and moves on; skipping the last stage counts
// as the client's confirmation.
export async function completeStep({ workflowGuid, user, via, note, choice, fromTask = false, skip = false, system = false, noAdvance = false }) {
  await ensureWorkflowTables();
  const methodNames = await confirmMethodNames(mysqlPool, user.companyId);
  const cleanVia = !skip && methodNames.includes(String(via || "").trim()) ? String(via).trim() : null;
  if (skip) {
    if (!isWorkflowAdmin(user)) throw new ApiError(403, "Only an admin can skip a stage.");
    if (!String(note || "").trim()) throw new ApiError(400, "Please give a reason for skipping this stage.");
  }
  const conn = await mysqlPool.getConnection();
  try {
    await conn.beginTransaction();
    const { workflow, step } = await loadWorkflow(conn, workflowGuid, user.companyId);
    if (!step || !OPEN_STATES.includes(workflow.status)) {
      await conn.rollback();
      return { already: true };
    }
    if (!fromTask && !system && !isWorkflowAdmin(user) && step.assigneeGuid !== user.id) throw new ApiError(403, "Only the employee this stage is assigned to (or an admin) can complete it.");
    // Draft / confirm / billing / dispatch stages follow the order: they finish by themselves (an admin can still push one through).
    // "A person chooses" stage: finishing it by hand is only for the Draft choice, and the draft order must exist
    const choiceStage = behaviorOf(step).finishWhen === "orderChoice";
    if (choiceStage && !system && !skip) {
      if (choice !== "draft") throw new ApiError(400, "Choose Draft order, or Confirm order (the stage finishes by itself when the order is confirmed).");
      if (!workflow.orderGuid) throw new ApiError(400, "Make the draft order first.");
    }
    if (!system && isAuto(step) && !(choiceStage && choice === "draft") && !isWorkflowAdmin(user)) throw new ApiError(403, "This stage finishes by itself when the order moves on in Order Processing, Billing or Dispatch.");
    if (workflow.status === "Needs assignment" && !step.assigneeGuid && !system) throw new ApiError(400, "Assign an employee to this stage first.");
    if (skip) assertStepAllows(step, "skip", "Skip stage");
    // a stage that needs a document: at least one must be attached to this stage first (an admin skipping it is the way round it)
    if (Number(step.requireDocument) && !skip && !system) {
      const [[{ n }]] = await conn.query("SELECT COUNT(*) AS n FROM contract_workflow_documents WHERE workflowGuid = ? AND stageNo = ?", [workflow.guid, step.stageNo]);
      if (!Number(n)) throw new ApiError(400, `Attach the document first: "${step.name}" needs one (for example the signed PO) before it can be completed.`);
    }

    const stages = await getActiveStages(conn, workflow.companyGuid);
    const hasNext = step.stageNo < stages.length;
    if (!hasNext && !fromTask && !skip && !system && !isAuto(step) && !cleanVia) throw new ApiError(400, "Choose how the client confirmed.");

    // Days the stage did not use go to the next stage (not when the stage was skipped).
    let carrySeconds = 0;
    if (!skip && hasNext) {
      const [[left]] = await conn.query("SELECT holdSeconds, GREATEST(TIMESTAMPDIFF(SECOND, NOW(), dueAt), 0) AS secs FROM contract_workflow_steps WHERE guid = ?", [step.guid]);
      carrySeconds = left ? Number(left.holdSeconds ?? left.secs) || 0 : 0;
    }

    await conn.query(
      "UPDATE contract_workflow_steps SET status = 'Done', outcome = ?, completedAt = NOW(), completedBy = ?, confirmedVia = ?, note = ? WHERE guid = ?",
      [skip ? "Skipped" : "Confirmed", user.id, cleanVia, String(note || "").trim().slice(0, 1000) || null, step.guid]
    );
    if (!fromTask || system) await closeTask(conn, step.taskGuid);
    await logEvent(conn, workflow.guid, step.stageNo, skip ? "stage-skipped" : "stage-done",
      skip ? `${step.name} skipped: ${String(note).trim().slice(0, 300)}` : `${step.name} completed${cleanVia ? ` (client confirmed by ${cleanVia})` : ""}${choiceStage && choice === "draft" ? " (draft order made)" : ""}${fromTask ? " from the Tasks tab" : ""}${system ? " (done by itself)" : ""}`, user.username);

    if (hasNext) {
      await openStep(conn, workflow, stages[step.stageNo], step.stageNo + 1, user.id, user.username, carrySeconds);
    } else {
      await conn.query("UPDATE contract_workflows SET status = 'Confirmed', completedAt = NOW() WHERE guid = ?", [workflow.guid]);
      await logEvent(conn, workflow.guid, step.stageNo, "confirmed", "All stages complete - contract confirmed", user.username);
      const hasOrderStages = stages.some((st) => isAuto(st));
      await notifyAdminsAnd(conn, workflow, [workflow.startedBy], hasOrderStages ? "Contract finished" : "Contract confirmed",
        hasOrderStages ? `Contract #${workflow.contractNumber || ""} has finished every stage.`
          : `Contract #${workflow.contractNumber || ""} is confirmed by the client and ready to create an order draft.`, "success");
    }
    await conn.commit();
    broadcastRealtimeEvent(workflow.companyGuid, "contractWorkflow");
    // The Draft Order is NOT made here: once the client has confirmed, a person is asked first (board: "Create the draft
    // order now?"), and it is made through createDraftForWorkflow / retryDraftOrder only when they say yes.
    // (A "Draft order" stage is the exception: it makes the order by itself, see advanceAutoStages.)
    if (!noAdvance) { try { await advanceAutoStages(workflow.guid, workflow.companyGuid); } catch (err) { console.error("[contractWorkflow] auto stages:", err.message); } }
    return { done: true, finished: !hasNext };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

// Builds the Draft Order from the contract once the workflow is Confirmed. Never throws: when it cannot (most often a
// product that is not in Item Master yet) the contract stays Confirmed, the reason goes to the history and the admins,
// and "Create draft order" on the board tries again.
export async function createDraftForWorkflow({ workflowGuid, user, force = false }) {
  const [[workflow]] = await mysqlPool.query("SELECT * FROM contract_workflows WHERE guid = ? AND companyGuid = ?", [workflowGuid, user.companyId]);
  if (!workflow || (workflow.status !== "Confirmed" && !force)) return null;
  if (workflow.orderGuid) return { orderGuid: workflow.orderGuid, already: true };

  const link = async (orderGuid, message) => {
    await mysqlPool.query("UPDATE contract_workflows SET orderGuid = ? WHERE guid = ?", [orderGuid, workflow.guid]);
    await logEvent(mysqlPool, workflow.guid, null, "draft-created", message, user.username, { orderGuid });
    await notifyAdminsAnd(mysqlPool, workflow, [workflow.startedBy], "Draft order ready",
      `Draft order for Contract #${workflow.contractNumber || ""} is in Order Processing. Confirm it with serial numbers to continue to billing and dispatch.`, "success");
    // The person the admin named in Workflow Setup gets the next job as a task: pick serials and confirm the order.
    try {
      const [[settings]] = await mysqlPool.query("SELECT orderTaskAssigneeGuid FROM workflow_settings WHERE companyGuid = ?", [workflow.companyGuid]);
      // A "Confirm order" stage already gives that job to its own employee, so no second task is made.
      const [[hasConfirmStage]] = await mysqlPool.query(`SELECT COUNT(*) AS n FROM workflow_stage_config c LEFT JOIN workflow_stage_types t ON t.companyGuid = c.companyGuid AND t.typeKey = c.stageType
         WHERE c.companyGuid = ? AND c.isActive = 1 AND (c.stageType = 'confirm' OR t.finishWhen = 'orderConfirmed')`, [workflow.companyGuid]);
      if (settings?.orderTaskAssigneeGuid && !Number(hasConfirmStage.n)) {
        const taskGuid = randomUUID();
        await mysqlPool.query(
          `INSERT INTO tasks (guid, companyGuid, title, description, priority, status, assignedBy, relatedType, relatedId)
           VALUES (?,?,?,?,?,?,?,?,?)`,
          [taskGuid, workflow.companyGuid, `Confirm draft order - Contract #${workflow.contractNumber || ""}`.slice(0, 250),
            "The client confirmed this contract. Open the draft order in Order Processing, pick the serial numbers and confirm it so it can go to billing and dispatch.",
            // The order's own Order ID (it equals the contract number), as people type it into "Related To" by hand.
            "High", await getDefaultTaskStatus(), user.id, "Order", workflow.contractNumber || orderGuid]
        );
        await mysqlPool.query("INSERT INTO task_assignees (taskGuid, userGuid) VALUES (?, ?)", [taskGuid, settings.orderTaskAssigneeGuid]);
        await createNotification(mysqlPool, { targetUserGuid: settings.orderTaskAssigneeGuid, title: "Confirm draft order", message: `Contract #${workflow.contractNumber || ""} is confirmed. Pick serials and confirm its draft order.`, type: "info", priority: "high", link: "/tasks", companyGuid: workflow.companyGuid });
        await logEvent(mysqlPool, workflow.guid, null, "order-task", "Task created to confirm the draft order", "system");
      }
    } catch (err) {
      console.error("[contractWorkflow] could not create the order task:", err.message);
    }
    broadcastRealtimeEvent(workflow.companyGuid, "contractWorkflow");
    return { orderGuid };
  };

  try {
    const [[c]] = await mysqlPool.query("SELECT * FROM contracts WHERE guid = ?", [workflow.contractGuid]);
    if (!c) throw new ApiError(404, "The contract was not found.");
    let products = [];
    try { products = typeof c.products === "string" ? JSON.parse(c.products || "[]") : (c.products || []); } catch { products = []; }
    const text = (v) => (v == null || v === "" ? null : v instanceof Date ? v.toISOString() : String(v));
    const { orderId: orderGuid } = await createDraftOrder(user, {
      bidNumber: text(c.bidNumber), contractNumber: text(c.contractNumber), generatedDate: text(c.generatedDate),
      buyerContact: text(c.buyerContact), buyerEmail: text(c.buyerEmail), paymentAuthorityEmail: text(c.paymentAuthorityEmail), buyerGstin: text(c.buyerGstin), buyerAddress: text(c.buyerAddress),
      consigneeEmail: text(c.consigneeEmail), consigneeAddress: text(c.consigneeAddress), organisation: text(c.organisation),
      deliveryStartAfter: text(c.deliveryStartAfter), deliveryCompletedBy: text(c.deliveryCompletedBy), pdfFilename: text(c.pdfFilename),
      products: Array.isArray(products) ? products : [],
    });
    return await link(orderGuid, `Draft order created for Contract #${workflow.contractNumber || ""}`);
  } catch (err) {
    // An order for this contract number already exists (made by hand from the Contracts tab): just link to it.
    if (err.existingOrderGuid) return await link(err.existingOrderGuid, `Linked to the existing order for Contract #${workflow.contractNumber || ""}`);
    const reason = String(err.message || "unknown error").slice(0, 300);
    console.error("[contractWorkflow] draft order failed:", reason);
    await logEvent(mysqlPool, workflow.guid, null, "draft-failed", `Draft order could not be created: ${reason}`, "system");
    await notifyAdminsAnd(mysqlPool, workflow, [workflow.startedBy], "Draft order not created",
      `Contract #${workflow.contractNumber || ""} is confirmed but its draft order could not be created: ${reason}`, "warning");
    return { error: reason };
  }
}

// "Create draft order" on the board: tries again after the cause (usually a product missing from Item Master) is fixed.
export async function retryDraftOrder({ workflowGuid, user }) {
  await ensureWorkflowTables();
  const [[workflow]] = await mysqlPool.query("SELECT * FROM contract_workflows WHERE guid = ? AND companyGuid = ?", [workflowGuid, user.companyId]);
  if (!workflow) throw new ApiError(404, "Workflow not found.");
  const [[openAuto]] = await mysqlPool.query("SELECT stageType FROM contract_workflow_steps WHERE workflowGuid = ? AND status = 'Open' AND (stageType IN ('draft','confirm') OR finishWhen IN ('draftExists','orderConfirmed','orderChoice') OR startAction = 'createDraft') LIMIT 1", [workflowGuid]);
  if (workflow.status !== "Confirmed" && !openAuto) throw new ApiError(400, "The contract is not confirmed yet.");
  if (workflow.orderGuid) throw new ApiError(400, "The draft order already exists.");
  if (!isWorkflowAdmin(user)) {
    const [[last]] = await mysqlPool.query("SELECT assigneeGuid, completedBy FROM contract_workflow_steps WHERE workflowGuid = ? ORDER BY stageNo DESC LIMIT 1", [workflowGuid]);
    if (!last || (last.assigneeGuid !== user.id && last.completedBy !== user.id)) throw new ApiError(403, "Only an admin or the employee who confirmed the contract can create the draft order.");
  }
  const result = await createDraftForWorkflow({ workflowGuid, user, force: !!openAuto });
  if (result?.error) throw new ApiError(400, result.error);
  if (openAuto) { try { await advanceAutoStages(workflowGuid, workflow.companyGuid); } catch (err) { console.error("[contractWorkflow] auto stages:", err.message); } }
  return result;
}

// Called from PUT /api/tasks/[id] when a workflow task is marked Done.
export async function completeStepFromTask(stepGuid, user) {
  await ensureWorkflowTables();
  const [[step]] = await mysqlPool.query("SELECT workflowGuid, stageType, finishWhen FROM contract_workflow_steps WHERE guid = ?", [stepGuid]);
  if (!step) return;
  if (isAuto(step) || behaviorOf(step).finishWhen === "orderChoice") return; // these finish when the order moves on, not when someone ticks the task
  try {
    await completeStep({ workflowGuid: step.workflowGuid, user, fromTask: true });
  } catch (err) {
    console.error("[contractWorkflow] task done could not advance the workflow:", err.message);
  }
}

export async function rejectWorkflow({ workflowGuid, user, reason }) {
  await ensureWorkflowTables();
  const why = String(reason || "").trim().slice(0, 500);
  if (!why) throw new ApiError(400, "Please give a reason for rejecting.");
  const conn = await mysqlPool.getConnection();
  try {
    await conn.beginTransaction();
    const { workflow, step } = await loadWorkflow(conn, workflowGuid, user.companyId);
    if (!step || !OPEN_STATES.includes(workflow.status)) throw new ApiError(400, "This workflow is already finished.");
    if (!isWorkflowAdmin(user) && step.assigneeGuid !== user.id) throw new ApiError(403, "Only the employee this stage is assigned to (or an admin) can reject it.");
    assertStepAllows(step, "reject", "Reject");
    await conn.query("UPDATE contract_workflow_steps SET status = 'Closed', outcome = 'Rejected', completedAt = NOW(), completedBy = ?, note = ? WHERE guid = ?", [user.id, why, step.guid]);
    await closeTask(conn, step.taskGuid);
    await conn.query("UPDATE contract_workflows SET status = 'Rejected', completedAt = NOW(), endNote = ? WHERE guid = ?", [why, workflow.guid]);
    await logEvent(conn, workflow.guid, step.stageNo, "rejected", `Rejected at ${step.name}: ${why}`, user.username);
    await notifyAdminsAnd(conn, workflow, [workflow.startedBy], "Contract rejected", `Contract #${workflow.contractNumber || ""} was rejected at ${step.name}: ${why}`, "warning");
    await conn.commit();
    broadcastRealtimeEvent(workflow.companyGuid, "contractWorkflow");
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

// Admin: hand the open stage to another employee (also used to assign a stage that had nobody).
export async function reassignStep({ workflowGuid, user, newUserGuid }) {
  await ensureWorkflowTables();
  if (!isWorkflowAdmin(user)) throw new ApiError(403, "Only an admin can assign or reassign a stage.");
  if (!newUserGuid) throw new ApiError(400, "Choose an employee.");
  const [[target]] = await mysqlPool.query("SELECT userid, username, fullName FROM users WHERE userid = ?", [newUserGuid]);
  if (!target) throw new ApiError(404, "Employee not found.");
  const conn = await mysqlPool.getConnection();
  try {
    await conn.beginTransaction();
    const { workflow, step } = await loadWorkflow(conn, workflowGuid, user.companyId);
    if (!step || !OPEN_STATES.includes(workflow.status)) throw new ApiError(400, "This workflow is already finished.");
    if (step.assigneeGuid) assertStepAllows(step, "reassign", "Reassign"); // assigning an unassigned stage is always allowed
    const previous = step.assigneeGuid;
    await conn.query("UPDATE contract_workflow_steps SET assigneeGuid = ? WHERE guid = ?", [newUserGuid, step.guid]);
    if (step.taskGuid) {
      await conn.query("DELETE FROM task_assignees WHERE taskGuid = ?", [step.taskGuid]);
      await conn.query("INSERT INTO task_assignees (taskGuid, userGuid) VALUES (?, ?)", [step.taskGuid, newUserGuid]);
      await createNotification(conn, {
        targetUserGuid: newUserGuid, title: "Contract workflow task",
        message: `${step.name}: Contract #${workflow.contractNumber || ""} was assigned to you.`,
        type: "info", priority: "high", link: "/tasks", companyGuid: workflow.companyGuid,
      });
    } else {
      await createStepTask(conn, { workflow, step: { guid: step.guid, name: step.name, maxDays: step.maxDays, finishWhen: step.finishWhen }, assigneeGuid: newUserGuid, assignedBy: user.id, title: `Contract #${workflow.contractNumber || ""} - ${step.name}` });
    }
    if (workflow.status === "Needs assignment") await conn.query("UPDATE contract_workflows SET status = 'Running' WHERE guid = ?", [workflow.guid]);
    if (previous && previous !== newUserGuid) {
      await createNotification(conn, { targetUserGuid: previous, title: "Contract workflow task moved", message: `${step.name} for Contract #${workflow.contractNumber || ""} was reassigned to someone else.`, type: "info", priority: "low", link: LINK, companyGuid: workflow.companyGuid });
    }
    await logEvent(conn, workflow.guid, step.stageNo, "reassigned", `${step.name} assigned to ${target.fullName || target.username}`, user.username);
    await conn.commit();
    broadcastRealtimeEvent(workflow.companyGuid, "contractWorkflow");
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

// Admin: give the open stage more days (reason required). Also brings an Expired workflow back to Running.
export async function extendStep({ workflowGuid, user, days, reason }) {
  await ensureWorkflowTables();
  if (!isWorkflowAdmin(user)) throw new ApiError(403, "Only an admin can extend a deadline.");
  const extra = Math.floor(Number(days));
  if (!(extra >= 1 && extra <= 60)) throw new ApiError(400, "Extend by 1 to 60 days.");
  const why = String(reason || "").trim().slice(0, 500);
  if (!why) throw new ApiError(400, "Please give a reason for extending.");
  const conn = await mysqlPool.getConnection();
  try {
    await conn.beginTransaction();
    const { workflow, step } = await loadWorkflow(conn, workflowGuid, user.companyId);
    if (!step || !OPEN_STATES.includes(workflow.status)) throw new ApiError(400, "This workflow is already finished.");
    assertStepAllows(step, "extend", "Extend deadline");
    await conn.query("UPDATE contract_workflow_steps SET dueAt = DATE_ADD(GREATEST(dueAt, NOW()), INTERVAL ? DAY), lateNotifiedAt = NULL, reminderSentAt = NULL WHERE guid = ?", [extra, step.guid]);
    if (step.taskGuid) await conn.query("UPDATE tasks SET deadline = (SELECT dueAt FROM contract_workflow_steps WHERE guid = ?), overdueNotifiedAt = NULL WHERE guid = ?", [step.guid, step.taskGuid]);
    if (workflow.status === "Expired") await conn.query("UPDATE contract_workflows SET status = 'Running' WHERE guid = ?", [workflow.guid]);
    await logEvent(conn, workflow.guid, step.stageNo, "extended", `${step.name} extended by ${extra} day${extra === 1 ? "" : "s"}: ${why}`, user.username);
    if (step.assigneeGuid) {
      await createNotification(conn, { targetUserGuid: step.assigneeGuid, title: "Deadline extended", message: `${step.name} for Contract #${workflow.contractNumber || ""} now has ${extra} more day${extra === 1 ? "" : "s"}.`, type: "info", priority: "low", link: LINK, companyGuid: workflow.companyGuid });
    }
    await conn.commit();
    broadcastRealtimeEvent(workflow.companyGuid, "contractWorkflow");
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

export async function cancelWorkflow({ workflowGuid, user, reason }) {
  await ensureWorkflowTables();
  if (!isWorkflowAdmin(user)) throw new ApiError(403, "Only an admin can cancel a workflow.");
  const why = String(reason || "").trim().slice(0, 500);
  if (!why) throw new ApiError(400, "Please give a reason for cancelling.");
  const conn = await mysqlPool.getConnection();
  try {
    await conn.beginTransaction();
    const { workflow, step } = await loadWorkflow(conn, workflowGuid, user.companyId);
    if (![...OPEN_STATES, "On Hold"].includes(workflow.status)) throw new ApiError(400, "This workflow is already finished.");
    if (step) assertStepAllows(step, "cancel", "Cancel workflow");
    if (step) {
      await conn.query("UPDATE contract_workflow_steps SET status = 'Closed', outcome = 'Cancelled', completedAt = NOW(), completedBy = ?, note = ? WHERE guid = ?", [user.id, why, step.guid]);
      await closeTask(conn, step.taskGuid);
    }
    await conn.query("UPDATE contract_workflows SET status = 'Cancelled', completedAt = NOW(), endNote = ? WHERE guid = ?", [why, workflow.guid]);
    await logEvent(conn, workflow.guid, step?.stageNo, "cancelled", `Workflow cancelled: ${why}`, user.username);
    await conn.commit();
    broadcastRealtimeEvent(workflow.companyGuid, "contractWorkflow");
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

// Admin: pause a workflow (e.g. the client asked to wait). The open stage keeps the time it had left, its task loses
// its deadline so it does not show Overdue, and nothing is flagged late until Resume.
export async function holdWorkflow({ workflowGuid, user, reason }) {
  await ensureWorkflowTables();
  if (!isWorkflowAdmin(user)) throw new ApiError(403, "Only an admin can put a workflow on hold.");
  const why = String(reason || "").trim().slice(0, 500);
  if (!why) throw new ApiError(400, "Please give a reason for putting it on hold.");
  const conn = await mysqlPool.getConnection();
  try {
    await conn.beginTransaction();
    const { workflow, step } = await loadWorkflow(conn, workflowGuid, user.companyId);
    if (!step || !OPEN_STATES.includes(workflow.status)) throw new ApiError(400, "Only a running workflow can be put on hold.");
    assertStepAllows(step, "hold", "Hold");
    await conn.query("UPDATE contract_workflow_steps SET holdSeconds = GREATEST(TIMESTAMPDIFF(SECOND, NOW(), dueAt), 0) WHERE guid = ?", [step.guid]);
    if (step.taskGuid) await conn.query("UPDATE tasks SET deadline = NULL WHERE guid = ?", [step.taskGuid]);
    await conn.query("UPDATE contract_workflows SET status = 'On Hold' WHERE guid = ?", [workflow.guid]);
    await logEvent(conn, workflow.guid, step.stageNo, "hold", `Put on hold: ${why}`, user.username);
    if (step.assigneeGuid) {
      await createNotification(conn, { targetUserGuid: step.assigneeGuid, title: "Contract on hold", message: `Contract #${workflow.contractNumber || ""} was put on hold: ${why}`, type: "info", priority: "low", link: LINK, companyGuid: workflow.companyGuid });
    }
    await conn.commit();
    broadcastRealtimeEvent(workflow.companyGuid, "contractWorkflow");
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

export async function resumeWorkflow({ workflowGuid, user }) {
  await ensureWorkflowTables();
  if (!isWorkflowAdmin(user)) throw new ApiError(403, "Only an admin can resume a workflow.");
  const conn = await mysqlPool.getConnection();
  try {
    await conn.beginTransaction();
    const { workflow, step } = await loadWorkflow(conn, workflowGuid, user.companyId);
    if (!step || workflow.status !== "On Hold") throw new ApiError(400, "This workflow is not on hold.");
    await conn.query(
      "UPDATE contract_workflow_steps SET dueAt = DATE_ADD(NOW(), INTERVAL COALESCE(holdSeconds, 0) SECOND), holdSeconds = NULL, lateNotifiedAt = NULL, reminderSentAt = NULL WHERE guid = ?",
      [step.guid]
    );
    if (step.taskGuid) await conn.query("UPDATE tasks SET deadline = (SELECT dueAt FROM contract_workflow_steps WHERE guid = ?), overdueNotifiedAt = NULL WHERE guid = ?", [step.guid, step.taskGuid]);
    await conn.query("UPDATE contract_workflows SET status = ? WHERE guid = ?", [step.assigneeGuid ? "Running" : "Needs assignment", workflow.guid]);
    await logEvent(conn, workflow.guid, step.stageNo, "resume", "Resumed - the stage has its remaining time back", user.username);
    if (step.assigneeGuid) {
      await createNotification(conn, { targetUserGuid: step.assigneeGuid, title: "Contract resumed", message: `Contract #${workflow.contractNumber || ""} is active again (${step.name}).`, type: "info", priority: "high", link: LINK, companyGuid: workflow.companyGuid });
    }
    await conn.commit();
    broadcastRealtimeEvent(workflow.companyGuid, "contractWorkflow");
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

// Admin: re-open the previous stage (a stage was confirmed by mistake). The current stage is closed, and the previous
// stage starts again for the same employee with its full time.
export async function sendBackStep({ workflowGuid, user, reason }) {
  await ensureWorkflowTables();
  if (!isWorkflowAdmin(user)) throw new ApiError(403, "Only an admin can send a contract back a stage.");
  const why = String(reason || "").trim().slice(0, 500);
  if (!why) throw new ApiError(400, "Please give a reason for sending it back.");
  const conn = await mysqlPool.getConnection();
  try {
    await conn.beginTransaction();
    const { workflow, step } = await loadWorkflow(conn, workflowGuid, user.companyId);
    if (!step || !OPEN_STATES.includes(workflow.status)) throw new ApiError(400, "Only a running workflow can be sent back.");
    assertStepAllows(step, "sendback", "Send back a stage");
    if (step.stageNo <= 1) throw new ApiError(400, "This is the first stage, there is nothing before it.");
    const [[prev]] = await conn.query(
      "SELECT name, assigneeGuid, maxDays, allowedActions, hiddenActions, stageType, afterConfirm, finishWhen, finishValue, startAction, reminderMail, customButtons, requireDocument FROM contract_workflow_steps WHERE workflowGuid = ? AND stageNo = ? ORDER BY startedAt DESC LIMIT 1",
      [workflow.guid, step.stageNo - 1]
    );
    if (!prev) throw new ApiError(400, "The previous stage was not found.");
    await conn.query("UPDATE contract_workflow_steps SET status = 'Closed', outcome = 'Sent back', completedAt = NOW(), completedBy = ?, note = ? WHERE guid = ?", [user.id, why, step.guid]);
    await closeTask(conn, step.taskGuid);
    await logEvent(conn, workflow.guid, step.stageNo, "sent-back", `Sent back from ${step.name} to ${prev.name}: ${why}`, user.username);
    await openStep(conn, workflow, { name: prev.name, assigneeGuid: prev.assigneeGuid, backupGuid: null, maxDays: prev.maxDays, allowedActions: prev.allowedActions, hiddenActions: prev.hiddenActions, stageType: prev.stageType, afterConfirm: prev.afterConfirm, finishWhen: prev.finishWhen, finishValue: prev.finishValue, startAction: prev.startAction, reminderMail: prev.reminderMail, customButtons: prev.customButtons, requireDocument: prev.requireDocument }, step.stageNo - 1, user.id, user.username);
    await conn.commit();
    broadcastRealtimeEvent(workflow.companyGuid, "contractWorkflow");
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

// Moves one open stage to another employee on the system's own decision (no admin click): the task follows, the new
// employee, the old one and the admins are told, and the history says why. `extendOneDay` gives the backup a fresh day
// when the stage was already late. Safe against two checks running at once (the UPDATE only counts when the owner is unchanged).
async function autoMoveStep(s, toGuid, reason, extendOneDay) {
  const conn = await mysqlPool.getConnection();
  try {
    await conn.beginTransaction();
    const [res] = await conn.query(
      `UPDATE contract_workflow_steps SET assigneeGuid = ?, backupMovedAt = NOW()${extendOneDay ? ", dueAt = DATE_ADD(NOW(), INTERVAL 1 DAY), lateNotifiedAt = NULL, reminderSentAt = NULL" : ""} WHERE guid = ? AND status = 'Open' AND assigneeGuid = ?`,
      [toGuid, s.guid, s.assigneeGuid]
    );
    if (!res.affectedRows) { await conn.rollback(); return; }
    if (s.taskGuid) {
      await conn.query("DELETE FROM task_assignees WHERE taskGuid = ?", [s.taskGuid]);
      await conn.query("INSERT INTO task_assignees (taskGuid, userGuid) VALUES (?, ?)", [s.taskGuid, toGuid]);
      if (extendOneDay) await conn.query("UPDATE tasks SET deadline = (SELECT dueAt FROM contract_workflow_steps WHERE guid = ?), overdueNotifiedAt = NULL WHERE guid = ?", [s.guid, s.taskGuid]);
    }
    if (extendOneDay && s.status === "Expired") await conn.query("UPDATE contract_workflows SET status = 'Running' WHERE guid = ?", [s.workflowGuid]);
    const [names] = await conn.query("SELECT userid, fullName, username FROM users WHERE userid IN (?)", [[s.assigneeGuid, toGuid]]);
    const nameOf = (g) => { const u = names.find((x) => x.userid === g); return u ? (u.fullName || u.username) : "an employee"; };
    await logEvent(conn, s.workflowGuid, s.stageNo, "backup-used", `${s.name} moved from ${nameOf(s.assigneeGuid)} to the backup ${nameOf(toGuid)}: ${reason}`, "system");
    await createNotification(conn, { targetUserGuid: toGuid, title: "Contract workflow task for you", message: `${s.name}: Contract #${s.contractNumber || ""} was given to you as the backup (${reason}).`, type: "warning", priority: "high", link: "/tasks", companyGuid: s.companyGuid });
    await createNotification(conn, { targetUserGuid: s.assigneeGuid, title: "Contract task moved to the backup", message: `${s.name} for Contract #${s.contractNumber || ""} was moved to the backup employee (${reason}).`, type: "info", priority: "low", link: LINK, companyGuid: s.companyGuid });
    await createNotification(conn, { targetRole: "Admin", title: "Contract moved to the backup employee", message: `${s.name} for Contract #${s.contractNumber || ""}: ${nameOf(s.assigneeGuid)} to ${nameOf(toGuid)} (${reason}).`, type: "info", priority: "low", link: LINK, companyGuid: s.companyGuid });
    await conn.commit();
    broadcastRealtimeEvent(s.companyGuid, "contractWorkflow");
  } catch (err) {
    await conn.rollback();
    console.error("[contractWorkflow] could not move the stage to the backup:", err.message);
  } finally {
    conn.release();
  }
}

// A stage whose employee cannot work on it (account gone, no access, on leave) or is too late goes to the stage's backup
// employee. Late rule: after `backupAfterLateDays` days past the deadline (Workflow Setup, 0 = off, default 1), once per stage.
async function failoverToBackup(companyGuid) {
  const stages = await getActiveStages(mysqlPool, companyGuid);
  if (!stages.some((st) => st.backupGuid || (st.assignees || []).some((a) => a.backupGuid))) return;
  const [[settings]] = await mysqlPool.query("SELECT backupAfterLateDays FROM workflow_settings WHERE companyGuid = ?", [companyGuid]);
  const lateDays = settings ? Number(settings.backupAfterLateDays) || 0 : 1;

  const [open] = await mysqlPool.query(
    `SELECT s.guid, s.name, s.stageNo, s.assigneeGuid, s.taskGuid, s.dueAt, s.backupMovedAt, w.guid AS workflowGuid, w.contractNumber, w.companyGuid, w.status
     FROM contract_workflow_steps s JOIN contract_workflows w ON w.guid = s.workflowGuid
     WHERE w.companyGuid = ? AND s.status = 'Open' AND w.status IN ('Running', 'Expired') AND s.assigneeGuid IS NOT NULL`,
    [companyGuid]
  );
  for (const s of open) {
    const backup = backupOf(stages[s.stageNo - 1], s.assigneeGuid);
    if (!backup || backup === s.assigneeGuid) continue;
    const gone = await unavailableReason(mysqlPool, companyGuid, s.assigneeGuid);
    const veryLate = lateDays > 0 && !s.backupMovedAt && s.dueAt && new Date(s.dueAt).getTime() < Date.now() - lateDays * 86400000;
    if (!gone && !veryLate) continue;
    if (await unavailableReason(mysqlPool, companyGuid, backup)) continue; // the backup cannot take it either
    await autoMoveStep(s, backup, gone ? `the employee ${gone}` : `it is ${lateDays} day${lateDays === 1 ? "" : "s"} or more past its deadline`, !gone);
  }
}

const fmtDue = (d) => (d ? new Date(d).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "its deadline");
// The "Reminder mail" of a stage: the same reminder as the notification, also by mail to the stage's employee. Goes through
// "Mails to approve" when that is switched on for workflow reminders. A mail problem never stops the timers.
async function mailReminder(s, subject, message) {
  try {
    const [[u]] = await mysqlPool.query("SELECT email FROM users WHERE userid = ?", [s.assigneeGuid]);
    if (!u?.email) return;
    await sendOrAsk({
      kind: "workflow_reminder", companyGuid: s.companyGuid, purpose: "general", to: u.email, subject,
      bodyHtml: `<p>${message.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</p><p>Open <b>Contract Workflow</b> in the inventory system to take it forward.</p><p style="color:#64748b;font-size:12px">This is an automatic reminder.</p>`,
    });
    await logEvent(mysqlPool, s.workflowGuid, s.stageNo, "reminder-mail", `Reminder mail sent to the employee: ${subject}`, "system");
  } catch (err) {
    console.error("[contractWorkflow] reminder mail failed:", err.message);
  }
}

// Piggybacked on board reads (same lazy approach as the Tasks overdue notice, no cron): a stage past its due date is
// flagged once, the employee and admins are told, and a last-stage workflow that ran out of time becomes Expired.
export async function runWorkflowTimers(companyGuid) {
  await ensureWorkflowTables();
  await failoverToBackup(companyGuid);

  // One reminder per stage, in the last day before its deadline (stages of one day or less would be "due soon" from
  // the start, so they get none). A workflow On Hold is left alone: its clock is stopped.
  const [soon] = await mysqlPool.query(
    `SELECT s.guid, s.name, s.stageNo, s.assigneeGuid, s.dueAt, s.reminderMail, w.guid AS workflowGuid, w.contractNumber, w.companyGuid
     FROM contract_workflow_steps s JOIN contract_workflows w ON w.guid = s.workflowGuid
     WHERE w.companyGuid = ? AND s.status = 'Open' AND w.status = 'Running' AND s.assigneeGuid IS NOT NULL AND s.maxDays > 1
       AND s.reminderSentAt IS NULL AND s.dueAt > NOW() AND s.dueAt <= DATE_ADD(NOW(), INTERVAL 1 DAY)`,
    [companyGuid]
  );
  for (const s of soon) {
    await mysqlPool.query("UPDATE contract_workflow_steps SET reminderSentAt = NOW() WHERE guid = ?", [s.guid]);
    await logEvent(mysqlPool, s.workflowGuid, s.stageNo, "reminder", `${s.name} is due within a day`, "system");
    await createNotification(mysqlPool, {
      targetUserGuid: s.assigneeGuid, title: "Contract stage due tomorrow",
      message: `${s.name} for Contract #${s.contractNumber || ""} is due within a day.`,
      type: "warning", priority: "high", link: "/tasks", companyGuid: s.companyGuid,
    });
    if (s.reminderMail) await mailReminder(s, "Contract stage due tomorrow", `${s.name} for Contract #${s.contractNumber || ""} is due within a day (by ${fmtDue(s.dueAt)}).`);
  }

  const [late] = await mysqlPool.query(
    `SELECT s.guid, s.name, s.stageNo, s.assigneeGuid, s.dueAt, s.reminderMail, w.guid AS workflowGuid, w.contractNumber, w.companyGuid, w.status
     FROM contract_workflow_steps s JOIN contract_workflows w ON w.guid = s.workflowGuid
     WHERE w.companyGuid = ? AND s.status = 'Open' AND s.dueAt < NOW() AND s.lateNotifiedAt IS NULL AND w.status IN ('Running', 'Needs assignment')`,
    [companyGuid]
  );
  if (late.length === 0) return;
  const totalStages = (await getActiveStages(mysqlPool, companyGuid)).length;
  for (const s of late) {
    await mysqlPool.query("UPDATE contract_workflow_steps SET lateNotifiedAt = NOW() WHERE guid = ?", [s.guid]);
    const isLast = s.stageNo >= totalStages;
    if (isLast) await mysqlPool.query("UPDATE contract_workflows SET status = 'Expired' WHERE guid = ? AND status = 'Running'", [s.workflowGuid]);
    await logEvent(mysqlPool, s.workflowGuid, s.stageNo, isLast ? "expired" : "late", isLast ? `${s.name} ran out of time - client confirmation is overdue` : `${s.name} is late`, "system");
    await notifyAdminsAnd(mysqlPool, s, [s.assigneeGuid], isLast ? "Contract confirmation overdue" : "Contract stage is late",
      `${s.name} for Contract #${s.contractNumber || ""} is past its deadline.${isLast ? " Extend it or cancel the workflow." : ""}`, "warning");
    if (s.reminderMail) await mailReminder(s, "Contract stage is late", `${s.name} for Contract #${s.contractNumber || ""} is past its deadline (${fmtDue(s.dueAt)}).`);
  }
}


// ============ stages that follow the order (draft / confirm / billing / dispatch) ============
// The order's own status is the source of truth: a stage of one of these types is finished by the engine when the order has
// moved on, so nobody ticks anything twice. It runs after a stage is completed, when the board is opened, and on a timer.
const BEFORE_BILLING = ["Draft", "Pending", "Order Confirmed", "Order On Hold", "Order Not Confirmed"];
const IN_BILLING = ["Send for Billing", "Send for Billing (Hold)"];

async function orderOf(workflow) {
  if (!workflow.orderGuid) return null;
  const [[o]] = await mysqlPool.query(
    "SELECT o.guid, o.status, o.isDeleted, ol.logisticsStatus FROM orders o LEFT JOIN order_logistics ol ON ol.orderGuid = o.guid WHERE o.guid = ? AND o.companyGuid = ?",
    [workflow.orderGuid, workflow.companyGuid]
  );
  return o || null;
}

export async function advanceAutoStages(workflowGuid, companyGuid) {
  for (let round = 0; round < 8; round++) {
    const [[workflow]] = await mysqlPool.query("SELECT * FROM contract_workflows WHERE guid = ? AND companyGuid = ?", [workflowGuid, companyGuid]);
    if (!workflow || !OPEN_STATES.includes(workflow.status)) return;
    const [[step]] = await mysqlPool.query("SELECT * FROM contract_workflow_steps WHERE workflowGuid = ? AND status = 'Open' ORDER BY stageNo DESC LIMIT 1", [workflowGuid]);
    if (!step || !isAuto(step)) return;
    const { finishWhen, finishValue, startAction } = behaviorOf(step);
    const system = { id: workflow.startedBy || null, username: "workflow", companyId: companyGuid, role: "Admin" };

    // a stage that starts by making the draft order, or that waits for the order to be confirmed, needs the order: make it
    // (or link the one that exists) when it is not there yet
    let current = workflow;
    if ((startAction === "createDraft" || finishWhen === "draftExists" || finishWhen === "orderConfirmed") && !workflow.orderGuid) {
      // a failed attempt is not repeated by the timer for a few hours (it would flood the history and the admins); the board's button tries again at once
      const [[recent]] = await mysqlPool.query("SELECT COUNT(*) AS n FROM contract_workflow_events WHERE workflowGuid = ? AND type = 'draft-failed' AND createdAt > DATE_SUB(NOW(), INTERVAL 6 HOUR)", [workflowGuid]);
      if (Number(recent.n)) return;
      const made = await createDraftForWorkflow({ workflowGuid, user: system, force: true });
      if (made?.error || !made) return;
      [[current]] = await mysqlPool.query("SELECT * FROM contract_workflows WHERE guid = ?", [workflowGuid]);
    }
    const order = await orderOf(current);
    const live = !!order && !order.isDeleted && !/cancel/i.test(order.status || "");

    let satisfied = false;
    if (finishWhen === "draftExists") satisfied = !!current.orderGuid;
    else if (finishWhen === "orderConfirmed" || finishWhen === "orderChoice") satisfied = live && order.status !== "Draft";
    else if (finishWhen === "billingDone") satisfied = live && !BEFORE_BILLING.includes(order.status) && !IN_BILLING.includes(order.status);
    else if (finishWhen === "dispatchDone") {
      satisfied = live && (["Dispatched", "Completed"].includes(order.status) || (!!order.logisticsStatus && order.logisticsStatus !== "Packing in Process" && !BEFORE_BILLING.includes(order.status) && !IN_BILLING.includes(order.status)));
    } else if (finishWhen === "orderStatus") satisfied = live && listOf(finishValue).includes(String(order.status || "").toLowerCase());
    else if (finishWhen === "logisticsStatus") satisfied = live && listOf(finishValue).includes(String(order.logisticsStatus || "").toLowerCase());
    if (!satisfied) return;

    try {
      await completeStep({ workflowGuid, user: system, system: true, noAdvance: true });
    } catch (err) {
      console.error("[contractWorkflow] could not finish an automatic stage:", err.message);
      return;
    }
  }
}

// One pass over every running workflow of a company that is waiting on an order-following stage.
export async function syncWorkflowOrderStages(companyGuid) {
  await ensureWorkflowTables();
  const [rows] = await mysqlPool.query(
    `SELECT DISTINCT s.workflowGuid FROM contract_workflow_steps s JOIN contract_workflows w ON w.guid = s.workflowGuid
     WHERE w.companyGuid = ? AND s.status = 'Open' AND s.finishWhen IS NOT NULL AND s.finishWhen <> 'manual' AND w.status IN ('Running', 'Needs assignment', 'Expired') LIMIT 200`,
    [companyGuid]
  );
  for (const r of rows) {
    try { await advanceAutoStages(r.workflowGuid, companyGuid); } catch (err) { console.error("[contractWorkflow] auto stage failed:", err.message); }
  }
  return { checked: rows.length };
}
