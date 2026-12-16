import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requirePermission, isSuperUser, ApiError } from "@/lib/auth";
import { normalizeRole } from "@/lib/helpers";
import { withErrorHandling } from "@/lib/apiResponse";
import { listReminderTemplates } from "@/lib/reminderTemplates";

// The reminder templates the Sent Emails "Send Reminder" popup offers for this sent mail.
export const GET = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  requirePermission(user, "sentEmails", "Only Admin can send reminders.");
  const { id } = await params;
  const [[row]] = await mysqlPool.query("SELECT companyGuid FROM email_sent_log WHERE guid = ?", [id]);
  if (!row) throw new ApiError(404, "Sent email not found");
  if (!isSuperUser(normalizeRole(user.role)) && user.companyId && row.companyGuid && row.companyGuid !== user.companyId) throw new ApiError(403, "This email was sent from another company.");
  const templates = await listReminderTemplates(row.companyGuid);
  return NextResponse.json({ data: templates.map(({ guid, templateName, emailSubject }) => ({ guid, templateName, emailSubject })) });
});
