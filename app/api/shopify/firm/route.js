import { NextResponse } from "next/server";
import { authenticateRequest, requireAuth, requireCompany, requireRoles } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { getShopifyFirms, setShopifyEnabled } from "@/lib/shopifyFirms";
import { logAudit } from "@/lib/auditTrail";

// Which companies have Shopify switched on (the menu shows it only in those). Anyone signed in may ask; only an Admin can change it.
export const GET = withErrorHandling(async (request) => {
  requireAuth(await authenticateRequest(request));
  const firms = await getShopifyFirms();
  return NextResponse.json({ firms, firmGuids: firms.map((f) => f.guid) });
});

// body: { companyGuid, enabled: true|false } - switches Shopify on or off for that ONE company; the others are not touched.
export const PUT = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requireRoles(user, ["Admin"], "Only an Admin can switch Shopify on or off for a company.");
  const body = await parseJsonBody(request);
  if (!body.companyGuid) return NextResponse.json({ message: "Choose a company." }, { status: 400 });
  const enabled = !(body.enabled === false || body.enabled === 0 || body.enabled === "false");
  await setShopifyEnabled(String(body.companyGuid), enabled, user.username || "Admin");
  const firms = await getShopifyFirms();
  const name = firms.find((f) => f.guid === String(body.companyGuid))?.name || String(body.companyGuid);
  await logAudit(request, user, { action: enabled ? "Shopify switched on" : "Shopify switched off", entityType: "setting", entityName: "Shopify", summary: `Shopify ${enabled ? "switched on for" : "switched off for"} ${name}` });
  return NextResponse.json({ firms, firmGuids: firms.map((f) => f.guid) });
});
