import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireCompany, ApiError } from "@/lib/auth";
import { authorizeWarranty } from "@/lib/warrantyAuth";
import { logUserActivity } from "@/lib/helpers";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { ensureBrandWarrantyTable, cleanCheckUrl } from "@/lib/brandWarranty";

export const PUT = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  authorizeWarranty(user, "PUT");
  await ensureBrandWarrantyTable();
  const { id } = await params;
  const body = await parseJsonBody(request);
  let checkUrl = null;
  try { checkUrl = cleanCheckUrl(body.checkUrl); } catch (e) { throw new ApiError(400, e.message); }
  const [res] = await mysqlPool.query(
    "UPDATE brand_warranty SET checkUrl = ?, defaultPeriod = ?, note = ? WHERE guid = ? AND companyGuid = ? AND isActive = 1",
    [checkUrl, String(body.defaultPeriod || "").trim().slice(0, 40) || null, String(body.note || "").trim().slice(0, 500) || null, id, user.companyId]
  );
  if (!res.affectedRows) throw new ApiError(404, "Warranty setting not found.");
  await logUserActivity(mysqlPool, user, "Update Brand Warranty", [{ field: "guid", newValue: id }], request.headers.get("x-forwarded-for") || null);
  return NextResponse.json({ message: "Saved" });
});

export const DELETE = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  authorizeWarranty(user, "PUT");
  await ensureBrandWarrantyTable();
  const { id } = await params;
  const [[row]] = await mysqlPool.query("SELECT brandName FROM brand_warranty WHERE guid = ? AND companyGuid = ?", [id, user.companyId]);
  if (!row) throw new ApiError(404, "Warranty setting not found.");
  await mysqlPool.query("UPDATE brand_warranty SET isActive = 0 WHERE guid = ? AND companyGuid = ?", [id, user.companyId]);
  await logUserActivity(mysqlPool, user, "Delete Brand Warranty", [{ field: "brand", oldValue: row.brandName, newValue: "Deleted" }], request.headers.get("x-forwarded-for") || null);
  return NextResponse.json({ message: "Deleted" });
});
