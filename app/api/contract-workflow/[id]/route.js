import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireCompany, requirePermission, ApiError } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { ensureWorkflowTables } from "@/lib/contractWorkflowMigration";
import { isWorkflowAdmin, typeOf, isAuto, behaviorOf, allowedActionsOf, confirmMethodNames, completeStep, rejectWorkflow, reassignStep, extendStep, cancelWorkflow, retryDraftOrder, holdWorkflow, resumeWorkflow, sendBackStep } from "@/lib/contractWorkflow";
import { buttonsOfStep, pressCustomButton, listComments, addComment, deleteComment, listDocuments } from "@/lib/contractWorkflowExtras";
import { sendWorkflowEmail, logCourier, logFollowup, getCourierPartners, estimateBooking, bookCourier } from "@/lib/contractWorkflowActions";

const parseData = (raw) => { try { return raw ? JSON.parse(raw) : null; } catch { return null; } };

async function authed(request) {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requirePermission(user, "contracts", "You do not have permission to access contracts.");
  await ensureWorkflowTables();
  return user;
}

// One workflow with its stages (timeline) and history.
export const GET = withErrorHandling(async (request, { params }) => {
  const user = await authed(request);
  const { id } = await params;
  const [[workflow]] = await mysqlPool.query("SELECT * FROM contract_workflows WHERE guid = ? AND companyGuid = ?", [id, user.companyId]);
  if (!workflow) throw new ApiError(404, "Workflow not found.");

  const [steps] = await mysqlPool.query(
    `SELECT s.guid, s.stageNo, s.name, s.assigneeGuid, s.maxDays, s.requireDocument, s.customButtons, s.allowedActions, s.hiddenActions, s.stageType, s.afterConfirm, s.finishWhen, s.finishValue, s.startAction, s.status, s.startedAt, s.dueAt, s.completedAt, s.outcome, s.confirmedVia, s.note,
            u.fullName AS assigneeFull, u.username AS assigneeUser, d.fullName AS doneFull, d.username AS doneUser
     FROM contract_workflow_steps s
     LEFT JOIN users u ON u.userid = s.assigneeGuid
     LEFT JOIN users d ON d.userid = s.completedBy
     WHERE s.workflowGuid = ? ORDER BY s.stageNo ASC, s.startedAt ASC`,
    [id]
  );
  const [events] = await mysqlPool.query(
    "SELECT stageNo, type, message, actor, data, createdAt FROM contract_workflow_events WHERE workflowGuid = ? ORDER BY createdAt DESC LIMIT 100",
    [id]
  );
  const [[contract]] = await mysqlPool.query("SELECT organisation, buyerEmail, buyerContact, pdfFilename, products FROM contracts WHERE guid = ?", [workflow.contractGuid]);

  const [[{ totalStages }]] = await mysqlPool.query("SELECT COUNT(*) AS totalStages FROM workflow_stage_config WHERE companyGuid = ? AND isActive = 1", [user.companyId]);
  const open = steps.find((s) => s.status === "Open") || null;
  const isAdmin = isWorkflowAdmin(user);
  const running = ["Running", "Needs assignment", "Expired"].includes(workflow.status);
  const held = workflow.status === "On Hold";
  const lastStep = steps[steps.length - 1];
  const can = {
    act: running && !!open && (isAdmin || open.assigneeGuid === user.id),
    admin: isAdmin && (running || held),
    held,
    running,
    sendBack: isAdmin && running && !!open && open.stageNo > 1,
    draft: (workflow.status === "Confirmed" || (running && !!open && (behaviorOf(open).startAction === "createDraft" || ["draftExists", "orderConfirmed", "orderChoice"].includes(behaviorOf(open).finishWhen)))) && !workflow.orderGuid && (isAdmin || (!!lastStep && (lastStep.assigneeGuid === user.id))),
  };
  return NextResponse.json({
    workflow: { guid: workflow.guid, contractGuid: workflow.contractGuid, contractNumber: workflow.contractNumber, status: workflow.status, startedAt: workflow.startedAt, completedAt: workflow.completedAt, endNote: workflow.endNote, orderGuid: workflow.orderGuid || null },
    contract: contract || null,
    totalStages,
    stages: (await mysqlPool.query("SELECT name FROM workflow_stage_config WHERE companyGuid = ? AND isActive = 1 ORDER BY sortOrder ASC, createdAt ASC", [user.companyId]))[0].map((g, i) => ({ stageNo: i + 1, name: g.name })),
    steps: steps.map((s) => ({
      guid: s.guid, stageNo: s.stageNo, name: s.name, status: s.status, maxDays: s.maxDays, stageType: typeOf(s), auto: isAuto(s), finishWhen: behaviorOf(s).finishWhen, finishValue: behaviorOf(s).finishValue || "", afterConfirm: s.afterConfirm || null,
      assigneeGuid: s.assigneeGuid, assigneeName: s.assigneeFull || s.assigneeUser || null,
      startedAt: s.startedAt, dueAt: s.dueAt, completedAt: s.completedAt, outcome: s.outcome, confirmedVia: s.confirmedVia, note: s.note,
      completedByName: s.doneFull || s.doneUser || null,
    })),
    events: events.map(({ data, ...e }) => ({ ...e, data: parseData(data) })),
    can,
    partners: can.act ? await getCourierPartners(user.companyId) : [],
    hasContractPdf: !!contract?.pdfFilename,
    allowed: allowedActionsOf(open),
    customButtons: can.act ? await buttonsOfStep(mysqlPool, user.companyId, open) : [],
    requireDocument: !!Number(open?.requireDocument),
    documents: await listDocuments(mysqlPool, id),
    comments: await listComments(mysqlPool, id),
    me: user.id,
    confirmMethods: await confirmMethodNames(mysqlPool, user.companyId),
  });
});

