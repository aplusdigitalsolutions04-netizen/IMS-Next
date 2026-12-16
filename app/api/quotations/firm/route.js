import { NextResponse } from "next/server";
import { authenticateRequest, requireAuth, requireCompany, requireRoles } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { ensureQuotationTables, getQuotationFirms, setQuotationEnabled, toApiError } from "@/lib/quotations";
import { logAudit } from "@/lib/auditTrail";

// Which companies have Quotations switched on (the menu shows it only in those). Anyone signed in may ask; only an Admin can change it.
export const GET = withErrorHandling(async (request) => {
  requireAuth(await authenticateRequest(request));
  await ensureQuotationTables();
  const firms = await getQuotationFirms();
  return NextResponse.json({ firms, firmGuids: firms.map((f) => f.guid) });
});

// body: { companyGuid, enabled: true|false } - switches Quotations on or off for that ONE company; the others are not touched.
export const PUT = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requireRoles(user, ["Admin"], "Only an Admin can switch Quotations on or off for a company.");
  const body = await parseJsonBody(request);
  try {
    await ensureQuotationTables();
    if (!body.companyGuid) return NextResponse.json({ message: "Choose a company." }, { status: 400 });
    const enabled = !(body.enabled === false || body.enabled === 0 || body.enabled === "false");
    await setQuotationEnabled(String(body.companyGuid), enabled, user.username || "Admin");
    const firms = await getQuotationFirms();
    const name = firms.find((f) => f.guid === String(body.companyGuid))?.name || String(body.companyGuid);
    await logAudit(request, user, {
      action: enabled ? "Quotations switched on" : "Quotations switched off", entityType: "setting", entityName: "Quotations",
      summary: `Quotations ${enabled ? "switched on for" : "switched off for"} ${name}`,
    });
    return NextResponse.json({ firms, firmGuids: firms.map((f) => f.guid) });
  } catch (err) { throw toApiError(err); }
});
