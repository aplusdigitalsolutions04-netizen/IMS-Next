import { NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireCompany, hasAllCompaniesAccess, ApiError } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { ensureWorkflowTables } from "@/lib/contractWorkflowMigration";
import { randomUUID as newGuid } from "crypto";
import { getCustomButtons } from "@/lib/contractWorkflowExtras";
import { attachAssignees } from "@/lib/contractWorkflow";
import { isWorkflowAdmin, STAGE_ACTIONS, FINISH_WHEN, START_ACTIONS, getStageTypes, allowedActionsOf, getConfirmMethods } from "@/lib/contractWorkflow";

// Workflow Setup (admins, and anyone with the "Manage Contract Workflow" permission from Manage Roles / Users): the stages every uploaded contract goes
// through, what each one does, who does it and how many days it gets.
async function requireAdmin(request) {
  const user = await authenticateRequest(request);
  requireCompany(user);
  await ensureWorkflowTables();
  if (!isWorkflowAdmin(user)) throw new ApiError(403, "Only an admin, or someone with the \"Manage Contract Workflow\" permission, can set up the contract workflow.");
  return user;
}

export const GET = withErrorHandling(async (request) => {
  const user = await requireAdmin(request);
  const [stages] = await mysqlPool.query(
    "SELECT guid, name, assigneeGuid, backupGuid, maxDays, isActive, allowedActions, hiddenActions, stageType, afterConfirm, reminderMail, customButtons, requireDocument FROM workflow_stage_config WHERE companyGuid = ? ORDER BY sortOrder ASC, createdAt ASC",
    [user.companyId]
  );
  const [employees] = hasAllCompaniesAccess(user)
    ? await mysqlPool.query("SELECT userid, username, fullName FROM users ORDER BY username ASC")
    : await mysqlPool.query(
        `SELECT DISTINCT u.userid, u.username, u.fullName FROM users u
         LEFT JOIN user_companies uc ON uc.userGuid = u.userid
         WHERE u.allCompaniesAccess = 1 OR uc.companyGuid = ?
         ORDER BY u.username ASC`,
        [user.companyId]
      );
  await attachAssignees(mysqlPool, stages);
  const [categories] = await mysqlPool.query("SELECT DISTINCT categoryName FROM inventorycategorymaster WHERE isDeleted = 0 AND companyGuid = ? AND categoryName IS NOT NULL AND categoryName <> '' ORDER BY categoryName ASC", [user.companyId]).catch(() => [[]]);
  const stageTypes = await getStageTypes(mysqlPool, user.companyId);
  const typeKeys = new Set(stageTypes.map((t) => t.typeKey));
  // statuses the admin can pick for a "when the order reaches ..." stage: whatever the orders of this company actually use
  const [orderStatuses] = await mysqlPool.query("SELECT DISTINCT status FROM orders WHERE companyGuid = ? AND status IS NOT NULL AND status <> '' ORDER BY status", [user.companyId]);
  const [logiStatuses] = await mysqlPool.query("SELECT DISTINCT logisticsStatus AS status FROM order_logistics WHERE companyGuid = ? AND logisticsStatus IS NOT NULL AND logisticsStatus <> '' ORDER BY logisticsStatus", [user.companyId]);
  const [[settings]] = await mysqlPool.query("SELECT orderTaskAssigneeGuid, backupAfterLateDays FROM workflow_settings WHERE companyGuid = ?", [user.companyId]);
  const [leaves] = await mysqlPool.query("SELECT userGuid, DATE_FORMAT(untilDate, '%Y-%m-%d') AS untilDate, note FROM workflow_leave WHERE companyGuid = ? ORDER BY untilDate ASC", [user.companyId]);
  return NextResponse.json({
    orderTaskAssigneeGuid: settings?.orderTaskAssigneeGuid || "",
    backupAfterLateDays: settings ? settings.backupAfterLateDays : 1,
    confirmMethods: (await getConfirmMethods(mysqlPool, user.companyId)).map((m) => m.name),
    leaves,
    stages: stages.map((s) => ({ ...s, isActive: !!s.isActive, allowedActions: allowedActionsOf(s), hiddenActions: undefined, stageType: typeKeys.has(s.stageType) ? s.stageType : "normal", assignees: s.assignees || [], afterConfirm: s.afterConfirm || "", reminderMail: !!s.reminderMail, requireDocument: !!Number(s.requireDocument), customButtons: (() => { try { const l = JSON.parse(s.customButtons || "[]"); return Array.isArray(l) ? l : []; } catch { return []; } })() })),
    customButtons: (await getCustomButtons(mysqlPool, user.companyId)),
    stageTypes: stageTypes.map((t) => ({ key: t.typeKey, name: t.name, finishWhen: t.finishWhen, finishValue: t.finishValue || "", startAction: t.startAction || "" })),
    categories: categories.map((c) => c.categoryName),
    orderStatuses: orderStatuses.map((r) => r.status),
    logisticsStatuses: logiStatuses.map((r) => r.status),
    stageActions: STAGE_ACTIONS,
    employees: employees.map((e) => ({ id: e.userid, name: e.fullName || e.username })),
  });
});

