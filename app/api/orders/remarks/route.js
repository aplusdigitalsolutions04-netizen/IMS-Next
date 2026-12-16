import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireCompany, requirePermission, ApiError } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { ensureOrderRemarksColumns } from "@/lib/orderRemarks";
import { recordOrderEvent } from "@/lib/orderEvents";

// The remarks of a stage of an order. body: { orderGuid, field: "billing" | "dispatch", remarks }
// Billing remarks need the Billing permission, Dispatch remarks the Dispatch permission (the Admin has both).
export const PUT = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  const body = await parseJsonBody(request);
  const field = body.field === "dispatch" ? "dispatch" : body.field === "billing" ? "billing" : "";
  if (!field) throw new ApiError(400, "Say which remarks: billing or dispatch.");
  requirePermission(user, field, field === "billing" ? "You do not have permission to write Billing remarks." : "You do not have permission to write Dispatch remarks.");
  const orderGuid = String(body.orderGuid || "");
  if (!orderGuid) throw new ApiError(400, "orderGuid is required.");
  await ensureOrderRemarksColumns();
  const text = String(body.remarks ?? "").trim().slice(0, 2000);
  const col = field === "billing" ? "billingRemarks" : "dispatchRemarks";
  const [r] = await mysqlPool.query(`UPDATE orders SET ${col} = ? WHERE guid = ? AND companyGuid = ?`, [text || null, orderGuid, user.companyId]);
  if (!r.affectedRows) throw new ApiError(404, "Order not found.");
  recordOrderEvent({ companyGuid: user.companyId, orderGuid, actor: user.username || user.fullName, type: "remarks", title: `${field === "billing" ? "Billing" : "Dispatch"} remarks ${text ? "changed" : "cleared"}`, detail: text || null });
  return NextResponse.json({ message: "Remarks saved", remarks: text });
});
