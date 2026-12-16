import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireAuth } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";

// The signed-in person's own recent logins (from the user-activity log, which records every login):
// { current, previous } - the login of this session and the one before it (null when there is none).
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireAuth(user);
  const [rows] = await mysqlPool.query(
    "SELECT changedAt FROM useractivitylogs WHERE username = ? AND action = 'Login' ORDER BY changedAt DESC LIMIT 2",
    [user.username]
  );
  return NextResponse.json({ current: rows[0]?.changedAt || null, previous: rows[1]?.changedAt || null });
});
