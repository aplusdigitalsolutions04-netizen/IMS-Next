import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requirePermission } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { ensureUserTypeColumn, isVisitor } from "@/lib/userType";

// The people an email account can be shared with (the "Shared With" list on Email Accounts). Only id and name are
// returned, so whoever can add email accounts can pick people without also needing the User Management permission.
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requirePermission(user, "emailAccounts", "You do not have permission to view email accounts.");
  await ensureUserTypeColumn();
  const [rows] = await mysqlPool.query("SELECT userid, username, fullName, role, userType FROM users ORDER BY fullName, username");
  const data = rows
    .filter((r) => !isVisitor(r))
    .map((r) => ({ id: r.userid, name: r.fullName || r.username }));
  return NextResponse.json({ data });
});
