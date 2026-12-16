import { NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireCompany, requirePermission, authorizeMasterWrite, ApiError } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { ensureEcomSkuTable } from "@/lib/ecomMigration";
import { assertVariantInCompany } from "@/lib/ecomHelpers";

// Marketplace SKU Master — a SKU row stays "unlinked" (SKU needed) until it is
// pointed at an Item Master variant; only linked SKUs can reach Stock Out.
const SKU_SELECT = `
  SELECT s.guid, s.platform, s.sku, s.productName, s.asin, s.itemVariantId, s.pickNote, s.isActive, s.createdAt, s.deletedAt, s.deletedBy,
         v.variantName, i.itemName, i.isTrackable AS isSerialized
  FROM ecom_sku_master s
  LEFT JOIN inventoryitemvariant v ON v.itemVariantId = s.itemVariantId AND v.companyGuid = s.companyGuid AND v.isDeleted = 0
  LEFT JOIN inventoryitemmaster i ON i.itemId = v.itemId AND i.companyGuid = s.companyGuid
`;

export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requirePermission(user, "ecomSkuMaster", "You do not have permission to view the E-commerce SKU Master.");
  await ensureEcomSkuTable();

  const { searchParams } = new URL(request.url);
  const q = (searchParams.get("q") || "").trim();
  const platform = (searchParams.get("platform") || "").trim();
  const link = searchParams.get("link"); // "linked" | "unlinked" | null (all)

  const deleted = searchParams.get("deleted") === "1";
  const where = ["s.companyGuid = ?", deleted ? "s.deletedAt IS NOT NULL" : "s.deletedAt IS NULL"];
  const params = [user.companyId];
  if (platform) { where.push("s.platform = ?"); params.push(platform); }
  if (link === "linked") where.push("s.itemVariantId IS NOT NULL");
  if (link === "unlinked") where.push("s.itemVariantId IS NULL");
  if (q) {
    where.push("(s.sku LIKE ? OR s.productName LIKE ? OR s.asin LIKE ? OR v.variantName LIKE ?)");
    const like = `%${q}%`;
    params.push(like, like, like, like);
  }

  const page = Math.max(1, Number(searchParams.get("page")) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(searchParams.get("pageSize")) || 25));
  const filtered = `${SKU_SELECT} WHERE ${where.join(" AND ")}`;
  const [rows] = await mysqlPool.query(`${filtered} ORDER BY s.createdAt DESC, s.guid LIMIT ? OFFSET ?`, [...params, pageSize, (page - 1) * pageSize]);
  const [[{ total: filteredTotal }]] = await mysqlPool.query(`SELECT COUNT(*) AS total FROM (${filtered}) x`, params);
  const [[counts]] = await mysqlPool.query(
    "SELECT SUM(deletedAt IS NULL) AS total, SUM(deletedAt IS NULL AND itemVariantId IS NULL) AS unlinked, SUM(deletedAt IS NOT NULL) AS deleted FROM ecom_sku_master WHERE companyGuid = ?",
    [user.companyId]
  );
  return NextResponse.json({
    data: rows, total: filteredTotal, page, pageSize, pages: Math.max(1, Math.ceil(filteredTotal / pageSize)),
    counts: { total: Number(counts.total) || 0, unlinked: Number(counts.unlinked) || 0, deleted: Number(counts.deleted) || 0 }, message: "Success",
  });
});

export const POST = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  authorizeMasterWrite(user, "ecomSkuMaster", { isCreate: true, denyMessage: "You do not have permission to add SKUs." });
  await ensureEcomSkuTable();

  const body = await parseJsonBody(request);
  const sku = String(body.sku || "").trim();
  const productName = String(body.productName || "").trim();
  const platform = String(body.platform || "Amazon").trim();
  const asin = String(body.asin || "").trim().toUpperCase() || null;
  const pickNote = String(body.pickNote || "").trim().slice(0, 255) || null;
  const itemVariantId = body.itemVariantId || null;
  if (!sku) throw new ApiError(400, "SKU is required.");
  if (!productName) throw new ApiError(400, "Product name is required.");

  const [dup] = await mysqlPool.query(
    "SELECT guid, deletedAt FROM ecom_sku_master WHERE companyGuid = ? AND platform = ? AND sku = ?",
    [user.companyId, platform, sku]
  );
  if (dup.length && dup[0].deletedAt) throw new ApiError(400, `SKU "${sku}" was deleted. Restore it from the Deleted view instead of adding it again.`);
  if (dup.length) throw new ApiError(400, `SKU "${sku}" already exists for ${platform}.`);
  if (itemVariantId) await assertVariantInCompany(itemVariantId, user.companyId);

  const guid = randomUUID();
  await mysqlPool.query(
    "INSERT INTO ecom_sku_master (guid, companyGuid, platform, sku, productName, asin, itemVariantId, pickNote, createdBy) VALUES (?,?,?,?,?,?,?,?,?)",
    [guid, user.companyId, platform, sku, productName.slice(0, 500), asin, itemVariantId, pickNote, user.username || user.fullName || null]
  );
  return NextResponse.json({ message: "SKU added", guid }, { status: 201 });
});
