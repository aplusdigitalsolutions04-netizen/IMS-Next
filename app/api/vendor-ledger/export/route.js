import { NextResponse } from "next/server";
import * as xlsx from "xlsx";
import { authenticateRequest, requirePermission } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { loadLedger, ledgerOptions } from "@/lib/vendorLedger";

// Excel download of the same filtered ledger: sheet 1 = vendor totals, sheet 2 = every purchase line.
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requirePermission(user, "vendorLedger", "You do not have permission to view the vendor ledger.");
  const { lines, summary } = await loadLedger(ledgerOptions(user, request));
  const fmt = (d) => d || ""; // already a YYYY-MM-DD text
  const wb = xlsx.utils.book_new();
  xlsx.utils.book_append_sheet(wb, xlsx.utils.json_to_sheet(summary.map((s) => ({
    Vendor: s.vendor, Bills: s.bills, "Due bills": s.dueBills, Lines: s.lines, Quantity: s.qty, Amount: s.amount, "Re-purchased serials": s.repurchaseQty, "Last invoice date": fmt(s.lastInvoiceDate),
  }))), "Vendor totals");
  xlsx.utils.book_append_sheet(wb, xlsx.utils.json_to_sheet(lines.map((l) => ({
    "Invoice date": fmt(l.invoiceDate), Vendor: l.vendor, "Invoice no": l.invoiceNo, Item: l.item, Quantity: l.qty, Rate: l.rate, Amount: l.amount,
    Serials: l.serialCount || "", "Re-purchase serials": l.repurchaseCount || "", "Due bill": l.isDue ? "Yes" : "",
  }))), "Purchases");
  const buffer = xlsx.write(wb, { type: "buffer", bookType: "xlsx" });
  return new NextResponse(buffer, { headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": `attachment; filename=vendor_ledger_${Date.now()}.xlsx` } });
});
