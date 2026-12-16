import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireAuth, requireCompany, authorizeMasterRead } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";

export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  authorizeMasterRead(user, "stat_brand");
  requireAuth(user);
  requireCompany(user);

  const { searchParams } = new URL(request.url);
  const page = parseInt(searchParams.get("page")) || 1;
  const limit = parseInt(searchParams.get("limit")) || 1000;
  const offset = (page - 1) * limit;

  // Optional name search from the Brand Master box; % and _ are escaped so they match literally.
  const search = (searchParams.get("search") || "").trim().slice(0, 100);
  const where = search ? " AND brandName LIKE ?" : "";
  const filterParams = search ? [user.companyId, `%${search.replace(/[\\%_]/g, "\\$&")}%`] : [user.companyId];

  const [countRows] = await mysqlPool.query(`SELECT COUNT(*) as total FROM inventorybrandmaster WHERE isDeleted = 0 AND companyGuid = ?${where}`, filterParams);
  const [rows] = await mysqlPool.query(`SELECT brandId, brandName, showInModels FROM inventorybrandmaster WHERE isDeleted = 0 AND companyGuid = ?${where} ORDER BY brandName ASC LIMIT ? OFFSET ?`, [...filterParams, limit, offset]);

  return NextResponse.json({ data: rows, total: countRows[0].total, message: "Success" });
});
