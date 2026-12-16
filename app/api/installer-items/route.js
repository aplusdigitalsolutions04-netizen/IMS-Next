import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireCompany, requirePermission } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";

// Item search for Installer Master (serialized and non-serialized items). Same permission as Installer Master ("clientMaster"),
// so a person who can edit installers does not also need "Item Master" access just to pick an item.
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requirePermission(user, "clientMaster", "You do not have permission to view Installer Master.");
  const q = String(new URL(request.url).searchParams.get("search") || "").trim().slice(0, 80);
  const params = [user.companyId];
  let where = "i.isDeleted = 0 AND i.companyGuid = ?";
  if (q) {
    where += " AND (i.itemName LIKE ? OR i.itemCode LIKE ? OR b.brandName LIKE ? OR c.categoryName LIKE ?)";
    params.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`);
  }
  const [rows] = await mysqlPool.query(
    `SELECT i.itemId, i.itemName, i.isTrackable, b.brandName, c.categoryName
     FROM inventoryitemmaster i
     LEFT JOIN inventorybrandmaster b ON i.brandId = b.brandId
     LEFT JOIN inventorycategorymaster c ON i.categoryId = c.categoryId
     WHERE ${where} ORDER BY i.itemName ASC LIMIT 40`,
    params
  );
  return NextResponse.json({ data: rows.map((r) => ({ itemId: r.itemId, itemName: r.itemName, serialized: !!r.isTrackable, brandName: r.brandName || "", categoryName: r.categoryName || "" })) });
});
