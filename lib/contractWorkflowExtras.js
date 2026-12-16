import { randomUUID } from "crypto";
import { mysqlPool } from "@/lib/db";
import { ApiError } from "@/lib/auth";
import { isWorkflowAdmin, completeStep, logEvent, loadWorkflow } from "@/lib/contractWorkflow";

// Custom buttons, comments and documents of a contract's workflow.
const parseList = (raw) => { try { const l = raw ? JSON.parse(raw) : []; return Array.isArray(l) ? l : []; } catch { return []; } };
const actor = (user) => user.fullName || user.username || "User";

export async function getCustomButtons(db, companyGuid) {
  const [rows] = await db.query("SELECT guid, name, kind FROM workflow_custom_buttons WHERE companyGuid = ? ORDER BY sortOrder ASC, name ASC", [companyGuid]);
  return rows;
}

// The custom buttons a step shows (the ones the admin switched on for its stage), as { guid, name, kind }.
export async function buttonsOfStep(db, companyGuid, step) {
  const ids = parseList(step?.customButtons);
  if (!ids.length) return [];
  const all = await getCustomButtons(db, companyGuid);
  return ids.map((g) => all.find((b) => b.guid === g)).filter(Boolean);
}

// kind "note": the press (with the person's remark) is written in the history; the stage does not move.
// kind "complete": the press finishes the stage, with the remark as its note.
export async function pressCustomButton({ workflowGuid, user, buttonGuid, note, via }) {
  const { workflow, step } = await loadWorkflow(mysqlPool, workflowGuid, user.companyId);
  if (!step) throw new ApiError(400, "This contract has no open stage.");
  if (!isWorkflowAdmin(user) && step.assigneeGuid !== user.id) throw new ApiError(403, "Only the employee this stage is assigned to (or an admin) can use its buttons.");
  const shown = await buttonsOfStep(mysqlPool, workflow.companyGuid, step);
  const button = shown.find((b) => b.guid === buttonGuid);
  if (!button) throw new ApiError(400, `That button is not on the stage "${step.name}".`);
  const text = String(note || "").trim().slice(0, 400);
  await logEvent(mysqlPool, workflow.guid, step.stageNo, "custom-button", `${button.name}${text ? `: ${text}` : ""}`, actor(user));
  if (button.kind === "complete") return completeStep({ workflowGuid, user, via, note: text || button.name });
  return { message: "Noted" };
}

export async function listComments(db, workflowGuid) {
  const [rows] = await db.query("SELECT guid, userGuid, userName, body, createdAt FROM contract_workflow_comments WHERE workflowGuid = ? ORDER BY createdAt ASC LIMIT 300", [workflowGuid]);
  return rows;
}

export async function addComment({ workflowGuid, user, body }) {
  const text = String(body || "").trim().slice(0, 2000);
  if (!text) throw new ApiError(400, "Write the comment first.");
  const [[w]] = await mysqlPool.query("SELECT guid FROM contract_workflows WHERE guid = ? AND companyGuid = ?", [workflowGuid, user.companyId]);
  if (!w) throw new ApiError(404, "Workflow not found.");
  await mysqlPool.query("INSERT INTO contract_workflow_comments (guid, workflowGuid, userGuid, userName, body) VALUES (?,?,?,?,?)", [randomUUID(), workflowGuid, user.id, actor(user), text]);
}

export async function deleteComment({ workflowGuid, user, commentGuid }) {
  const [[c]] = await mysqlPool.query("SELECT userGuid FROM contract_workflow_comments WHERE guid = ? AND workflowGuid = ?", [commentGuid, workflowGuid]);
  if (!c) throw new ApiError(404, "Comment not found.");
  if (c.userGuid !== user.id && !isWorkflowAdmin(user)) throw new ApiError(403, "You can delete only your own comments.");
  await mysqlPool.query("DELETE FROM contract_workflow_comments WHERE guid = ?", [commentGuid]);
}

export async function listDocuments(db, workflowGuid) {
  const [rows] = await db.query("SELECT guid, stageNo, filename, originalName, uploadedByName, createdAt FROM contract_workflow_documents WHERE workflowGuid = ? ORDER BY createdAt DESC", [workflowGuid]);
  return rows;
}
