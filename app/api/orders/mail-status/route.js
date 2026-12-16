import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireCompany, authorizeOrdersRequest } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { ensureSentLogColumn } from "@/lib/mailer";

// One line per order that has mail on record: how many mails went out and how many got a reply.
// Feeds the "Mail" filter of the Order Processing list. Orders with no row here have no mail.
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  authorizeOrdersRequest(user, "GET", new URL(request.url).pathname, null);
  await ensureSentLogColumn();

  const [rows] = await mysqlPool.query(
    `SELECT orderGuid, purpose, COUNT(*) AS sent, SUM(repliedAt IS NOT NULL) AS replied
     FROM email_sent_log
     WHERE companyGuid = ? AND orderGuid IS NOT NULL AND orderGuid <> ''
     GROUP BY orderGuid, purpose`,
    [user.companyId]
  );
  const data = {};
  const used = new Set();
  for (const r of rows) {
    const o = (data[r.orderGuid] ||= { sent: 0, replied: 0, purposes: [] });
    o.sent += Number(r.sent);
    o.replied += Number(r.replied || 0);
    if (r.purpose) { o.purposes.push(r.purpose); used.add(r.purpose); }
  }
  // Only the purposes that were actually used on orders, named as set up under Email Accounts > Manage Purposes.
  let purposes = [];
  if (used.size) {
    const [p] = await mysqlPool.query("SELECT purposeKey, label FROM email_purposes WHERE purposeKey IN (?) ORDER BY label ASC", [[...used]]);
    const labelOf = new Map(p.map((x) => [x.purposeKey, x.label]));
    purposes = [...used].map((k) => ({ key: k, label: labelOf.get(k) || k })).sort((x, y) => x.label.localeCompare(y.label));
  }
  return NextResponse.json({ data, purposes, message: "Success" });
});
