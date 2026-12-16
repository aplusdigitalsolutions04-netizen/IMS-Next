import { NextResponse } from "next/server";
import { authenticateRequest, requireCompany, requirePermission, requireRoles } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { ensureQuotationTables, getQuotationFirm, getQuotationFirms, getSettings, saveSettings, toApiError } from "@/lib/quotations";
import { logAudit } from "@/lib/auditTrail";

// The settings of the company the user is working in: letterhead images, number series, defaults. Everyone with the permission can read it
// (the page needs it to say what to do); only an Admin can change it. Each company that has Quotations on keeps its own.
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requirePermission(user, "quotations", "You do not have permission to use Quotations.");
  await ensureQuotationTables();
  const firm = await getQuotationFirm(user.companyId); // null = Quotations is not switched on in this company
  const isAdmin = String(user.role || "").toLowerCase() === "admin";
  const anyOn = (await getQuotationFirms()).length > 0;
  return NextResponse.json({ firm, isFirmActive: !!firm, anyOn, settings: firm ? await getSettings(firm.guid) : null, isAdmin });
});

// body: { numberPrefix, nextNumber?, signatoryName, signatoryTitle, deliveryDays, paymentDays, validityDays, gstPct } - for the company the Admin is working in
export const PUT = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requireRoles(user, ["Admin"], "Only an Admin can change the Quotation settings.");
  const body = await parseJsonBody(request);
  try {
    await ensureQuotationTables();
    const firm = await getQuotationFirm(user.companyId);
    if (!firm) return NextResponse.json({ message: "Quotations is not switched on for this company. Switch it on first (Company Master > Edit company > Features)." }, { status: 409 });
    const settings = await saveSettings(firm.guid, body, user.username || "Admin");
    await logAudit(request, user, { action: "Quotation settings changed", entityType: "setting", entityName: "Quotations", summary: `Quotation settings saved for ${firm.name}` });
    return NextResponse.json({ message: "Saved", firm, settings });
  } catch (err) { throw toApiError(err); }
});
