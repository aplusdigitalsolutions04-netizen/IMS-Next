import { NextResponse } from "next/server";
import { authenticateRequest, requireCompany, requireShippingAccess } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { syncDelhivery } from "@/lib/delhiverySync";

// POST -> checks every unfinished Delhivery order of the active company right now and moves its logistics status forward
// (the same job that also runs by itself every few hours). Returns { checked, updated, delivered, returned, notFound }.
export const POST = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requireShippingAccess(user);
  const result = await syncDelhivery({ companyGuid: user.companyId, actor: user.username || "Delhivery" });
  return NextResponse.json({ ...result, message: result.checked ? `Checked ${result.checked} order(s): ${result.updated} updated.` : "No Delhivery order to check." });
});
