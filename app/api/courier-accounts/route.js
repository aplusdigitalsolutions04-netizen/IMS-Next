import { NextResponse } from "next/server";
import { authenticateRequest, requireCompany, requireRoles, requirePermission, ApiError } from "@/lib/auth";
import { logAudit } from "@/lib/auditTrail";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { COURIER_PROVIDERS } from "@/lib/courierFields";
import { listAccountsForForm, saveCourierAccount, deleteCourierAccount } from "@/lib/courierSettings";

const providerOf = (v) => {
  if (!COURIER_PROVIDERS[v]) throw new ApiError(400, "Unknown courier.");
  return v;
};

// A company's own courier accounts (Courier Settings). Passwords are never sent back, only whether one is saved.
// GET ?provider=indiapost (optional) -> { accounts }
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requirePermission(user, "deliveryPartnerMaster", "You do not have permission to view the courier settings.");
  const provider = new URL(request.url).searchParams.get("provider");
  const all = await listAccountsForForm(user.companyId);
  return NextResponse.json({ accounts: provider ? all.filter((a) => a.provider === provider) : all });
});

// POST { provider, name, values, isDefault } -> add an account. Admin only: these are account logins.
export const POST = withErrorHandling(async (request) => {
  const body = await parseJsonBody(request);
  const user = await authenticateRequest(request);
  requireCompany(user);
  requireRoles(user, ["Admin"], "Only an Admin can change the courier settings.");
  const provider = providerOf(body.provider);
  let guid;
  try {
    guid = await saveCourierAccount({ provider, name: body.name, companyGuid: user.companyId, values: body.values || {}, isDefault: !!body.isDefault, actor: user.username });
  } catch (err) {
    throw new ApiError(/CREDENTIALS_ENCRYPTION_KEY/.test(err.message) ? 500 : 400, err.message);
  }
  await logAudit(request, user, { action: "Courier account added", entityType: "setting", entityName: String(body.name || ""), summary: `A ${COURIER_PROVIDERS[provider].label} account was added (no secret values are logged)` });
  return NextResponse.json({ message: "Account added", guid }, { status: 201 });
});

// PUT { guid, provider, name, values, isDefault } -> change an account. A blank password keeps the saved one.
export const PUT = withErrorHandling(async (request) => {
  const body = await parseJsonBody(request);
  const user = await authenticateRequest(request);
  requireCompany(user);
  requireRoles(user, ["Admin"], "Only an Admin can change the courier settings.");
  const provider = providerOf(body.provider);
  if (!body.guid) throw new ApiError(400, "guid is required.");
  try {
    await saveCourierAccount({ guid: body.guid, provider, name: body.name, companyGuid: user.companyId, values: body.values || {}, isDefault: !!body.isDefault, actor: user.username });
  } catch (err) {
    throw new ApiError(/CREDENTIALS_ENCRYPTION_KEY/.test(err.message) ? 500 : 400, err.message);
  }
  await logAudit(request, user, { action: "Courier account saved", entityType: "setting", entityName: String(body.name || ""), summary: `A ${COURIER_PROVIDERS[provider].label} account was saved (no secret values are logged)` });
  return NextResponse.json({ message: "Saved" });
});

// DELETE ?guid= -> remove an account. Shipments already booked with it keep their record but can no longer be looked up through it.
export const DELETE = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requireRoles(user, ["Admin"], "Only an Admin can change the courier settings.");
  const guid = new URL(request.url).searchParams.get("guid");
  if (!guid) throw new ApiError(400, "guid is required.");
  try { await deleteCourierAccount(guid, user.companyId); } catch (err) { throw new ApiError(404, err.message); }
  await logAudit(request, user, { action: "Courier account deleted", entityType: "setting", entityName: guid, summary: "A courier account was deleted" });
  return NextResponse.json({ message: "Deleted" });
});
