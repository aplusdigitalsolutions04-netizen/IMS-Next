import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireCompany, requirePermission } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";

// Item Master search for linking a Shopify product to an item. Needs only the Shopify Orders permission.
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requirePermission(user, "shopifyOrders", "You do not have permission to search items.");
  const q = (new URL(request.url).searchParams.get("q") || "").trim();
  if (q.length < 2) return NextResponse.json({ data: [], message: "Success" });
  // every word typed must be in the item name or the variant name (any order), so "kangaro 23s24" finds "Kangaro Heavy Duty Stapler HD 23S24"
  const words = q.split(/\s+/).filter(Boolean).slice(0, 6);
  const wordSql = words.map(() => "CONCAT_WS(' ', i.itemName, v.variantName) LIKE ?").join(" AND ");
  const [rows] = await mysqlPool.query(
    `SELECT v.itemVariantId, v.variantName, i.itemName, i.isTrackable AS isSerialized, IFNULL(st.availablePCS, 0) AS availablePCS
     FROM inventoryitemvariant v
     JOIN inventoryitemmaster i ON v.itemId = i.itemId AND i.companyGuid = v.companyGuid
     LEFT JOIN inventoryvariantstock st ON st.itemVariantId = v.itemVariantId
     WHERE v.isDeleted = 0 AND i.isDeleted = 0 AND v.companyGuid = ? AND ${wordSql}
     ORDER BY i.itemName ASC, v.variantName ASC LIMIT 20`,
    [user.companyId, ...words.map((w) => `%${w}%`)]
  );
  return NextResponse.json({ data: rows, message: "Success" });
});
