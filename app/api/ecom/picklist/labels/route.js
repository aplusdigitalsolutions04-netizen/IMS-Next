import { NextResponse } from "next/server";
import { authenticateRequest, requireCompany, requirePermission, ApiError } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { pickList } from "@/lib/ecom/views";
import { buildLabelsPdf } from "@/lib/ecom/docs";

// The labels of the pick list's orders as one PDF, in pick-list order (SKU by SKU).
// scope: pending (default) | today | all. pages: label (default, first page of each order) | all (label + invoice).
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requirePermission(user, "ecomPickList", "You do not have permission to view the pick list.");

  const sp = new URL(request.url).searchParams;
  const scope = sp.get("scope") || "pending";
  if (!["pending", "today", "all"].includes(scope)) throw new ApiError(400, "Unknown scope.");

  const list = await pickList(user.companyId, scope, (sp.get("q") || "").trim().slice(0, 100));
  // An order with several SKUs is printed once, where it first appears.
  const seen = new Set();
  const orderGuids = [];
  for (const g of list.rows) for (const o of g.orders) if (!seen.has(o.orderGuid)) { seen.add(o.orderGuid); orderGuids.push(o.orderGuid); }
  if (!orderGuids.length) throw new ApiError(404, "There are no orders in this pick list.");

  const { buffer, count, missing } = await buildLabelsPdf(user.companyId, orderGuids, sp.get("pages") !== "all");
  if (!buffer) throw new ApiError(404, "None of these orders has a saved label PDF.");
  return new NextResponse(buffer, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="pick-list-labels.pdf"`,
      "X-Labels-Count": String(count),
      "X-Labels-Missing": String(missing.length),
      "Cache-Control": "no-store",
    },
  });
});
