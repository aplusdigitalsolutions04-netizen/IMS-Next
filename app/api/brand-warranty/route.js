import { NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireAuth, requireCompany, ApiError } from "@/lib/auth";
import { authorizeWarranty } from "@/lib/warrantyAuth";
import { logUserActivity } from "@/lib/helpers";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { ensureBrandWarrantyTable, seedHpRule, cleanCheckUrl } from "@/lib/brandWarranty";

// Anyone who is logged in can read the rules (the order screens need them to show the right warranty link);
// changing them needs the Warranty permission.
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireAuth(user);
  requireCompany(user);
  await ensureBrandWarrantyTable();
  await seedHpRule(user.companyId);
  const [rows] = await mysqlPool.query(
    "SELECT guid, brandName, checkUrl, defaultPeriod, note FROM brand_warranty WHERE companyGuid = ? AND isActive = 1 ORDER BY brandName ASC",
    [user.companyId]
  );
  return NextResponse.json({ data: rows });
});

export const POST = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  authorizeWarranty(user, "PUT");
  await ensureBrandWarrantyTable();
  const body = await parseJsonBody(request);
  const brandName = String(body.brandName || "").trim().slice(0, 150);
  if (!brandName) throw new ApiError(400, "Choose the brand.");
  let checkUrl = null;
  try { checkUrl = cleanCheckUrl(body.checkUrl); } catch (e) { throw new ApiError(400, e.message); }
  const [[dup]] = await mysqlPool.query("SELECT guid FROM brand_warranty WHERE companyGuid = ? AND brandName = ? AND isActive = 1", [user.companyId, brandName]);
  if (dup) throw new ApiError(400, `${brandName} already has a warranty setting. Edit it instead.`);
  const guid = randomUUID();
  await mysqlPool.query(
    `INSERT INTO brand_warranty (guid, companyGuid, brandName, checkUrl, defaultPeriod, note) VALUES (?,?,?,?,?,?)
     ON DUPLICATE KEY UPDATE guid = VALUES(guid), checkUrl = VALUES(checkUrl), defaultPeriod = VALUES(defaultPeriod), note = VALUES(note), isActive = 1`,
    [guid, user.companyId, brandName, checkUrl, String(body.defaultPeriod || "").trim().slice(0, 40) || null, String(body.note || "").trim().slice(0, 500) || null]
  );
  await logUserActivity(mysqlPool, user, "Add Brand Warranty", [{ field: "brand", newValue: brandName }], request.headers.get("x-forwarded-for") || null);
  return NextResponse.json({ message: "Saved", guid }, { status: 201 });
});
