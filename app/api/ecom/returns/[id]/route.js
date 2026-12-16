import { NextResponse } from "next/server";
import { authenticateRequest, requireCompany, requirePermission, authorizeMasterWrite, authorizeMasterDelete, ApiError } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { mapEcomErrors } from "@/lib/ecomHelpers";
import { getReturn, setCarrierStatus, setClosed } from "@/lib/ecom/returns";
import { softDeleteReturn } from "@/lib/ecom/softDelete";

export const GET = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requirePermission(user, "ecomReturns", "You do not have permission to view returns.");
  const { id } = await params;
  const data = await getReturn(user.companyId, id);
  if (!data) throw new ApiError(404, "Return not found.");
  return NextResponse.json({ ...data, message: "Success" });
});

// body: { carrierStatus } or { closed: true | false }
export const PATCH = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  authorizeMasterWrite(user, "ecomReturns", { isCreate: false, denyMessage: "You do not have permission to change returns." });
  const { id } = await params;
  const body = await parseJsonBody(request);
  const actor = user.username || user.fullName || "user";
  if (body.carrierStatus !== undefined) await mapEcomErrors(() => setCarrierStatus({ companyGuid: user.companyId, returnGuid: id, carrierStatus: body.carrierStatus, actor }));
  if (body.closed !== undefined) await mapEcomErrors(() => setClosed({ companyGuid: user.companyId, returnGuid: id, closed: !!body.closed, actor }));
  return NextResponse.json({ message: "Return updated" });
});

// Soft delete: only while no goods were received against the return. Restore: POST .../restore.
export const DELETE = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  authorizeMasterDelete(user, "ecomReturns", "You do not have permission to delete returns.");
  const { id } = await params;
  await mapEcomErrors(() => softDeleteReturn({ companyGuid: user.companyId, returnGuid: id, actor: user.username || user.fullName || "user" }));
  return NextResponse.json({ message: "Return deleted" });
});
