import { NextResponse } from "next/server";
import { authenticateRequest, requireAuth, requireRoles, ApiError } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { getWelcome, saveWelcome } from "@/lib/newUserWelcome";
import { logAudit } from "@/lib/auditTrail";

// The texts a new person sees before an Admin has given access. Anyone signed in can read it (a pending user has no company and no
// permissions, so this route asks for a login only); only an Admin can change it.
export const GET = withErrorHandling(async (request) => {
  requireAuth(await authenticateRequest(request));
  return NextResponse.json(await getWelcome());
});

export const PUT = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireRoles(user, ["Admin"], "Only an Admin can change the New User Welcome page.");
  const body = await parseJsonBody(request);
  try {
    const saved = await saveWelcome(body, user.username || "Admin");
    await logAudit(request, user, { action: "New user welcome page changed", entityType: "setting", entityName: "New User Welcome", summary: "The page new users see before getting access was changed", companyGuid: null });
    return NextResponse.json(saved);
  } catch (err) { throw err.status ? new ApiError(err.status, err.message) : err; }
});
