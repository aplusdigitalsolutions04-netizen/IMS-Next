import { NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireCompany, requirePermission, ApiError } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { ensureWorkflowTables } from "@/lib/contractWorkflowMigration";
import { isWorkflowAdmin, logEvent, loadWorkflow } from "@/lib/contractWorkflow";
import { saveUploadedFile, deleteUploadedFile, getCompanyName } from "@/lib/upload";

async function authed(request) {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requirePermission(user, "contracts", "You do not have permission to access contracts.");
  await ensureWorkflowTables();
  return user;
}

// POST (multipart "file") -> attaches a document to the contract's current stage (for example the signed PO).
export const POST = withErrorHandling(async (request, { params }) => {
  const user = await authed(request);
  const { id } = await params;
  const { workflow, step } = await loadWorkflow(mysqlPool, id, user.companyId);
  if (!isWorkflowAdmin(user) && (!step || step.assigneeGuid !== user.id)) throw new ApiError(403, "Only the employee this stage is assigned to (or an admin) can attach a document.");
  const formData = await request.formData();
  const file = formData.get("file");
  if (!file || typeof file.arrayBuffer !== "function") throw new ApiError(400, "Choose a file.");
  if (file.size > 15 * 1024 * 1024) throw new ApiError(413, "The file is too large (15 MB at most).");
  const companyName = await getCompanyName(workflow.companyGuid);
  const saved = await saveUploadedFile(file, { prefix: "wfdoc", folder: "contract", companyName });
  if (!saved) throw new ApiError(400, "The file could not be saved.");
  const stageNo = step ? step.stageNo : workflow.currentStageNo;
  await mysqlPool.query(
    "INSERT INTO contract_workflow_documents (guid, workflowGuid, stageNo, filename, originalName, uploadedBy, uploadedByName) VALUES (?,?,?,?,?,?,?)",
    [randomUUID(), workflow.guid, stageNo, saved.filename, String(file.name || "").slice(0, 250), user.id, user.fullName || user.username || ""]
  );
  await logEvent(mysqlPool, workflow.guid, stageNo, "document", `Document attached: ${String(file.name || saved.filename).slice(0, 120)}`, user.fullName || user.username || "User");
  return NextResponse.json({ message: "Document attached" });
});

// DELETE ?docId= -> removes one (the person who attached it, or an admin).
export const DELETE = withErrorHandling(async (request, { params }) => {
  const user = await authed(request);
  const { id } = await params;
  const docId = new URL(request.url).searchParams.get("docId");
  const [[d]] = await mysqlPool.query(
    "SELECT d.guid, d.filename, d.uploadedBy FROM contract_workflow_documents d JOIN contract_workflows w ON w.guid = d.workflowGuid WHERE d.guid = ? AND d.workflowGuid = ? AND w.companyGuid = ?",
    [docId, id, user.companyId]
  );
  if (!d) throw new ApiError(404, "Document not found.");
  if (d.uploadedBy !== user.id && !isWorkflowAdmin(user)) throw new ApiError(403, "Only the person who attached it, or an admin, can remove it.");
  await mysqlPool.query("DELETE FROM contract_workflow_documents WHERE guid = ?", [docId]);
  deleteUploadedFile(d.filename).catch(() => {});
  return NextResponse.json({ message: "Removed" });
});
