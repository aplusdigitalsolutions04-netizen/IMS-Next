import { NextResponse } from "next/server";
import { authenticateRequest, requireCompany } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { getDataVersion } from "@/lib/dataVersion";

// "Has anything changed?" - a tiny read-only answer (one number) any signed-in user may ask. The browser downloads the large lists again only when it differs from the last one it saw.
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  return NextResponse.json({ version: await getDataVersion() }, { headers: { "Cache-Control": "no-store" } });
});
