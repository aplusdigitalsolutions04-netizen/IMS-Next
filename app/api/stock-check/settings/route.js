import { NextResponse } from "next/server";
import { authenticateRequest, requireCompany, requireRoles, ApiError } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { getSettings, saveSettings } from "@/lib/stockCheck";
import { logAudit } from "@/lib/auditTrail";

// Admin: how the stock is shown, who sees a price, the default GST % (for the company the Admin is working in)
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requireRoles(user, ["Admin"], "Only an Admin can open the Stock Check setup.");
  return NextResponse.json(await getSettings(user.companyId));
});

export const PUT = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requireRoles(user, ["Admin"], "Only an Admin can change the Stock Check setup.");
  const body = await parseJsonBody(request);
  try {
    const before = await getSettings(user.companyId);
    const saved = await saveSettings(user.companyId, body, user.username || "Admin");
    await logAudit(request, user, {
      action: "Stock Check settings changed", entityType: "setting", entityName: "Stock Check", summary: "Stock Check settings were changed",
      changes: ["qtyMode", "everyonePrice", "defaultGst", "defaultMargin", "lowLevel", "showStatus"].filter((k) => String(before[k]) !== String(saved[k])).map((k) => ({ field: k, oldValue: String(before[k] ?? ""), newValue: String(saved[k] ?? "") })),
    });
    return NextResponse.json(saved);
  } catch (err) { throw err.status ? new ApiError(err.status, err.message) : err; }
});
