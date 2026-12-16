import { NextResponse } from "next/server";
import { authenticateRequest, requireCompany, requireRoles } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { setCourierAccount } from "@/lib/courierContext";
import { runUatTests } from "@/lib/indiaPostUatTest";

// POST -> calls every India Post API once with sample data (UAT server only) so the answers are in the API log (Admin).
export const POST = withErrorHandling(async (request) => {
  const body = await parseJsonBody(request);
  const user = await authenticateRequest(request);
  requireCompany(user);
  requireRoles(user, ["Admin"], "Only an Admin can run the India Post UAT test.");
  if (body.accountGuid) setCourierAccount(String(body.accountGuid));
  return NextResponse.json({ steps: await runUatTests({ actor: user.username || "UAT test", companyGuid: user.companyId }) });
});
