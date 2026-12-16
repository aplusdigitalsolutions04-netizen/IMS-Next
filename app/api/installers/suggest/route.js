import { NextResponse } from "next/server";
import { authenticateRequest, requireCompany } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { suggestInstallers, syncInstallersFromInstallations } from "@/lib/installerMaster";

// GET ?address=<the order's delivery address>&pincode=<optional> -> { suggestions: [{ name, phone, pincode, city, state, why, ... }] }
// Used where an order is marked "Installation: Yes", so the technician for that place is suggested from Installer Master.
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  const sp = new URL(request.url).searchParams;
  await syncInstallersFromInstallations(user.companyId).catch(() => {});
  return NextResponse.json({ suggestions: await suggestInstallers(user.companyId, { address: sp.get("address") || "", pincode: sp.get("pincode") || "" }) });
});
