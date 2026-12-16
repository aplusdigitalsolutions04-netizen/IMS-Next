import { NextResponse } from "next/server";
import { authenticateRequest, requireCompany, requirePermission, requireRoles } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { getQuotationFirm, saveAsset, deleteAsset, getAsset, toApiError } from "@/lib/quotations";
import { logAudit } from "@/lib/auditTrail";

// ?kind=header|footer|signature|stamp : the image itself (for the preview on the settings tab)
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requirePermission(user, "quotations", "You do not have permission to use Quotations.");
  const firm = await getQuotationFirm(user.companyId);
  if (!firm) return NextResponse.json({ message: "Not found" }, { status: 404 });
  const a = await getAsset(firm.guid, new URL(request.url).searchParams.get("kind") || "");
  if (!a) return NextResponse.json({ message: "Not found" }, { status: 404 });
  return new NextResponse(a.data, { headers: { "Content-Type": a.mime, "Cache-Control": "private, no-store" } });
});

// body: { kind, dataUrl } - Admin only
export const PUT = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requireRoles(user, ["Admin"], "Only an Admin can change the Quotation images.");
  const { kind, dataUrl } = await parseJsonBody(request);
  try {
    const firm = await getQuotationFirm(user.companyId);
    if (!firm) return NextResponse.json({ message: "Quotations is not switched on for this company." }, { status: 400 });
    await saveAsset(firm.guid, kind, dataUrl, user.username || "Admin");
    await logAudit(request, user, { action: "Quotation image changed", entityType: "setting", entityName: `Quotation ${kind}`, summary: `The ${kind} image of the quotation letterhead was replaced` });
    return NextResponse.json({ message: "Saved" });
  } catch (err) { throw toApiError(err); }
});

// ?kind=
export const DELETE = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requireRoles(user, ["Admin"], "Only an Admin can change the Quotation images.");
  try {
    const firm = await getQuotationFirm(user.companyId);
    if (!firm) return NextResponse.json({ message: "Quotations is not switched on for this company." }, { status: 400 });
    const kind = new URL(request.url).searchParams.get("kind") || "";
    await deleteAsset(firm.guid, kind);
    await logAudit(request, user, { action: "Quotation image removed", entityType: "setting", entityName: `Quotation ${kind}`, summary: `The ${kind} image of the quotation letterhead was removed` });
    return NextResponse.json({ message: "Removed" });
  } catch (err) { throw toApiError(err); }
});
