import * as xlsx from "xlsx";
import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireAuth, requireCompany, ApiError } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { loadPage, accessOf, withData } from "@/lib/customPages";

// The page's records of the active company as an Excel file (anyone who may open the page may export it).
export const GET = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  requireAuth(user);
  requireCompany(user);
  const { id } = await params;
  const page = await loadPage(id);
  if (!accessOf(page, user).view) throw new ApiError(403, "You do not have permission to open this page.");
  const [rows] = await mysqlPool.query("SELECT guid, data, createdBy, createdAt FROM custom_page_records WHERE pageGuid = ? AND companyGuid = ? AND isDeleted = 0 ORDER BY createdAt DESC", [id, user.companyId]);
  const headers = [...page.fields.map((f) => f.label), "Added by", "Added on"];
  const lines = rows.map(withData).map((r) => {
    const line = {};
    for (const f of page.fields) { const v = r.data[f.id]; line[f.label] = f.type === "checkbox" ? (v ? "Yes" : "No") : v ?? ""; }
    line["Added by"] = r.createdBy || "";
    line["Added on"] = r.createdAt ? new Date(r.createdAt).toISOString().slice(0, 10) : "";
    return line;
  });
  const ws = xlsx.utils.json_to_sheet(lines.length ? lines : [Object.fromEntries(headers.map((h) => [h, ""]))], { header: headers });
  ws["!cols"] = headers.map((h) => ({ wch: Math.max(14, h.length + 2) }));
  const wb = xlsx.utils.book_new();
  xlsx.utils.book_append_sheet(wb, ws, page.name.replace(/[\\/?*[\]:]/g, " ").slice(0, 31) || "Sheet1");
  const buffer = xlsx.write(wb, { type: "buffer", bookType: "xlsx" });
  return new NextResponse(buffer, { headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": `attachment; filename="${page.slug}.xlsx"` } });
});
