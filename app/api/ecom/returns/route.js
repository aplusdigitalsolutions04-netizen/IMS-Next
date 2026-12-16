import { NextResponse } from "next/server";
import { authenticateRequest, requireCompany, requirePermission, authorizeMasterWrite, ApiError } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { mapEcomErrors } from "@/lib/ecomHelpers";
import { listReturns, registerReturn } from "@/lib/ecom/returns";

const actorOf = (user) => user.username || user.fullName || "user";

// Register of returns with the dashboard counts. status filters by the order line's return status.
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requirePermission(user, "ecomReturns", "You do not have permission to view returns.");
  const { searchParams } = new URL(request.url);
  const data = await listReturns(user.companyId, {
    q: searchParams.get("q") || "", status: searchParams.get("status") || "", deleted: searchParams.get("deleted") === "1",
    page: Math.max(1, Number(searchParams.get("page")) || 1), pageSize: Math.min(100, Math.max(1, Number(searchParams.get("pageSize")) || 25)),
  });
  return NextResponse.json({ ...data, message: "Success" });
});

// Register a return AWB against one stocked-out order line.
export const POST = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  authorizeMasterWrite(user, "ecomReturns", { isCreate: true, denyMessage: "You do not have permission to register returns." });
  const body = await parseJsonBody(request);
  const result = await mapEcomErrors(() => registerReturn({ companyGuid: user.companyId, itemGuid: body.itemGuid, returnAwb: body.returnAwb, expectedQty: body.expectedQty, actor: actorOf(user) }));
  return NextResponse.json({ message: "Return registered", ...result }, { status: 201 });
});
