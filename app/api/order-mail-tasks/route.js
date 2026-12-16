import { NextResponse } from "next/server";
import { authenticateRequest, requireCompany, ApiError } from "@/lib/auth";
import { authorizeWarranty } from "@/lib/warrantyAuth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { listMailTasks, pendingCounts, createMailTasksForDispatch } from "@/lib/orderMailTasks";

// GET ?orderGuid=...   the mail tasks of one order, each with what blocks it (shown in the order's Email tab)
// GET ?counts=g1,g2    { orderGuid: pendingCount } for the badge on the order list
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  authorizeWarranty(user, "GET");
  const sp = new URL(request.url).searchParams;

  const counts = sp.get("counts");
  if (counts) {
    const guids = counts.split(",").map((g) => g.trim()).filter(Boolean).slice(0, 500);
    return NextResponse.json({ data: await pendingCounts(user.companyId, guids) });
  }
  const orderGuid = sp.get("orderGuid");
  if (!orderGuid) throw new ApiError(400, "orderGuid is required.");
  return NextResponse.json({ data: await listMailTasks(user.companyId, { orderGuid }) });
});

// Look for the mails an already dispatched order should have (older orders have none yet). Nothing is sent.
export const POST = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  authorizeWarranty(user, "POST");
  const { orderGuid } = await parseJsonBody(request);
  if (!orderGuid) throw new ApiError(400, "orderGuid is required.");
  const created = await createMailTasksForDispatch({ companyGuid: user.companyId, orderGuid, actor: user.username || user.fullName });
  return NextResponse.json({ created, message: created.length ? `${created.length} mail(s) added` : "Nothing new: the mails for this order already exist, or none apply." });
});
