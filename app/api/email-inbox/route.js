import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requirePermission, isSuperUser } from "@/lib/auth";
import { normalizeRole } from "@/lib/helpers";
import { withErrorHandling } from "@/lib/apiResponse";
import { senderRuleExclusion } from "@/lib/emailSenderRules";
import { ensureEmailAccountsOwnerColumn, ensureEmailAccountsSharedColumn } from "@/lib/emailAccountsMigration";

export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requirePermission(user, "emailInbox", "Only Admin can view the email inbox.");
  await ensureEmailAccountsOwnerColumn();
  await ensureEmailAccountsSharedColumn();

  const { searchParams } = new URL(request.url);
  const purpose = searchParams.get("purpose");
  let clause = purpose ? "AND m.purpose = ?" : "";
  const params = purpose ? [purpose] : [];

  // Whoever added a webmail account, or anyone Admin explicitly shared it
  // with (sharedWith), is who can actually read its mail — everyone else
  // just sees the account exists in the picker (see /api/email-accounts),
  // not its contents.
  if (!isSuperUser(normalizeRole(user.role))) {
    clause += " AND (a.createdBy = ? OR JSON_CONTAINS(a.sharedWith, JSON_QUOTE(?)))";
    params.push(user.id, String(user.id));
  }
  // mails an Admin kept for other people only (Email Accounts > sender rules)
  const rule = await senderRuleExclusion(user, isSuperUser(normalizeRole(user.role)));
  clause += rule.sql;
  params.push(...rule.params);

  // Each company sees its own mailbox mail. A mail saved without a company takes the company of the mailbox it came from, and a
  // mailbox that belongs to no company is for every company. An Admin can look at every company with ?all=1.
  const wantAll = searchParams.get("all") === "1" && isSuperUser(normalizeRole(user.role));
  if (!wantAll && user.companyId) {
    clause += " AND (COALESCE(m.companyGuid, a.companyGuid) = ? OR COALESCE(m.companyGuid, a.companyGuid) IS NULL)";
    params.push(user.companyId);
  }

  const [rows] = await mysqlPool.query(
    `SELECT m.*, a.accountName, c.name as companyName
     FROM email_messages m
     LEFT JOIN email_accounts a ON m.emailAccountGuid = a.guid
     LEFT JOIN companies c ON COALESCE(m.companyGuid, a.companyGuid) = c.guid
     WHERE 1=1 ${clause}
     ORDER BY m.receivedAt DESC
     LIMIT 200`,
    params
  );
  return NextResponse.json({ data: rows });
});
