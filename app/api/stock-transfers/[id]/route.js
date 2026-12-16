import { NextResponse } from "next/server";
import { authenticateRequest, requireCompany, authorizeMasterDelete } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { getTransfer, saveDraft, softDeleteTransfer } from "@/lib/stockTransfer";
import { actorOf, mapTransferErrors, authorizeTransferView, authorizeTransferWork } from "@/lib/stockTransferApi";

export const GET = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  authorizeTransferView(user);
  const { id } = await params;
  const data = await mapTransferErrors(() => getTransfer({ guid: id, companyGuid: user.companyId }));
  return NextResponse.json({ data, message: "Success" });
});

// Replace the items / company / remark of a draft or returned transfer.
export const PUT = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  authorizeTransferWork(user);
  const { id } = await params;
  const body = await parseJsonBody(request);
  const result = await mapTransferErrors(() => saveDraft({ guid: id, fromCompanyGuid: user.companyId, toCompanyGuid: body.toCompanyGuid, remark: body.remark, lines: body.lines, actor: actorOf(user) }));
  return NextResponse.json({ message: "Saved", ...result });
});

// Delete (hide) a draft, returned or cancelled transfer. It can be restored from the Deleted view.
export const DELETE = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  authorizeMasterDelete(user, "stockTransfer", "You do not have permission to delete C-S transfers.");
  const { id } = await params;
  await mapTransferErrors(() => softDeleteTransfer({ guid: id, companyGuid: user.companyId, actor: actorOf(user) }));
  return NextResponse.json({ message: "Transfer deleted" });
});
