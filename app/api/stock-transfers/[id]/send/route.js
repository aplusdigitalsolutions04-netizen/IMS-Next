import { NextResponse } from "next/server";
import { authenticateRequest } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { sendToBilling } from "@/lib/stockTransfer";
import { actorOf, mapTransferErrors, authorizeTransferWork, notifyCompany } from "@/lib/stockTransferApi";

export const POST = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  authorizeTransferWork(user);
  const { id } = await params;
  const r = await mapTransferErrors(() => sendToBilling({ guid: id, companyGuid: user.companyId, actor: actorOf(user) }));
  await notifyCompany({ companyGuid: user.companyId, flag: "allow_edit_billing", link: "/stockTransferBilling", title: "C-S Transfer: new bill to make", message: `${r.transferNo} has come to C-S Billing. Add its invoice, challan / e-way bill and the price of every model.` });
  return NextResponse.json({ message: "Sent to Billing. The stock is on hold." });
});
