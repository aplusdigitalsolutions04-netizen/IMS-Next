import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requirePermission, isSuperUser } from "@/lib/auth";
import { normalizeRole } from "@/lib/helpers";
import { ensureSentLogColumn } from "@/lib/mailer";
import { withErrorHandling } from "@/lib/apiResponse";

export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requirePermission(user, "sentEmails", "Only Admin can view sent emails.");

  await ensureSentLogColumn();
  // Each company sees the mail that was sent from it. A mail with no company (sent before companies were recorded) shows
  // everywhere. An Admin can look at every company with ?all=1.
  const wantAll = new URL(request.url).searchParams.get("all") === "1" && isSuperUser(normalizeRole(user.role));
  const [rows] = await mysqlPool.query(`
    SELECT s.*, c.name as companyName
    FROM email_sent_log s
    LEFT JOIN email_accounts ea ON s.emailAccountGuid = ea.guid
    LEFT JOIN companies c ON COALESCE(s.companyGuid, ea.companyGuid) = c.guid
    ${wantAll || !user.companyId ? "" : "WHERE (COALESCE(s.companyGuid, ea.companyGuid) = ? OR COALESCE(s.companyGuid, ea.companyGuid) IS NULL)"}
    ORDER BY s.sentAt DESC
    LIMIT 500
  `, wantAll || !user.companyId ? [] : [user.companyId]);
  // Two people can each have added the SAME mailbox as their own account row. Tag every row with the mailbox
  // address so the Sent tab can show that mailbox's mail to both (matched in JS - no cross-table guid join).
  const [accs] = await mysqlPool.query("SELECT guid, smtpUser FROM email_accounts");
  const mailboxOf = new Map(accs.map((a) => [a.guid, String(a.smtpUser || "").trim().toLowerCase()]));
  return NextResponse.json({ data: rows.map((r) => ({ ...r, mailbox: mailboxOf.get(r.emailAccountGuid) || null })) });
});
