import { NextResponse } from "next/server";
import * as xlsx from "xlsx";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, authorizeReadWrite, requireCompany, requirePermission, resolveScopedCompanyGuid } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";

const authorize = (user, method) =>
  authorizeReadWrite(user, method, {
    permission: "contracts",
    adminOnlyDelete: true,
    deleteFlag: "allow_delete_contracts",
    denyMessage: "You do not have permission to manage contracts.",
  });

const parseProducts = (val) => {
  if (!val) return [];
  if (Array.isArray(val)) return val;
  try {
    const parsed = JSON.parse(val);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

// One row per product, contract-level fields repeated on every row — the
// exact shape app/api/contracts/import/route.js expects back, so this pair
// round-trips: export, edit in Excel, re-import. `yyyy-MM-dd` (not a locale
// display format) for every date column so re-parsing on import is
// unambiguous. Column order/labels here must stay in sync with IMPORT_COLUMNS
// in the import route — labels are the join between the two.
// mysql2 hands DATE/DATETIME columns back as JS Date objects representing
// local midnight for that calendar date, not a true UTC instant — String(date)
// gives a locale-ish "Wed Apr 29 2026 ..." form, and toISOString() shifts the
// date back a day for any positive UTC offset (e.g. IST). Building the string
// from the Date's own local year/month/day fields avoids both.
const toDateCell = (val) => {
  if (!val) return "";
  const d = val instanceof Date ? val : new Date(val);
  if (Number.isNaN(d.getTime())) return "";
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
};

// GET = every contract of the company; POST { guids } = only those contracts (the ones the list on screen is showing, after its
// filters and tab), so the file matches what the person sees.
export const GET = withErrorHandling(async (request) => buildExport(request, null));
export const POST = withErrorHandling(async (request) => {
  let body = {};
  try { body = await request.json(); } catch { body = {}; }
  const guids = Array.isArray(body.guids) ? body.guids.map(String).filter(Boolean) : null;
  return buildExport(request, guids);
});

async function buildExport(request, onlyGuids) {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requirePermission(user, "contracts", "You do not have permission to access contracts.");
  authorize(user, "GET");

  const companyGuid = resolveScopedCompanyGuid(user, request);
  const clause = companyGuid ? "AND companyGuid = ?" : "";
  const params = companyGuid ? [companyGuid] : [];
  const only = onlyGuids ? "AND guid IN (?)" : "";
  if (onlyGuids) params.push(onlyGuids.length ? onlyGuids : ["-"]);

  const [contracts] = await mysqlPool.query(
    `SELECT * FROM contracts WHERE isDeleted = 0 ${clause} ${only} ORDER BY createdAt DESC`,
    params
  );

  const rows = [];
  contracts.forEach((c) => {
    const contractCells = {
      "Contract Number": c.contractNumber || "",
      "Bid Number": c.bidNumber || "",
      "Generated Date": toDateCell(c.generatedDate),
      "Buyer Contact": c.buyerContact || "",
      "Buyer Email": c.buyerEmail || "",
      "Buyer GSTIN": c.buyerGstin || "",
      "Buyer Address": c.buyerAddress || "",
      "Ministry": c.ministry || "",
      "Department": c.department || "",
      "Organisation": c.organisation || "",
      "Office Zone": c.officeZone || "",
      "Seller Company": c.sellerCompany || "",
      "Seller Contact": c.sellerContact || "",
      "Seller GSTIN": c.sellerGstin || "",
      "Consignee Designation": c.consigneeDesignation || "",
      "Consignee Email": c.consigneeEmail || "",
      "Consignee Contact": c.consigneeContact || "",
      "Consignee Address": c.consigneeAddress || "",
      "Delivery Start After": toDateCell(c.deliveryStartAfter),
      "Delivery Completed By": toDateCell(c.deliveryCompletedBy),
      "Delivery Instructions": c.deliveryInstructions || "",
    };
    const products = parseProducts(c.products);
    // A contract with zero products still needs one row (blank product
    // fields), otherwise it'd vanish from the export entirely.
    if (products.length === 0) {
      rows.push({ ...contractCells, "Product Name": "", "Brand": "", "Model": "", "Category & Quadrant": "", "HSN Code": "", "Quantity": "", "Unit Price": "", "Total Value": "" });
    } else {
      products.forEach((p) => {
        rows.push({
          ...contractCells,
          "Product Name": p.productName || "",
          "Brand": p.brand || "",
          "Model": p.model || "",
          "Category & Quadrant": p.categoryQuadrant || "",
          "HSN Code": p.hsnCode || "",
          "Quantity": p.quantity ?? "",
          "Unit Price": p.unitPrice ?? "",
          "Total Value": p.totalValue ?? "",
        });
      });
    }
  });

  const worksheet = xlsx.utils.json_to_sheet(rows.length ? rows : [{ "Contract Number": "" }]);
  worksheet["!cols"] = Object.keys(rows[0] || { "Contract Number": "" }).map(() => ({ wch: 20 }));

  const workbook = xlsx.utils.book_new();
  // Sheet 1 stays exactly as the import expects it (one row per product). Sheet 2 is the plain list: ONE ROW PER CONTRACT, so the
  // number of contracts can be counted at a glance (the first sheet has more rows than contracts when a contract has several products).
  xlsx.utils.book_append_sheet(workbook, worksheet, "Contracts");
  const listRows = contracts.map((c, i) => {
    const prods = parseProducts(c.products);
    return {
      "#": i + 1,
      "Contract Number": c.contractNumber || "",
      "Generated Date": toDateCell(c.generatedDate),
      "Organisation": c.organisation || "",
      "Status": c.status === "Cancelled" ? "Cancelled" : "Active",
      "Products": prods.length,
      "Total Quantity": prods.reduce((n, p) => n + (Number(p.quantity) || 0), 0),
      "Total Value": Math.round(prods.reduce((n, p) => n + (Number(p.totalValue) || 0), 0) * 100) / 100,
    };
  });
  const listSheet = xlsx.utils.json_to_sheet(listRows.length ? listRows : [{ "#": "", "Contract Number": "" }]);
  listSheet["!cols"] = [6, 26, 14, 40, 12, 10, 14, 16].map((wch) => ({ wch }));
  xlsx.utils.book_append_sheet(workbook, listSheet, "Contract list");

  const buffer = xlsx.write(workbook, { type: "buffer", bookType: "xlsx" });
  return new NextResponse(buffer, {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename=contracts_export_${Date.now()}.xlsx`,
      "X-Contract-Count": String(contracts.length),
      "X-Row-Count": String(rows.length),
      "Access-Control-Expose-Headers": "X-Contract-Count, X-Row-Count",
    },
  });
}
