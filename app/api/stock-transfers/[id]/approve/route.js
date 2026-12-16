import { NextResponse } from "next/server";
import { authenticateRequest } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { approveTransfer } from "@/lib/stockTransfer";
import { actorOf, mapTransferErrors, authorizeTransferApproval, notifyCompany } from "@/lib/stockTransferApi";

// mapping: { itemLineGuid: receiverVariantId }
export const POST = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  authorizeTransferApproval(user);
  const { id } = await params;
  const body = await parseJsonBody(request);
  const r = await mapTransferErrors(() => approveTransfer({ guid: id, companyGuid: user.companyId, actor: actorOf(user), mapping: body.mapping || {} }));
  await notifyCompany({ companyGuid: r.fromCompanyGuid, flag: "allow_edit_billing", link: "/stockTransferSent", title: "C-S Transfer Received", message: `${r.transferNo} was approved and added to the receiving company's stock.` });
  return NextResponse.json({ message: "Approved. The stock is added.", stockInId: r.stockInId });
});
