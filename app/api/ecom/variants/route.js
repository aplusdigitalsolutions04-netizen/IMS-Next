import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireCompany } from "@/lib/auth";
import { requireAnyPermission } from "@/lib/ecomHelpers";
import { withErrorHandling } from "@/lib/apiResponse";
import { availability } from "@/lib/ecom/views";

// Item Master variant search for the SKU Master's "link to item" picker and the Stock Out "product sent"
// picker. Gated by the e-commerce permissions so these users do not also need Item Master access.
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requireAnyPermission(user, ["ecomSkuMaster", "ecomStockOut", "ecomReturns"], "You do not have permission to search items.");

  const q = (new URL(request.url).searchParams.get("q") || "").trim();
  if (q.length < 2) return NextResponse.json({ data: [], message: "Success" });

  const like = `%${q}%`;
  const [rows] = await mysqlPool.query(
    `SELECT v.itemVariantId, v.variantName, i.itemName, i.isTrackable AS isSerialized, IFNULL(st.availablePCS, 0) AS availablePCS
     FROM inventoryitemvariant v
     JOIN inventoryitemmaster i ON v.itemId = i.itemId AND i.companyGuid = v.companyGuid
     LEFT JOIN inventoryvariantstock st ON st.itemVariantId = v.itemVariantId
     WHERE v.isDeleted = 0 AND i.isDeleted = 0 AND v.companyGuid = ?
       AND (i.itemName LIKE ? OR v.variantName LIKE ?)
     ORDER BY i.itemName ASC, v.variantName ASC
     LIMIT 20`,
    [user.companyId, like, like]
  );
  // A combo has no stock of its own (its Stock Out takes its parts), so show how many can be made from the parts.
  const stock = await availability(rows.map((r) => r.itemVariantId));
  for (const r of rows) if (stock.has(r.itemVariantId)) r.availablePCS = stock.get(r.itemVariantId);
  return NextResponse.json({ data: rows, message: "Success" });
});
