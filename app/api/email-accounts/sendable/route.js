import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireCompany } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { ensureEmailAccountsSignatureColumn } from "@/lib/emailAccountsMigration";

// The email accounts a person can SEND from when writing a mail for their company: the company's own and the ones for all companies.
// Anyone who may write a mail needs this list (to see and change the "from" account), so it is not limited to people who manage Email
// Accounts; no host, username or password is returned.
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  await ensureEmailAccountsSignatureColumn();
  const [rows] = await mysqlPool.query(
    `SELECT guid, accountName, fromEmail, fromName, purpose, signature, isActive, companyGuid
     FROM email_accounts WHERE isActive = 1 AND (companyGuid = ? OR companyGuid IS NULL) ORDER BY accountName ASC, purpose ASC`,
    [user.companyId]
  );
  return NextResponse.json({ data: rows.map((r) => ({ ...r, isActive: !!r.isActive })) });
});