// Replaces the whole stage list with what the Setup screen sends (same "send the complete set" idea as the Tasks assignees).
export const PUT = withErrorHandling(async (request) => {
  const user = await requireAdmin(request);
  const body = await parseJsonBody(request);
  const input = Array.isArray(body.stages) ? body.stages : null;
  if (!input) throw new ApiError(400, "Stages are required.");
  if (input.length > 10) throw new ApiError(400, "At most 10 stages are allowed.");

  // The kinds of stage: the complete list is sent each time (a kind that a stage uses cannot be dropped).
  let typesIn = null;
  if (Array.isArray(body.stageTypes)) {
    typesIn = [];
    const seen = new Set();
    for (const [i, t] of body.stageTypes.entries()) {
      const name = String(t?.name || "").trim().slice(0, 80);
      if (!name) throw new ApiError(400, `Stage kind ${i + 1} needs a name.`);
      const finishWhen = FINISH_WHEN.includes(t.finishWhen) ? t.finishWhen : "manual";
      const finishValue = ["orderStatus", "logisticsStatus"].includes(finishWhen) ? String(t.finishValue || "").trim().slice(0, 300) : "";
      if (["orderStatus", "logisticsStatus"].includes(finishWhen) && !finishValue) throw new ApiError(400, `"${name}": choose at least one status it waits for.`);
      let key = String(t.key || "").trim().slice(0, 40);
      if (!key || seen.has(key)) key = `t_${randomUUID().slice(0, 8)}`;
      seen.add(key);
      typesIn.push({ key, name, finishWhen, finishValue, startAction: START_ACTIONS.includes(t.startAction) ? t.startAction : "" });
    }
    if (!typesIn.some((t) => t.key === "normal")) throw new ApiError(400, 'Keep the kind "A person confirms it" - a stage needs a way to be confirmed by hand.');
    if (new Set(typesIn.map((t) => t.name.toLowerCase())).size !== typesIn.length) throw new ApiError(400, "Two stage kinds have the same name.");
  }
  // Custom buttons (the complete list is sent each time): a name and what pressing it does.
  let buttonsIn = null;
  if (Array.isArray(body.customButtons)) {
    buttonsIn = [];
    const seenB = new Set();
    for (const [i, b] of body.customButtons.entries()) {
      const name = String(b?.name || "").trim().slice(0, 60);
      if (!name) throw new ApiError(400, `Custom button ${i + 1} needs a name.`);
      if (seenB.has(name.toLowerCase())) throw new ApiError(400, `Two custom buttons are named "${name}".`);
      seenB.add(name.toLowerCase());
      buttonsIn.push({ guid: b.guid && /^[0-9a-f-]{36}$/i.test(String(b.guid)) ? String(b.guid) : randomUUID(), name, kind: b.kind === "complete" ? "complete" : "note" });
    }
    if (buttonsIn.length > 20) throw new ApiError(400, "At most 20 custom buttons are allowed.");
  }
  const buttonGuidsIn = new Set((buttonsIn || (await getCustomButtons(mysqlPool, user.companyId))).map((b) => b.guid));
  const typeKeysIn = new Set((typesIn || (await getStageTypes(mysqlPool, user.companyId))).map((t) => t.key || t.typeKey));

  const stages = input.map((s, i) => {
    const name = String(s.name || "").trim().slice(0, 120);
    if (!name) throw new ApiError(400, `Stage ${i + 1} needs a name.`);
    const maxDays = Math.floor(Number(s.maxDays));
    if (!(maxDays >= 1 && maxDays <= 90)) throw new ApiError(400, `Stage "${name}": days must be between 1 and 90.`);
    const stageType = typeKeysIn.has(s.stageType) ? s.stageType : "normal";
    return {
      guid: s.guid ? String(s.guid) : randomUUID(),
      stageType, afterConfirm: stageType !== "normal" && s.afterConfirm === "billing" ? "billing" : null, reminderMail: s.reminderMail ? 1 : 0,
      requireDocument: s.requireDocument ? 1 : 0,
      customButtons: Array.isArray(s.customButtons) && s.customButtons.some((g) => buttonGuidsIn.has(g)) ? JSON.stringify(s.customButtons.filter((g) => buttonGuidsIn.has(g))) : null,
      name, maxDays,
      // several employees: each with the categories he/she looks after; the first one is also the stage's main employee
      assignees: (() => {
        const seen = new Set();
        const list = [];
        for (const a of Array.isArray(s.assignees) ? s.assignees : []) {
          const userGuid = String(a?.userGuid || "").trim();
          if (!userGuid || seen.has(userGuid)) continue;
          seen.add(userGuid);
          list.push({ userGuid, backupGuid: a?.backupGuid && String(a.backupGuid) !== userGuid ? String(a.backupGuid).trim() : null, categories: [...new Set((Array.isArray(a.categories) ? a.categories : []).map((c) => String(c).trim().slice(0, 100)).filter(Boolean))].slice(0, 50) });
        }
        return list;
      })(),
      assigneeGuid: (Array.isArray(s.assignees) && s.assignees.find((a) => a?.userGuid)?.userGuid) || (s.assigneeGuid ? String(s.assigneeGuid) : null),
      backupGuid: s.backupGuid ? String(s.backupGuid) : null,
      isActive: s.isActive === false ? 0 : 1,
      // the buttons switched OFF; everything on = nothing stored
      hiddenActions: Array.isArray(s.allowedActions) && STAGE_ACTIONS.some((a) => !s.allowedActions.includes(a))
        ? JSON.stringify(STAGE_ACTIONS.filter((a) => !s.allowedActions.includes(a))) : null,
    };
  });

  const conn = await mysqlPool.getConnection();
  try {
    await conn.beginTransaction();
    if (buttonsIn) {
      await conn.query("DELETE FROM workflow_custom_buttons WHERE companyGuid = ?", [user.companyId]);
      for (const [i, b] of buttonsIn.entries()) {
        await conn.query("INSERT INTO workflow_custom_buttons (guid, companyGuid, name, kind, sortOrder) VALUES (?,?,?,?,?)", [b.guid, user.companyId, b.name, b.kind, i]);
      }
    }
    if (typesIn) {
      await conn.query("DELETE FROM workflow_stage_types WHERE companyGuid = ?", [user.companyId]);
      for (const [i, t] of typesIn.entries()) {
        await conn.query("INSERT INTO workflow_stage_types (guid, companyGuid, typeKey, name, finishWhen, finishValue, startAction, sortOrder) VALUES (?,?,?,?,?,?,?,?)",
          [randomUUID(), user.companyId, t.key, t.name, t.finishWhen, t.finishValue || null, t.startAction || null, i]);
      }
    }
    const [existing] = await conn.query("SELECT guid FROM workflow_stage_config WHERE companyGuid = ?", [user.companyId]);
    // Only this company's own stage guids are reused; anything else is treated as a new stage (a guid sent for another
    // company's stage must never overwrite it through the upsert below).
    const own = new Set(existing.map((e) => e.guid));
    for (const s of stages) if (!own.has(s.guid)) s.guid = randomUUID();
    const keep = new Set(stages.map((s) => s.guid));
    const removed = existing.map((e) => e.guid).filter((g) => !keep.has(g));
    if (removed.length) await conn.query("DELETE FROM workflow_stage_config WHERE companyGuid = ? AND guid IN (?)", [user.companyId, removed]);
    for (const [i, s] of stages.entries()) {
      await conn.query(
        `INSERT INTO workflow_stage_config (guid, companyGuid, name, assigneeGuid, backupGuid, maxDays, sortOrder, isActive, hiddenActions, allowedActions, stageType, afterConfirm, reminderMail, requireDocument, customButtons)
         VALUES (?,?,?,?,?,?,?,?,?,NULL,?,?,?,?,?)
         ON DUPLICATE KEY UPDATE name = VALUES(name), assigneeGuid = VALUES(assigneeGuid), backupGuid = VALUES(backupGuid),
           maxDays = VALUES(maxDays), sortOrder = VALUES(sortOrder), isActive = VALUES(isActive), hiddenActions = VALUES(hiddenActions), allowedActions = NULL,
           stageType = VALUES(stageType), afterConfirm = VALUES(afterConfirm), reminderMail = VALUES(reminderMail),
           requireDocument = VALUES(requireDocument), customButtons = VALUES(customButtons)`,
        [s.guid, user.companyId, s.name, s.assigneeGuid, s.backupGuid, s.maxDays, i, s.isActive, s.hiddenActions, s.stageType, s.afterConfirm, s.reminderMail, s.requireDocument, s.customButtons]
      );
    }
    // the employees of each stage (replaced as a whole)
    await conn.query("DELETE FROM workflow_stage_assignees WHERE companyGuid = ?", [user.companyId]);
    for (const s of stages) {
      for (const [k, a] of s.assignees.entries()) {
        await conn.query("INSERT INTO workflow_stage_assignees (guid, companyGuid, stageGuid, userGuid, categories, sortOrder, backupGuid) VALUES (?,?,?,?,?,?,?)",
          [randomUUID(), user.companyId, s.guid, a.userGuid, a.categories.length ? JSON.stringify(a.categories) : null, k, a.backupGuid]);
      }
    }
    const lateDays = body.backupAfterLateDays === undefined ? 1 : Math.floor(Number(body.backupAfterLateDays));
    if (!(lateDays >= 0 && lateDays <= 30)) throw new ApiError(400, "Move to the backup after 0 to 30 days (0 = never).");
    await conn.query(
      "INSERT INTO workflow_settings (companyGuid, orderTaskAssigneeGuid, backupAfterLateDays) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE orderTaskAssigneeGuid = VALUES(orderTaskAssigneeGuid), backupAfterLateDays = VALUES(backupAfterLateDays)",
      [user.companyId, body.orderTaskAssigneeGuid ? String(body.orderTaskAssigneeGuid) : null, lateDays]
    );
    // Client confirmation methods (Call, Mail, ...): the complete ordered list is sent each time.
    if (Array.isArray(body.confirmMethods)) {
      const names = [];
      const seenNames = new Set();
      for (const raw of body.confirmMethods) {
        const n = String(typeof raw === "string" ? raw : raw?.name || "").trim().slice(0, 40);
        if (!n || seenNames.has(n.toLowerCase())) continue;
        seenNames.add(n.toLowerCase());
        names.push(n);
      }
      if (!names.length) throw new ApiError(400, "Keep at least one client confirmation method.");
      if (names.length > 20) throw new ApiError(400, "At most 20 client confirmation methods are allowed.");
      await conn.query("DELETE FROM workflow_confirm_methods WHERE companyGuid = ?", [user.companyId]);
      for (const [i, n] of names.entries()) {
        await conn.query("INSERT INTO workflow_confirm_methods (guid, companyGuid, name, sortOrder) VALUES (?,?,?,?)", [newGuid(), user.companyId, n, i]);
      }
    }
    // Employees on leave: the complete list is sent each time, like the stages.
    if (Array.isArray(body.leaves)) {
      await conn.query("DELETE FROM workflow_leave WHERE companyGuid = ?", [user.companyId]);
      const seen = new Set();
      for (const l of body.leaves) {
        const userGuid = String(l?.userGuid || "").trim();
        const until = String(l?.untilDate || "").slice(0, 10);
        if (!userGuid || seen.has(userGuid)) continue;
        if (!/^\d{4}-\d{2}-\d{2}$/.test(until)) throw new ApiError(400, "Every employee on leave needs an until date.");
        seen.add(userGuid);
        await conn.query("INSERT INTO workflow_leave (companyGuid, userGuid, untilDate, note) VALUES (?, ?, ?, ?)", [user.companyId, userGuid, until, String(l.note || "").trim().slice(0, 200) || null]);
      }
    }
    await conn.commit();
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
  return NextResponse.json({ message: "Workflow stages saved" });
});
