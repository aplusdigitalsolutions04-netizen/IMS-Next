import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireCompany, requirePermission, authorizeMasterWrite, ApiError } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { ensureMailTaskTables, ensureMailStarters, trackingMailEnabled, warrantyMailEnabled, deliveredMailEnabled } from "@/lib/orderMailTasks";

// Settings of the dispatch mails: for each platform, whether the client tracking mail and the warranty mail are made (the Admin decides),
// and the warranty mail rules per brand.
// (The tracking link of each courier is on the Delivery Partner Master.)
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requirePermission(user, "emailTemplates", "You do not have permission to view the dispatch mail settings.");
  await ensureMailTaskTables();
  await ensureMailStarters(user.companyId);

  const [plats] = await mysqlPool.query("SELECT name FROM selling_platforms WHERE isActive = 1 ORDER BY sortOrder ASC, name ASC");
  const platforms = [];
  for (const p of plats) platforms.push({ name: p.name, clientTracking: await trackingMailEnabled(user.companyId, p.name), warrantyMail: await warrantyMailEnabled(user.companyId, p.name), deliveredMail: await deliveredMailEnabled(user.companyId, p.name) });

  const [rules] = await mysqlPool.query("SELECT guid, brand, toAddress, ccAddress, templateGuid, isActive FROM warranty_mail_rules WHERE companyGuid = ? ORDER BY brand ASC", [user.companyId]);
  const [brands] = await mysqlPool.query("SELECT DISTINCT brandName FROM inventorybrandmaster WHERE companyGuid = ? AND isDeleted = 0 AND brandName IS NOT NULL ORDER BY brandName ASC", [user.companyId]);
  const [templates] = await mysqlPool.query("SELECT guid, templateName FROM email_templates WHERE purpose = 'brand_warranty' AND isActive = 1 ORDER BY templateName ASC");
  return NextResponse.json({ platforms, rules, brands: brands.map((b) => b.brandName), templates });
});

// body: { platforms: [{ name, clientTracking?, warrantyMail? }] } - only the fields sent are changed
export const PUT = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  authorizeMasterWrite(user, "emailTemplates", { isCreate: false, denyMessage: "You do not have permission to change the dispatch mail settings." });
  await ensureMailTaskTables();
  const { platforms } = await parseJsonBody(request);
  if (!Array.isArray(platforms)) throw new ApiError(400, "platforms is required.");
  for (const p of platforms) {
    const name = String(p?.name || "").trim();
    if (!name) continue;
    const [[cur]] = await mysqlPool.query("SELECT clientTracking, warrantyMail, deliveredMail FROM dispatch_mail_platforms WHERE companyGuid = ? AND platform = ?", [user.companyId, name]);
    const tracking = p.clientTracking === undefined ? (cur ? cur.clientTracking : 0) : (p.clientTracking ? 1 : 0);
    const warranty = p.warrantyMail === undefined ? (cur ? cur.warrantyMail : 0) : (p.warrantyMail ? 1 : 0);
    const delivered = p.deliveredMail === undefined ? (cur ? cur.deliveredMail : 0) : (p.deliveredMail ? 1 : 0);
    await mysqlPool.query(
      "INSERT INTO dispatch_mail_platforms (companyGuid, platform, clientTracking, warrantyMail, deliveredMail) VALUES (?,?,?,?,?) ON DUPLICATE KEY UPDATE clientTracking = VALUES(clientTracking), warrantyMail = VALUES(warrantyMail), deliveredMail = VALUES(deliveredMail)",
      [user.companyId, name, tracking, warranty, delivered]
    );
  }
  return NextResponse.json({ message: "Saved" });
});
