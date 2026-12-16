import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requirePermission } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { loadLedger, ledgerOptions } from "@/lib/vendorLedger";

// Vendor Ledger: ?vendorId &from &to (invoice date, YYYY-MM-DD) &q &repurchase=1 &page &pageSize
// -> { summary (per vendor), lines (this page), total (lines), totals, vendors (for the filter) }
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requirePermission(user, "vendorLedger", "You do not have permission to view the vendor ledger.");
  const opts = ledgerOptions(user, request);
  const sp = new URL(request.url).searchParams;
  const page = Math.max(1, Number(sp.get("page")) || 1);
  const pageSize = Math.min(500, Math.max(5, Number(sp.get("pageSize")) || 25));

  const { lines, summary, totals } = await loadLedger(opts);
  const [vendors] = await mysqlPool.query(
    `SELECT vendorId, vendorFirmName FROM inventoryvendor WHERE isDeleted = 0${opts.companyGuid ? " AND companyGuid = ?" : ""} ORDER BY vendorFirmName`,
    opts.companyGuid ? [opts.companyGuid] : []
  );
  return NextResponse.json({
    summary, totals, total: lines.length, page, pageSize,
    lines: lines.slice((page - 1) * pageSize, page * pageSize),
    vendors: vendors.map((v) => ({ id: v.vendorId, name: v.vendorFirmName })),
  });
});
