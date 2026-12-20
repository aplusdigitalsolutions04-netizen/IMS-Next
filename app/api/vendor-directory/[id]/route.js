import { NextResponse } from "next/server";
import { authenticateRequest, requireAuth, requireCompany, requirePermission } from "@/lib/auth";
import { logUserActivity } from "@/lib/helpers";
import { mysqlPool } from "@/lib/db";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { saveOverrides, resetOverrides } from "@/lib/vendorDirectory";

const canSeeBank = (user) => user.role === "Admin" || !!user.permissions?.includes("stat_vendor");
const guard = async (request) => {
  const user = await authenticateRequest(request);
  requireAuth(user);
  requireCompany(user);
  requirePermission(user, "vendorDirectory", "You do not have permission to change Vendor Details.");
  return user;
};

// PUT { values: { key: text } }: kept on this page only, Vendor Master is not touched.
export const PUT = withErrorHandling(async (request, { params }) => {
  const user = await guard(request);
  const { id } = await params;
  const body = await parseJsonBody(request);
  await saveOverrides(user.companyId, id, body.values, user.username || null, canSeeBank(user));
  await logUserActivity(mysqlPool, user, "Vendor Details changed", [{ field: "vendor", newValue: id }], request.headers.get("x-forwarded-for") || null);
  return NextResponse.json({ message: "Saved" });
});

// DELETE ?fields=a,b (or no fields = all): the page goes back to showing Vendor Master's values.
export const DELETE = withErrorHandling(async (request, { params }) => {
  const user = await guard(request);
  const { id } = await params;
  const f = new URL(request.url).searchParams.get("fields");
  await resetOverrides(user.companyId, id, f ? f.split(",") : null);
  return NextResponse.json({ message: "Reset" });
});
