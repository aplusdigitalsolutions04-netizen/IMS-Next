import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireAuth, requireCompany, authorizeMasterRead } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { ensureGstColumn } from "@/lib/itemGst";

export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  authorizeMasterRead(user, "stat_item");
  requireAuth(user);
  requireCompany(user);

  await ensureGstColumn();
  const { searchParams } = new URL(request.url);
  const page = parseInt(searchParams.get("page")) || 1;
  const limit = parseInt(searchParams.get("limit")) || 1000;
  const offset = (page - 1) * limit;
  const categoryId = searchParams.get("categoryId");
  const search = searchParams.get("search");
  // "true"/"false" (not just truthy/falsy) so "isTrackable not sent at all"
  // (show everything) is distinguishable from "isTrackable=false" (only
  // non-serialized items) — both are falsy as plain strings otherwise.
  const isTrackableParam = searchParams.get("isTrackable");

  let whereExtra = "";
  const extraParams = [];
  if (categoryId) { whereExtra += " AND i.categoryId = ?"; extraParams.push(categoryId); }
  if (isTrackableParam === "true" || isTrackableParam === "false") {
    whereExtra += " AND i.isTrackable = ?";
    extraParams.push(isTrackableParam === "true" ? 1 : 0);
  }
  // The search also finds an item by the name of one of its variants (and the list then says which variant matched).
  const VARIANT_MATCH = "SELECT 1 FROM inventoryitemvariant v WHERE v.itemId = i.itemId AND v.isDeleted = 0 AND v.variantName LIKE ?";
  if (search) {
    whereExtra += ` AND (i.itemName LIKE ? OR i.itemCode LIKE ? OR i.hsnCode LIKE ? OR b.brandName LIKE ? OR c.categoryName LIKE ? OR EXISTS (${VARIANT_MATCH}))`;
    extraParams.push(`%${search}%`, `%${search}%`, `%${search}%`, `%${search}%`, `%${search}%`, `%${search}%`);
  }
  const countParams = [user.companyId, ...extraParams];

  const [countRows] = await mysqlPool.query(
    `SELECT COUNT(*) as total FROM inventoryitemmaster i
     LEFT JOIN inventorybrandmaster b ON i.brandId = b.brandId
     LEFT JOIN inventorycategorymaster c ON i.categoryId = c.categoryId
     WHERE i.isDeleted = 0 AND i.companyGuid = ? ${whereExtra}`,
    countParams
  );
  const matchedSelect = search
    ? ", (SELECT GROUP_CONCAT(v.variantName ORDER BY v.variantName SEPARATOR '||') FROM inventoryitemvariant v WHERE v.itemId = i.itemId AND v.isDeleted = 0 AND v.variantName LIKE ?) AS matchedVariantNames"
    : "";
  const [rows] = await mysqlPool.query(`
    SELECT i.*, c.categoryName, b.brandName, u.unitName${matchedSelect}
    FROM inventoryitemmaster i
    LEFT JOIN inventorycategorymaster c ON i.categoryId = c.categoryId
    LEFT JOIN inventorybrandmaster b ON i.brandId = b.brandId
    LEFT JOIN inventoryunitmaster u ON i.unitId = u.unitId
    WHERE i.isDeleted = 0 AND i.companyGuid = ? ${whereExtra}
    ORDER BY c.categoryName ASC, i.itemName ASC
    LIMIT ? OFFSET ?
  `, [...(search ? [`%${search}%`] : []), ...countParams, limit, offset]);
  // matchedVariants: the variants whose name contains the search text (at most 5 are listed)
  for (const r of rows) {
    if (r.matchedVariantNames !== undefined) {
      r.matchedVariants = r.matchedVariantNames ? String(r.matchedVariantNames).split("||").slice(0, 5) : [];
      delete r.matchedVariantNames;
    }
  }
  return NextResponse.json({ data: rows, total: countRows[0].total, message: "Success" });
});
