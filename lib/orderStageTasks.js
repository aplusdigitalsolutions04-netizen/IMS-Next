import { randomUUID } from "crypto";
import { mysqlPool } from "./db";
import { createNotification } from "./notifications";
import { ensureWorkflowTables } from "./contractWorkflowMigration";
import { getDefaultTaskStatus, getTerminalTaskStatusValues } from "./tasksMigration";
import { broadcastRealtimeEvent } from "./realtimeEvents";
import { sendOrAsk } from "./mailApprovals";
import { sendText as sendWhatsappText, getStatus as whatsappStatus } from "./whatsapp/service";
import { ApiError } from "./auth";
import { pickAssignee, unavailableReason, syncWorkflowOrderStages } from "./contractWorkflow";

// After the draft order of a contract workflow is confirmed, the order goes on to Billing and then Dispatch. This module
// gives each of those two steps an owner, a task, a deadline and a daily target, all set in Workflow Setup:
//   Billing  starts when the order is "Send for Billing" and is finished when Billing sends it for packing (status Billed).
//   Dispatch starts then and is finished when the order leaves "Packing in Process" (it is dispatched).
// Tasks are made and closed automatically; nothing here changes how Billing or Dispatch themselves work. Only orders made
// by a contract workflow are followed. A person can still create or finish any task by hand in the Tasks tab.
//
// The status of the order is the source of truth, so instead of hooking every place an order status changes, a sync reads
// the orders and brings the tasks in line. It runs on a timer in the server (instrumentation.js) and when the board is opened.

