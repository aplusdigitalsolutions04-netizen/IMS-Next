import { NextResponse } from "next/server";
import { authenticateRequest, requirePermission, ApiError } from "@/lib/auth";
import { logAudit } from "@/lib/auditTrail";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { RETENTION_SETTINGS, MAX_DAYS, getRetentionDays, setRetentionDays, getRetentionStats } from "@/lib/dataRetention";

const PERMISSION = "dataRetention";

// The days to keep notifications and API logs, with the current row counts.
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requirePermission(user, PERMISSION, "You do not have permission to view data retention settings.");
  const [days, stats] = await Promise.all([getRetentionDays(), getRetentionStats()]);
  return NextResponse.json({
    days, stats, maxDays: MAX_DAYS,
    settings: RETENTION_SETTINGS.map((s) => ({ field: s.field, label: s.label, description: s.description, default: s.def })),
  });
});

// body: { notificationDays, apiLogDays, apiLogErrorDays }, each a whole number of days (0 = never delete)
export const PUT = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requirePermission(user, PERMISSION, "You do not have permission to change data retention settings.");
  const body = await parseJsonBody(request);
  try {
    const before = await getRetentionDays();
    const days = await setRetentionDays(body, user.username || user.fullName || "user");
    const changes = Object.keys(days).filter((k) => String(before[k]) !== String(days[k])).map((k) => ({ field: k, oldValue: String(before[k]), newValue: String(days[k]) }));
    if (changes.length) await logAudit(request, user, { action: "Data retention settings changed", entityType: "setting", entityName: "Data Retention", summary: changes.map((c) => c.field).join(", ") + " changed", changes });
    return NextResponse.json({ message: "Saved", days });
  } catch (err) {
    if (err.status === 400) throw new ApiError(400, err.message);
    throw err;
  }
});
