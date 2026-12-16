import { NextResponse } from "next/server";
import { authenticateRequest, requirePermission, isSuperUser, ApiError } from "@/lib/auth";
import { normalizeRole } from "@/lib/helpers";
import { mysqlPool } from "@/lib/db";
import { sendManualReminder } from "@/lib/mailer";
import { withErrorHandling } from "@/lib/apiResponse";

// Purely manual — fires only when an admin clicks "Send Reminder" on a
// specific sent email in the Sent Emails page. Nothing in this app calls
// this on a schedule or automatically.
export const POST = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  requirePermission(user, "sentEmails", "Only Admin can send reminders.");
  const { id } = await params;
  const body = await request.json().catch(() => ({}));
  const templateGuid = String(body?.templateGuid || "").trim();
  if (!templateGuid) throw new ApiError(400, "Pick a reminder template.");
  const [[mail]] = await mysqlPool.query("SELECT companyGuid FROM email_sent_log WHERE guid = ?", [id]);
  if (!mail) throw new ApiError(404, "Sent email not found");
  if (!isSuperUser(normalizeRole(user.role)) && user.companyId && mail.companyGuid && mail.companyGuid !== user.companyId) throw new ApiError(403, "This email was sent from another company.");

  try {
    await sendManualReminder(id, { templateGuid, sender: user });
  } catch (err) {
    throw new ApiError(400, err.message || "Failed to send reminder");
  }

  return NextResponse.json({ message: "Reminder sent" });
});
