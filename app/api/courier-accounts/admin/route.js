import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireCompany, requireRoles, ApiError } from "@/lib/auth";
import { logAudit } from "@/lib/auditTrail";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { COURIER_PROVIDERS } from "@/lib/courierFields";
import { adminListAccounts, adminSaveAccount, adminDeleteAccount } from "@/lib/courierSettings";

const ADMIN_ONLY = "Only an Admin can manage courier accounts.";
const providerOf = (v) => {
  if (!COURIER_PROVIDERS[v]) throw new ApiError(400, "Unknown courier.");
  return v;
};
const fail = (err) => { throw new ApiError(/CREDENTIALS_ENCRYPTION_KEY/.test(err.message) ? 500 : 400, err.message); };

// Admin page "Courier Accounts": every courier account of every company in one place, and which companies use each one.
// Passwords are never sent back, only whether one is saved.
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requireRoles(user, ["Admin"], ADMIN_ONLY);
  const [companies] = await mysqlPool.query("SELECT guid, name FROM companies ORDER BY name");
  return NextResponse.json({ accounts: await adminListAccounts(), companies });
});

// POST { provider, name, values, companyGuids, allCompanies, defaultFor } -> add an account
export const POST = withErrorHandling(async (request) => {
  const body = await parseJsonBody(request);
  const user = await authenticateRequest(request);
  requireCompany(user);
  requireRoles(user, ["Admin"], ADMIN_ONLY);
  const provider = providerOf(body.provider);
  let guid;
  try {
    guid = await adminSaveAccount({ provider, name: body.name, values: body.values || {}, companyGuids: body.companyGuids, allCompanies: !!body.allCompanies, defaultFor: body.defaultFor, actor: user.username, fallbackCompanyGuid: user.companyId });
  } catch (err) { fail(err); }
  await logAudit(request, user, { action: "Courier account added", entityType: "setting", entityName: String(body.name || ""), summary: `A ${COURIER_PROVIDERS[provider].label} account was added for ${body.allCompanies ? "all companies" : `${(body.companyGuids || []).length} company(ies)`} (no secret values are logged)` });
  return NextResponse.json({ message: "Account added", guid }, { status: 201 });
});

// PUT { guid, provider, name, values, companyGuids, allCompanies, defaultFor } -> change an account. A blank password keeps the saved one.
export const PUT = withErrorHandling(async (request) => {
  const body = await parseJsonBody(request);
  const user = await authenticateRequest(request);
  requireCompany(user);
  requireRoles(user, ["Admin"], ADMIN_ONLY);
  const provider = providerOf(body.provider);
  if (!body.guid) throw new ApiError(400, "guid is required.");
  try {
    await adminSaveAccount({ guid: body.guid, provider, name: body.name, values: body.values || {}, companyGuids: body.companyGuids, allCompanies: !!body.allCompanies, defaultFor: body.defaultFor, actor: user.username, fallbackCompanyGuid: user.companyId });
  } catch (err) { fail(err); }
  await logAudit(request, user, { action: "Courier account saved", entityType: "setting", entityName: String(body.name || ""), summary: `A ${COURIER_PROVIDERS[provider].label} account was saved (no secret values are logged)` });
  return NextResponse.json({ message: "Saved" });
});

// DELETE ?guid=
export const DELETE = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requireRoles(user, ["Admin"], ADMIN_ONLY);
  const guid = new URL(request.url).searchParams.get("guid");
  if (!guid) throw new ApiError(400, "guid is required.");
  try { await adminDeleteAccount(guid); } catch (err) { throw new ApiError(404, err.message); }
  await logAudit(request, user, { action: "Courier account deleted", entityType: "setting", entityName: guid, summary: "A courier account was deleted" });
  return NextResponse.json({ message: "Deleted" });
});
