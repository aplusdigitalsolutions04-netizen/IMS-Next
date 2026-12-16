import { NextResponse } from "next/server";
import { authenticateRequest, requireCompany, requirePermission, requireRoles } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { isSuperUser } from "@/lib/auth";
import { normalizeRole } from "@/lib/helpers";
import { MAIL_KINDS, getAskSettings, saveAskSettings, listApprovals, decideApprovals } from "@/lib/mailApprovals";

// The mails the system wanted to send by itself that wait for a Send / Don't send decision (see lib/mailApprovals.js).
// GET  -> { kinds, settings, pending, recent, isAdmin }
// POST { guid?, action: "send" | "skip" }  (no guid = every waiting mail)
// PUT  { settings: { low_stock: bool, order_stage: bool } }   Admin only: which kinds ask first
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requirePermission(user, "sentEmails", "You do not have permission to see these mails.");
  return NextResponse.json({
    kinds: MAIL_KINDS,
    settings: await getAskSettings(),
    ...(await listApprovals(user.companyId)),
    isAdmin: isSuperUser(normalizeRole(user.role)),
  });
});

export const POST = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requirePermission(user, "sentEmails", "You do not have permission to send these mails.");
  const body = await parseJsonBody(request);
  return NextResponse.json(await decideApprovals({ guid: body.guid || null, companyGuid: user.companyId, action: body.action, user }));
});

export const PUT = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requireRoles(user, ["Admin"], "Only an Admin can change this.");
  const body = await parseJsonBody(request);
  return NextResponse.json({ settings: await saveAskSettings(body.settings || {}, user.username) });
});
