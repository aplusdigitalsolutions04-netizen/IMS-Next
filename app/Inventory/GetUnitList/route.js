import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireAuth, requireCompany, authorizeMasterRead } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";

export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  authorizeMasterRead(user, "stat_unit");
  requireAuth(user);
  requireCompany(user);

  const { searchParams } = new URL(request.url);
  const page = parseInt(searchParams.get("page")) || 1;
  const limit = parseInt(searchParams.get("limit")) || 1000;
  const offset = (page - 1) * limit;

  // Optional search from the Unit Master box (unit name or description); % and _ are escaped so they match literally.
  const search = (searchParams.get("search") || "").trim().slice(0, 100);
  const like = search ? `%${search.replace(/[\\%_]/g, "\\$&")}%` : null;
  const where = search ? " AND (unitName LIKE ? OR unitDesc LIKE ?)" : "";
  const filterParams = search ? [user.companyId, like, like] : [user.companyId];

  const [countRows] = await mysqlPool.query(`SELECT COUNT(*) as total FROM inventoryunitmaster WHERE isDeleted = 0 AND companyGuid = ?${where}`, filterParams);
  const [rows] = await mysqlPool.query(`SELECT unitId, unitName, unitDesc as unitDescription, baseUnitQty FROM inventoryunitmaster WHERE isDeleted = 0 AND companyGuid = ?${where} LIMIT ? OFFSET ?`, [...filterParams, limit, offset]);
  return NextResponse.json({ data: rows, total: countRows[0].total, message: "Success" });
});
