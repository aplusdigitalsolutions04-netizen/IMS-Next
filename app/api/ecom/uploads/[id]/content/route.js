import fs from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireCompany, requirePermission, ApiError } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { ensureEcomOrderTables } from "@/lib/ecomMigration";
import { ecomUploadsDir } from "@/lib/ecom/service";

// Serves an uploaded label file while its 48-hour window is open. Viewing never moves expiresAt.
export const GET = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requirePermission(user, "ecomUploads", "You do not have permission to view uploads.");
  await ensureEcomOrderTables();
  const { id } = await params;

  const [[row]] = await mysqlPool.query(
    "SELECT storedName, originalName, mime, (fileStatus = 'active' AND NOW() < expiresAt) AS available FROM ecom_uploads WHERE guid = ? AND companyGuid = ?",
    [id, user.companyId]
  );
  if (!row) throw new ApiError(404, "File not found.");
  if (!row.available) throw new ApiError(410, "This file passed its 48-hour access period. Order data is unaffected.");
  const full = path.join(ecomUploadsDir(), row.storedName);
  if (!fs.existsSync(full)) throw new ApiError(410, "File is no longer on disk.");

  const download = new URL(request.url).searchParams.get("download") === "1";
  return new NextResponse(fs.readFileSync(full), {
    headers: {
      "Content-Type": row.mime,
      "Content-Disposition": `${download ? "attachment" : "inline"}; filename*=UTF-8''${encodeURIComponent(row.originalName)}`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
    },
  });
});
