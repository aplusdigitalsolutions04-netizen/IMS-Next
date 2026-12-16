import { NextResponse } from "next/server";
import { authenticateRequest, requirePermission, ApiError } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { getBackupStatus, setReminderDays } from "@/lib/backupReminder";
import { logAudit } from "@/lib/auditTrail";

// When the last backup was taken and after how many days the Admins are reminded.
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requirePermission(user, "backupRestore", "Only Admin can view backup settings.");
  return NextResponse.json(await getBackupStatus());
});

// body: { reminderDays }
export const PUT = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requirePermission(user, "backupRestore", "Only Admin can change backup settings.");
  const { reminderDays } = await parseJsonBody(request);
  const before = await getBackupStatus();
  try {
    const after = await setReminderDays(reminderDays, user.username || user.fullName || "Admin");
    if (before.reminderDays !== after.reminderDays) {
      await logAudit(request, user, { action: "Backup reminder changed", entityType: "setting", entityName: "Backup reminder", summary: `Backup reminder after ${before.reminderDays} -> ${after.reminderDays} days`, changes: [{ field: "reminderDays", oldValue: String(before.reminderDays), newValue: String(after.reminderDays) }] });
    }
    return NextResponse.json({ message: "Saved", ...after });
  } catch (err) {
    if (err.status === 400) throw new ApiError(400, err.message);
    throw err;
  }
});
