import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, authorizeOrdersRequest, requireAuth, requireCompany, ApiError } from "@/lib/auth";
import { safeDate } from "@/lib/helpers";
import { recordOrderEvent } from "@/lib/orderEvents";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";

export const PUT = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  requireAuth(user);
  requireCompany(user);
  authorizeOrdersRequest(user, "PUT", new URL(request.url).pathname, null);
  const { id } = await params;

  const { warrantyStartDate } = await parseJsonBody(request);
  const [itemRows] = await mysqlPool.query("SELECT guid, orderGuid, warrantyStartDate FROM order_items WHERE guid=? AND companyGuid=?", [id, user.companyId]);
  if (!itemRows.length) throw new ApiError(404, "Order item not found");

  await mysqlPool.query("UPDATE order_items SET warrantyStartDate=? WHERE guid=? AND companyGuid=?", [safeDate(warrantyStartDate) || null, id, user.companyId]);
  recordOrderEvent({ companyGuid: user.companyId, orderGuid: itemRows[0].orderGuid, actor: user.username || user.fullName, type: "order_edited", title: "Warranty start date changed", detail: `${itemRows[0].warrantyStartDate ? String(itemRows[0].warrantyStartDate).slice(0, 10) : "(empty)"} → ${safeDate(warrantyStartDate) || "(empty)"}` });
  return NextResponse.json({ message: "Warranty start date updated" });
});
