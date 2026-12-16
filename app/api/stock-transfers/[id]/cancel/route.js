import { NextResponse } from "next/server";
import { authenticateRequest } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { cancelTransfer } from "@/lib/stockTransfer";
import { actorOf, mapTransferErrors, authorizeTransferWork } from "@/lib/stockTransferApi";

export const POST = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  authorizeTransferWork(user);
  const { id } = await params;
  await mapTransferErrors(() => cancelTransfer({ guid: id, companyGuid: user.companyId, actor: actorOf(user) }));
  return NextResponse.json({ message: "Transfer cancelled" });
});
