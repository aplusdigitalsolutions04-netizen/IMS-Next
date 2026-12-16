import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireAuth, requireCompany, authorizeMasterRead } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";

export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  authorizeMasterRead(user, "stat_category");
  requireAuth(user);
  requireCompany(user);

  const { searchParams } = new URL(request.url);
  const page = parseInt(searchParams.get("page")) || 1;
  const limit = parseInt(searchParams.get("limit")) || 1000;
  const offset = (page - 1) * limit;

  // Optional name search from the Category Master box; % and _ are escaped so they match literally.
  const search = (searchParams.get("search") || "").trim().slice(0, 100);
  const where = search ? " AND categoryName LIKE ?" : "";
  const filterParams = search ? [user.companyId, `%${search.replace(/[\\%_]/g, "\\$&")}%`] : [user.companyId];

  const [countRows] = await mysqlPool.query(`SELECT COUNT(*) as total FROM inventorycategorymaster WHERE isDeleted = 0 AND companyGuid = ?${where}`, filterParams);
  const [rows] = await mysqlPool.query(`SELECT categoryId, categoryName, showMrp FROM inventorycategorymaster WHERE isDeleted = 0 AND companyGuid = ?${where} ORDER BY categoryName ASC LIMIT ? OFFSET ?`, [...filterParams, limit, offset]);

  return NextResponse.json({ message: "Success", data: rows, total: countRows[0].total });
});
