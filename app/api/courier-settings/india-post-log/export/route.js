import { NextResponse } from "next/server";
import { authenticateRequest, requireCompany, requireRoles } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { buildReport } from "@/lib/indiaPostLog";

// GET ?mode=latest|all&format=txt|json -> the API log as a file to send to India Post for UAT verification (Admin)
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requireRoles(user, ["Admin"], "Only an Admin can download the India Post API log.");
  const sp = new URL(request.url).searchParams;
  const r = await buildReport(user.companyId, sp.get("mode") === "all" ? "all" : "latest", sp.get("format") === "json" ? "json" : "txt");
  return new NextResponse(r.body, { headers: { "Content-Type": r.type, "Content-Disposition": `attachment; filename="${r.filename}"`, "Cache-Control": "no-store" } });
});
