import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireAuth, authorizeMasterRead } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";

export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  authorizeMasterRead(user, "stat_vendor");
  requireAuth(user);

  const { searchParams } = new URL(request.url);
  const page = parseInt(searchParams.get("page")) || 1;
  const limit = parseInt(searchParams.get("limit")) || 1000;
  const offset = (page - 1) * limit;

  // Optional search from the Vendor Master box (firm, contact person, phone, email, GST); % and _ are escaped so they match literally.
  const search = (searchParams.get("search") || "").trim().slice(0, 100);
  const like = search ? `%${search.replace(/[\\%_]/g, "\\$&")}%` : null;
  const cols = ["vendorFirmName", "vendorContactPerson", "vendorContactNo", "vendorEmail", "vendorGST"];
  const where = search ? ` AND (${cols.map((c) => `${c} LIKE ?`).join(" OR ")})` : "";
  const filterParams = search ? [user.companyId, ...cols.map(() => like)] : [user.companyId];

  const [countRows] = await mysqlPool.query(`SELECT COUNT(*) as total FROM inventoryvendor WHERE isDeleted = 0 AND companyGuid = ?${where}`, filterParams);
  const [rows] = await mysqlPool.query(`SELECT * FROM inventoryvendor WHERE isDeleted = 0 AND companyGuid = ?${where} LIMIT ? OFFSET ?`, [...filterParams, limit, offset]);
  return NextResponse.json({ data: rows, total: countRows[0].total, message: "Success" });
});
