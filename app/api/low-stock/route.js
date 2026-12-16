import { NextResponse } from "next/server";
import { authenticateRequest, requireCompany, requirePermission, ApiError } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { listWatched, getLowStockSettings, saveLowStockSettings } from "@/lib/lowStock";
import { logAudit } from "@/lib/auditTrail";

const PERM = "lowStockAlerts";

// The items being watched in the active company (stock now vs the level the user chose) + the alert settings.
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requirePermission(user, PERM, "You do not have permission to use Low Stock Alerts.");
  const [items, settings] = await Promise.all([listWatched(user.companyId), getLowStockSettings()]);
  return NextResponse.json({ items, settings, lowCount: items.filter((i) => i.low).length });
});

// body: { emails, repeatDays, mailEnabled }
export const PUT = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requirePermission(user, PERM, "You do not have permission to use Low Stock Alerts.");
  const body = await parseJsonBody(request);
  const before = await getLowStockSettings();
  try {
    const settings = await saveLowStockSettings(body, user.username || user.fullName || "user");
    const changes = ["emails", "repeatDays", "mailEnabled"].filter((k) => String(before[k]) !== String(settings[k])).map((k) => ({ field: k, oldValue: String(before[k]), newValue: String(settings[k]) }));
    if (changes.length) await logAudit(request, user, { category: "stock", action: "Low stock settings changed", entityType: "setting", entityName: "Low Stock Alerts", summary: changes.map((c) => c.field).join(", ") + " changed", changes });
    return NextResponse.json({ message: "Saved", settings });
  } catch (err) {
    if (err.status === 400) throw new ApiError(400, err.message);
    throw err;
  }
});