// One endpoint for every action on a workflow: complete | reject | reassign | extend | cancel.
export const POST = withErrorHandling(async (request, { params }) => {
  const user = await authed(request);
  const { id } = await params;
  const body = await parseJsonBody(request);
  const args = { workflowGuid: id, user };
  switch (body.action) {
    case "complete": return NextResponse.json(await completeStep({ ...args, via: body.via, note: body.note, choice: body.choice }));
    case "reject": await rejectWorkflow({ ...args, reason: body.reason }); break;
    case "reassign": await reassignStep({ ...args, newUserGuid: body.userGuid }); break;
    case "extend": await extendStep({ ...args, days: body.days, reason: body.reason }); break;
    case "cancel": await cancelWorkflow({ ...args, reason: body.reason }); break;
    case "skip": return NextResponse.json(await completeStep({ ...args, note: body.reason, skip: true }));
    case "hold": await holdWorkflow({ ...args, reason: body.reason }); break;
    case "resume": await resumeWorkflow(args); break;
    case "send-back": await sendBackStep({ ...args, reason: body.reason }); break;
    case "create-draft": return NextResponse.json(await retryDraftOrder(args));
    case "email": await sendWorkflowEmail({ ...args, to: body.to, cc: body.cc, subject: body.subject, bodyHtml: body.bodyHtml, attachContract: !!body.attachContract, accountGuid: body.accountGuid || undefined }); break;
    case "estimate-booking": return NextResponse.json(await estimateBooking({ ...args, courier: body.courier, input: body.input }));
    case "book-courier": return NextResponse.json(await bookCourier({ ...args, courier: body.courier, input: body.input }));
    case "courier": await logCourier({ ...args, partner: body.partner, awb: body.awb, note: body.note }); break;
    case "custom-button": return NextResponse.json(await pressCustomButton({ ...args, buttonGuid: body.buttonGuid, note: body.note, via: body.via }));
    case "comment": await addComment({ ...args, body: body.body }); break;
    case "delete-comment": await deleteComment({ ...args, commentGuid: body.commentGuid }); break;
    case "followup": await logFollowup({ ...args, via: body.via, note: body.note }); break;
    default: throw new ApiError(400, "Unknown action.");
  }
  return NextResponse.json({ message: "Done" });
});
