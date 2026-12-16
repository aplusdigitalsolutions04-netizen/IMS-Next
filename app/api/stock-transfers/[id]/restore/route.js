import { NextResponse } from "next/server";
import { authenticateRequest, requireCompany, authorizeMasterDelete } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { restoreTransfer } from "@/lib/stockTransfer";
import { actorOf, mapTransferErrors } from "@/lib/stockTransferApi";

export const POST = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  authorizeMasterDelete(user, "stockTransfer", "You do not have permission to restore C-S transfers.");
  const { id } = await params;
  await mapTransferErrors(() => restoreTransfer({ guid: id, companyGuid: user.companyId, actor: actorOf(user) }));
  return NextResponse.json({ message: "Transfer restored" });
});