let ensured = false;
export async function ensureOrderStageTables() {
  if (ensured) return;
  await ensureWorkflowTables();
  await mysqlPool.query(`
    CREATE TABLE IF NOT EXISTS order_stage_settings (
      companyGuid CHAR(36) NOT NULL PRIMARY KEY,
      enabled TINYINT(1) NOT NULL DEFAULT 0,
      billingAssigneeGuid VARCHAR(36) NULL,
      billingBackupGuid VARCHAR(36) NULL,
      billingMaxDays INT NOT NULL DEFAULT 1,
      billingDailyTarget INT NOT NULL DEFAULT 0,
      dispatchAssigneeGuid VARCHAR(36) NULL,
      dispatchBackupGuid VARCHAR(36) NULL,
      dispatchMode VARCHAR(12) NOT NULL DEFAULT 'perOrder',
      dispatchMaxDays INT NOT NULL DEFAULT 3,
      dispatchDailyTarget INT NOT NULL DEFAULT 0,
      emailAlerts TINYINT(1) NOT NULL DEFAULT 1,
      checkHour INT NOT NULL DEFAULT 18,
      updatedAt DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  try { await mysqlPool.query("ALTER TABLE order_stage_settings ADD COLUMN whatsappAlerts TINYINT(1) NOT NULL DEFAULT 0"); }
  catch (err) { if (err.code !== "ER_DUP_FIELDNAME") throw err; }
  await mysqlPool.query(`
    CREATE TABLE IF NOT EXISTS order_stage_tasks (
      guid CHAR(36) NOT NULL PRIMARY KEY,
      companyGuid CHAR(36) NOT NULL,
      workflowGuid CHAR(36) NOT NULL,
      orderGuid CHAR(36) NOT NULL,
      orderRef VARCHAR(150) NULL,
      stage VARCHAR(10) NOT NULL,
      assigneeGuid VARCHAR(36) NULL,
      taskGuid CHAR(36) NULL,
      startedAt DATETIME DEFAULT CURRENT_TIMESTAMP,
      dueAt DATETIME NULL,
      doneAt DATETIME NULL,
      closedReason VARCHAR(20) NULL,
      reminderSentAt DATETIME NULL,
      lateNotifiedAt DATETIME NULL,
      UNIQUE KEY uq_ost_order_stage (orderGuid, stage),
      INDEX idx_ost_company (companyGuid, stage, doneAt)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  await mysqlPool.query(`
    CREATE TABLE IF NOT EXISTS order_stage_checks (
      companyGuid CHAR(36) NOT NULL,
      day DATE NOT NULL,
      stage VARCHAR(10) NOT NULL,
      PRIMARY KEY (companyGuid, day, stage)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  ensured = true;
}

const DEFAULTS = {
  enabled: false, billingAssigneeGuid: "", billingBackupGuid: "", billingMaxDays: 1, billingDailyTarget: 0,
  dispatchAssigneeGuid: "", dispatchBackupGuid: "", dispatchMode: "perOrder", dispatchMaxDays: 3, dispatchDailyTarget: 0,
  emailAlerts: true, whatsappAlerts: false, checkHour: 18,
};

export async function getOrderStageSettings(companyGuid) {
  await ensureOrderStageTables();
  const [[row]] = await mysqlPool.query("SELECT * FROM order_stage_settings WHERE companyGuid = ?", [companyGuid]);
  if (!row) return { ...DEFAULTS };
  return {
    enabled: !!row.enabled,
    billingAssigneeGuid: row.billingAssigneeGuid || "", billingBackupGuid: row.billingBackupGuid || "",
    billingMaxDays: row.billingMaxDays, billingDailyTarget: row.billingDailyTarget,
    dispatchAssigneeGuid: row.dispatchAssigneeGuid || "", dispatchBackupGuid: row.dispatchBackupGuid || "",
    dispatchMode: row.dispatchMode, dispatchMaxDays: row.dispatchMaxDays, dispatchDailyTarget: row.dispatchDailyTarget,
    emailAlerts: !!row.emailAlerts, whatsappAlerts: !!row.whatsappAlerts, checkHour: row.checkHour,
  };
}

const intIn = (v, min, max, label) => {
  const n = Math.floor(Number(v));
  if (!(n >= min && n <= max)) throw new ApiError(400, `${label} must be between ${min} and ${max}.`);
  return n;
};

export async function saveOrderStageSettings(companyGuid, input) {
  await ensureOrderStageTables();
  const mode = ["perOrder", "daily", "both"].includes(input.dispatchMode) ? input.dispatchMode : "perOrder";
  const v = {
    enabled: input.enabled ? 1 : 0,
    billingAssigneeGuid: input.billingAssigneeGuid || null, billingBackupGuid: input.billingBackupGuid || null,
    billingMaxDays: intIn(input.billingMaxDays ?? 1, 0, 90, "Billing days"),
    billingDailyTarget: intIn(input.billingDailyTarget ?? 0, 0, 5000, "Billing bills per day"),
    dispatchAssigneeGuid: input.dispatchAssigneeGuid || null, dispatchBackupGuid: input.dispatchBackupGuid || null,
    dispatchMode: mode,
    dispatchMaxDays: intIn(input.dispatchMaxDays ?? 3, 0, 90, "Dispatch days"),
    dispatchDailyTarget: intIn(input.dispatchDailyTarget ?? 0, 0, 5000, "Dispatches per day"),
    emailAlerts: input.emailAlerts === false ? 0 : 1,
    whatsappAlerts: input.whatsappAlerts ? 1 : 0,
    checkHour: intIn(input.checkHour ?? 18, 0, 23, "Check hour"),
  };
  await mysqlPool.query(
    `INSERT INTO order_stage_settings (companyGuid, enabled, billingAssigneeGuid, billingBackupGuid, billingMaxDays, billingDailyTarget,
       dispatchAssigneeGuid, dispatchBackupGuid, dispatchMode, dispatchMaxDays, dispatchDailyTarget, emailAlerts, whatsappAlerts, checkHour)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
     ON DUPLICATE KEY UPDATE enabled=VALUES(enabled), billingAssigneeGuid=VALUES(billingAssigneeGuid), billingBackupGuid=VALUES(billingBackupGuid),
       billingMaxDays=VALUES(billingMaxDays), billingDailyTarget=VALUES(billingDailyTarget), dispatchAssigneeGuid=VALUES(dispatchAssigneeGuid),
       dispatchBackupGuid=VALUES(dispatchBackupGuid), dispatchMode=VALUES(dispatchMode), dispatchMaxDays=VALUES(dispatchMaxDays),
       dispatchDailyTarget=VALUES(dispatchDailyTarget), emailAlerts=VALUES(emailAlerts), whatsappAlerts=VALUES(whatsappAlerts), checkHour=VALUES(checkHour)`,
    [companyGuid, v.enabled, v.billingAssigneeGuid, v.billingBackupGuid, v.billingMaxDays, v.billingDailyTarget,
      v.dispatchAssigneeGuid, v.dispatchBackupGuid, v.dispatchMode, v.dispatchMaxDays, v.dispatchDailyTarget, v.emailAlerts, v.whatsappAlerts, v.checkHour]
  );
}

// ---- notifications that also leave the app: an email to the person, so they hear about it with the web app closed.
async function notifyOutside(companyGuid, settings, userGuids, title, message, type = "warning") {
  const ids = [...new Set((userGuids || []).filter(Boolean))];
  if (!ids.length) return;
  for (const g of ids) {
    await createNotification(mysqlPool, { targetUserGuid: g, title, message, type, priority: "high", link: "/tasks", companyGuid });
  }
  if (!settings.emailAlerts && !settings.whatsappAlerts) return;
  let people = [];
  try {
    [people] = await mysqlPool.query("SELECT email, phone FROM users WHERE userid IN (?)", [ids]);
  } catch (err) {
    console.error("[orderStages] could not read the people to alert:", err.message);
    return;
  }
  if (settings.emailAlerts) {
    for (const u of people.filter((p) => p.email)) {
      try {
        await sendOrAsk({
          kind: "order_stage", companyGuid, purpose: "general", to: u.email, subject: title,
          bodyHtml: `<p>${message}</p><p style="color:#64748b;font-size:12px">This is an automatic reminder from the inventory system.</p>`,
        });
      } catch (err) {
        // no mail account set up, or the mail server is down: the in-app notification already went out
        console.error("[orderStages] email not sent:", err.message);
      }
    }
  }
  // IMS's own WhatsApp (QR-linked on the WhatsApp page): only when it is connected right now
  if (settings.whatsappAlerts && (await whatsappStatus()).status === "ready") {
    for (const u of people.filter((p) => p.phone)) {
      try {
        await sendWhatsappText(u.phone, `*${title}*
${message}`, { sentBy: "system" });
      } catch (err) {
        console.error("[orderStages] WhatsApp not sent:", err.message); // the email and the in-app alert are the fallback
      }
    }
  }
}

async function adminGuids(companyGuid) {
  const [rows] = await mysqlPool.query(
    `SELECT DISTINCT u.userid FROM users u LEFT JOIN user_companies uc ON uc.userGuid = u.userid
     WHERE u.role = 'Admin' AND (u.allCompaniesAccess = 1 OR uc.companyGuid = ?)`, [companyGuid]
  );
  return rows.map((r) => String(r.userid));
}

// ---- tasks
async function closeTask(taskGuid) {
  if (!taskGuid) return;
  const terminal = [...(await getTerminalTaskStatusValues())][0];
  if (!terminal) return;
  await mysqlPool.query("UPDATE tasks SET status = ?, completedAt = NOW() WHERE guid = ? AND completedAt IS NULL", [terminal, taskGuid]);
}

const LABEL = { billing: "Billing", dispatch: "Dispatch" };

function stageConfig(settings, stage) {
  if (stage === "billing") {
    return { assigneeGuid: settings.billingAssigneeGuid, backupGuid: settings.billingBackupGuid, days: settings.billingMaxDays };
  }
  const usesDeadline = settings.dispatchMode === "perOrder" || settings.dispatchMode === "both";
  return { assigneeGuid: settings.dispatchAssigneeGuid, backupGuid: settings.dispatchBackupGuid, days: usesDeadline ? settings.dispatchMaxDays : 0 };
}

// `carrySeconds` = time Billing did not use; it is added to Dispatch's deadline (only when Dispatch has a deadline).
async function openStageTask(settings, { companyGuid, wf, order, stage, carrySeconds = 0 }) {
  const cfg = stageConfig(settings, stage);
  const pick = await pickAssignee(mysqlPool, companyGuid, cfg);
  const assignee = pick.assigneeGuid;
  const ref = wf.contractNumber || order.customerName || order.guid;
  const carryMs = cfg.days > 0 && carrySeconds >= 3600 ? Math.floor(carrySeconds) * 1000 : 0;
  const dueSql = cfg.days > 0 ? new Date(Date.now() + cfg.days * 86400000 + carryMs) : null;
  const carryDays = Math.floor(carryMs / 86400000);
  const taskGuid = randomUUID();
  let title = `${LABEL[stage]} - Contract #${ref}`;
  if (assignee) {
    await mysqlPool.query(
      `INSERT INTO tasks (guid, companyGuid, title, description, priority, status, assignedBy, relatedType, relatedId, deadline)
       VALUES (?,?,?,?,?,?,?,?,?,?)`,
      [taskGuid, companyGuid, title.slice(0, 250),
        stage === "billing"
          ? "The order is in Billing. Make the invoice and send it for packing; this task closes by itself when you do."
          : "The order is packed and waiting to be dispatched. This task closes by itself when it is dispatched.",
        "High", await getDefaultTaskStatus(), assignee, "Order", String(ref), dueSql]
    );
    await mysqlPool.query("INSERT INTO task_assignees (taskGuid, userGuid) VALUES (?, ?)", [taskGuid, assignee]);
    await notifyOutside(
      companyGuid, settings, [assignee], `${LABEL[stage]} task`,
      `Contract #${ref} is waiting for ${LABEL[stage].toLowerCase()}${cfg.days > 0 ? ` (due in ${cfg.days} day${cfg.days === 1 ? "" : "s"}${carryDays > 0 ? ` + ${carryDays} day${carryDays === 1 ? "" : "s"} left over from Billing` : ""})` : ""}.`, "info"
    );
  }
  return { taskGuid: assignee ? taskGuid : null, assigneeGuid: assignee, dueAt: dueSql, ref };
}

// Brings the tasks in line with the orders. Safe to run again and again.
// When Billing / Dispatch are stages of the workflow itself (Workflow Setup), those stages do this job and this older follower stays off.
async function hasOrderStagesInWorkflow(companyGuid) {
  const [[r]] = await mysqlPool.query(`SELECT COUNT(*) AS n FROM workflow_stage_config c LEFT JOIN workflow_stage_types t ON t.companyGuid = c.companyGuid AND t.typeKey = c.stageType
     WHERE c.companyGuid = ? AND c.isActive = 1 AND (c.stageType IN ('billing','dispatch') OR t.finishWhen IN ('billingDone','dispatchDone'))`, [companyGuid]);
  return Number(r.n) > 0;
}

export async function syncOrderStageTasks(companyGuid) {
  await ensureOrderStageTables();
  const settings = await getOrderStageSettings(companyGuid);
  if (!settings.enabled || (await hasOrderStagesInWorkflow(companyGuid))) return { skipped: true };

  const [wfs] = await mysqlPool.query(
    "SELECT guid AS workflowGuid, orderGuid, contractNumber FROM contract_workflows WHERE companyGuid = ? AND orderGuid IS NOT NULL", [companyGuid]
  );
  if (!wfs.length) return { orders: 0 };
  const [orders] = await mysqlPool.query(
    `SELECT o.guid, o.status, o.isDeleted, o.customerName, ol.logisticsStatus
     FROM orders o LEFT JOIN order_logistics ol ON ol.orderGuid = o.guid
     WHERE o.companyGuid = ? AND o.guid IN (?)`, [companyGuid, wfs.map((w) => w.orderGuid)]
  );
  const orderBy = new Map(orders.map((o) => [o.guid, o]));
  const [existing] = await mysqlPool.query("SELECT * FROM order_stage_tasks WHERE companyGuid = ? AND orderGuid IN (?)", [companyGuid, wfs.map((w) => w.orderGuid)]);
  const rowBy = new Map(existing.map((r) => [`${r.orderGuid}:${r.stage}`, r]));

  const BEFORE_BILLING = ["Draft", "Pending", "Order Confirmed", "Order On Hold", "Order Not Confirmed"];
  const IN_BILLING = ["Send for Billing", "Send for Billing (Hold)"];
  let changed = 0;

  const finish = async (row, reason) => {
    await mysqlPool.query("UPDATE order_stage_tasks SET doneAt = NOW(), closedReason = ? WHERE guid = ? AND doneAt IS NULL", [reason, row.guid]);
    await closeTask(row.taskGuid);
    changed++;
  };
  const start = async (wf, order, stage, carrySeconds = 0) => {
    const made = await openStageTask(settings, { companyGuid, wf, order, stage, carrySeconds });
    const prev = rowBy.get(`${order.guid}:${stage}`);
    if (prev) {
      await mysqlPool.query(
        "UPDATE order_stage_tasks SET assigneeGuid=?, taskGuid=?, startedAt=NOW(), dueAt=?, doneAt=NULL, closedReason=NULL, reminderSentAt=NULL, lateNotifiedAt=NULL WHERE guid=?",
        [made.assigneeGuid, made.taskGuid, made.dueAt, prev.guid]
      );
    } else {
      await mysqlPool.query(
        `INSERT INTO order_stage_tasks (guid, companyGuid, workflowGuid, orderGuid, orderRef, stage, assigneeGuid, taskGuid, dueAt)
         VALUES (?,?,?,?,?,?,?,?,?)`,
        [randomUUID(), companyGuid, wf.workflowGuid, order.guid, String(made.ref).slice(0, 150), stage, made.assigneeGuid, made.taskGuid, made.dueAt]
      );
    }
    changed++;
  };

  for (const wf of wfs) {
    const order = orderBy.get(wf.orderGuid);
    if (!order) continue;
    const billing = rowBy.get(`${order.guid}:billing`);
    const dispatch = rowBy.get(`${order.guid}:dispatch`);
    const cancelled = !!order.isDeleted || /cancel/i.test(order.status || "");
    const billingOpenNow = IN_BILLING.includes(order.status);
    const pastBilling = !cancelled && !billingOpenNow && !BEFORE_BILLING.includes(order.status);

    if (cancelled) {
      if (billing && !billing.doneAt) await finish(billing, "cancelled");
      if (dispatch && !dispatch.doneAt) await finish(dispatch, "cancelled");
      continue;
    }
    if (billingOpenNow) {
      if (!billing || billing.doneAt) await start(wf, order, "billing");   // new, or sent back to billing again
      continue;
    }
    if (!pastBilling) continue;
    // Billing finished before its deadline: the days it did not use go to Dispatch.
    let carrySeconds = 0;
    if (billing && !billing.doneAt) {
      if (billing.dueAt) carrySeconds = Math.max(0, (new Date(billing.dueAt).getTime() - Date.now()) / 1000);
      await finish(billing, "done");
    } else if (billing && billing.closedReason === "done" && billing.dueAt && billing.doneAt) {
      // Billing was closed in an earlier pass: use the time it had left when it closed.
      carrySeconds = Math.max(0, (new Date(billing.dueAt).getTime() - new Date(billing.doneAt).getTime()) / 1000);
    }
    // Billing sets "Packing in Process" when it sends the order for packing; any other logistics status means it has moved on.
    if (order.logisticsStatus === "Packing in Process") {
      if (!dispatch || dispatch.doneAt) await start(wf, order, "dispatch", carrySeconds);
    } else if (order.logisticsStatus && dispatch && !dispatch.doneAt) {
      await finish(dispatch, "done");
    }
  }
  if (changed) broadcastRealtimeEvent(companyGuid, "contractWorkflow");
  return { orders: wfs.length, changed };
}

// Reminders, late alerts and the move to the backup employee, for the open Billing and Dispatch tasks.
export async function runOrderStageTimers(companyGuid) {
  await ensureOrderStageTables();
  const settings = await getOrderStageSettings(companyGuid);
  if (!settings.enabled || (await hasOrderStagesInWorkflow(companyGuid))) return;
  const admins = await adminGuids(companyGuid);

  const [open] = await mysqlPool.query("SELECT * FROM order_stage_tasks WHERE companyGuid = ? AND doneAt IS NULL", [companyGuid]);
  for (const r of open) {
    const cfg = stageConfig(settings, r.stage);

    // the owner cannot work (left, no access, on leave): hand it to the backup
    if (r.assigneeGuid && cfg.backupGuid && cfg.backupGuid !== r.assigneeGuid && (await unavailableReason(mysqlPool, companyGuid, r.assigneeGuid))
      && !(await unavailableReason(mysqlPool, companyGuid, cfg.backupGuid))) {
      await mysqlPool.query("UPDATE order_stage_tasks SET assigneeGuid = ? WHERE guid = ?", [cfg.backupGuid, r.guid]);
      if (r.taskGuid) {
        await mysqlPool.query("DELETE FROM task_assignees WHERE taskGuid = ?", [r.taskGuid]);
        await mysqlPool.query("INSERT INTO task_assignees (taskGuid, userGuid) VALUES (?, ?)", [r.taskGuid, cfg.backupGuid]);
      }
      await notifyOutside(companyGuid, settings, [cfg.backupGuid], `${LABEL[r.stage]} task for you`, `Contract #${r.orderRef} was given to you because the earlier employee is not available.`);
      r.assigneeGuid = cfg.backupGuid;
    }
    if (!r.dueAt) continue;
    const due = new Date(r.dueAt).getTime();
    const spanDays = (due - new Date(r.startedAt).getTime()) / 86400000;
    if (!r.reminderSentAt && spanDays > 1 && due > Date.now() && due - Date.now() <= 86400000) {
      await mysqlPool.query("UPDATE order_stage_tasks SET reminderSentAt = NOW() WHERE guid = ?", [r.guid]);
      await notifyOutside(companyGuid, settings, [r.assigneeGuid], `${LABEL[r.stage]} due tomorrow`, `${LABEL[r.stage]} for Contract #${r.orderRef} is due within a day.`);
    }
    if (!r.lateNotifiedAt && due < Date.now()) {
      await mysqlPool.query("UPDATE order_stage_tasks SET lateNotifiedAt = NOW() WHERE guid = ?", [r.guid]);
      await notifyOutside(companyGuid, settings, [r.assigneeGuid, ...admins], `${LABEL[r.stage]} is late`, `${LABEL[r.stage]} for Contract #${r.orderRef} is past its deadline.`);
    }
  }
}

// How many Billing / Dispatch jobs were finished today against the daily target, and how many are waiting.
export async function getOrderStageStats(companyGuid) {
  await ensureOrderStageTables();
  const settings = await getOrderStageSettings(companyGuid);
  const out = { enabled: settings.enabled };
  for (const stage of ["billing", "dispatch"]) {
    const [[row]] = await mysqlPool.query(
      `SELECT SUM(doneAt IS NULL) AS open,
              SUM(doneAt IS NULL AND dueAt IS NOT NULL AND dueAt < NOW()) AS late,
              SUM(closedReason = 'done' AND DATE(doneAt) = CURDATE()) AS doneToday
       FROM order_stage_tasks WHERE companyGuid = ? AND stage = ?`, [companyGuid, stage]
    );
    out[stage] = {
      open: Number(row?.open || 0), late: Number(row?.late || 0), doneToday: Number(row?.doneToday || 0),
      target: stage === "billing" ? settings.billingDailyTarget : (settings.dispatchMode === "perOrder" ? 0 : settings.dispatchDailyTarget),
    };
  }
  return out;
}

// Once a day, after the check hour: tells the owner and the admins when the day's target was not reached.
export async function runDailyTargetCheck(companyGuid) {
  await ensureOrderStageTables();
  const settings = await getOrderStageSettings(companyGuid);
  if (!settings.enabled || new Date().getHours() < settings.checkHour || (await hasOrderStagesInWorkflow(companyGuid))) return;
  const stats = await getOrderStageStats(companyGuid);
  const admins = await adminGuids(companyGuid);
  for (const stage of ["billing", "dispatch"]) {
    const s = stats[stage];
    if (!(s.target > 0)) continue;
    const [res] = await mysqlPool.query("INSERT IGNORE INTO order_stage_checks (companyGuid, day, stage) VALUES (?, CURDATE(), ?)", [companyGuid, stage]);
    if (!res.affectedRows) continue; // already checked today
    if (s.doneToday >= s.target) continue;
    const owner = stage === "billing" ? settings.billingAssigneeGuid : settings.dispatchAssigneeGuid;
    await notifyOutside(companyGuid, settings, [owner, ...admins], `${LABEL[stage]} target not reached`,
      `Today ${s.doneToday} of ${s.target} ${stage === "billing" ? "bills were sent for packing" : "orders were dispatched"}. ${s.open} still waiting.`);
  }
}

// One round for every company that has this switched on: used by the timer in instrumentation.js.
export async function runOrderStageRound() {
  await ensureOrderStageTables();
  // stages of the workflow that follow the order (draft / confirm / billing / dispatch)
  try {
    const [typed] = await mysqlPool.query("SELECT DISTINCT companyGuid FROM workflow_stage_config WHERE isActive = 1 AND stageType <> 'normal'");
    for (const c of typed) await syncWorkflowOrderStages(c.companyGuid);
  } catch (err) { console.error("[contractWorkflow] order stage round failed:", err.message); }
  const [companies] = await mysqlPool.query("SELECT companyGuid FROM order_stage_settings WHERE enabled = 1");
  for (const c of companies) {
    try {
      await syncOrderStageTasks(c.companyGuid);
      await runOrderStageTimers(c.companyGuid);
      await runDailyTargetCheck(c.companyGuid);
    } catch (err) {
      console.error("[orderStages] round failed for", c.companyGuid, err.message);
    }
  }
}
