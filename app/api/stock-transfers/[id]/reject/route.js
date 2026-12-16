import { NextResponse } from "next/server";
import { authenticateRequest } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { rejectTransfer } from "@/lib/stockTransfer";
import { actorOf, mapTransferErrors, authorizeTransferApproval, notifyCompany } from "@/lib/stockTransferApi";

export const POST = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  authorizeTransferApproval(user);
  const { id } = await params;
  const body = await parseJsonBody(request);
  const r = await mapTransferErrors(() => rejectTransfer({ guid: id, companyGuid: user.companyId, actor: actorOf(user), reason: body.reason }));
  await notifyCompany({ companyGuid: r.fromCompanyGuid, flag: "allow_edit_billing", link: "/stockTransferBilling", title: "C-S Transfer Returned", message: `${r.transferNo} was rejected: ${String(body.reason).slice(0, 120)}` });
  return NextResponse.json({ message: "Rejected. The stock went back to the sender." });
});
