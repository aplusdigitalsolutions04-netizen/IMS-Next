import { NextResponse } from "next/server";
import { authenticateRequest, requireAuth, requireCompany, authorizeMasterRead } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { gstForHsn } from "@/lib/itemGst";

// GET ?hsn=84433210 -> { gstRate, count }: the GST that items with this HSN code already use (used to fill the Item Master form).
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  authorizeMasterRead(user, "stat_item");
  requireAuth(user);
  requireCompany(user);
  const hsn = new URL(request.url).searchParams.get("hsn") || "";
  return NextResponse.json({ ...(await gstForHsn(user.companyId, hsn)), message: "Success" });
});
