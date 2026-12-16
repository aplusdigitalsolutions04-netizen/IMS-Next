import { NextResponse } from "next/server";
import { authenticateRequest } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { listTransfers, saveDraft } from "@/lib/stockTransfer";
import { actorOf, mapTransferErrors, authorizeTransferView, authorizeTransferWork } from "@/lib/stockTransferApi";

// dir=out: transfers this company sends; dir=in: transfers addressed to it (only once Billing has filed them).
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  authorizeTransferView(user);
  const { searchParams } = new URL(request.url);
  const data = await listTransfers({
    companyGuid: user.companyId, dir: searchParams.get("dir") === "in" ? "in" : "out", status: searchParams.get("status") || "", deleted: searchParams.get("deleted") === "1", q: (searchParams.get("q") || "").trim(),
    page: Number(searchParams.get("page")) || 1, pageSize: Number(searchParams.get("pageSize")) || 20,
  });
  return NextResponse.json({ ...data, message: "Success" });
});

export const POST = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  authorizeTransferWork(user);
  const body = await parseJsonBody(request);
  const result = await mapTransferErrors(() => saveDraft({ fromCompanyGuid: user.companyId, toCompanyGuid: body.toCompanyGuid, remark: body.remark, lines: body.lines, actor: actorOf(user) }));
  return NextResponse.json({ message: "Draft saved", ...result }, { status: 201 });
});
