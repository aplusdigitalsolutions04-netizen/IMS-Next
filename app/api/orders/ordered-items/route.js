import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireCompany, requireAuth } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";

// GET ?orderid=GEMC-... (&bid=...) -> what the buyer ordered, as written in the GeM contract the order came from:
// { found, contractNumber, products: [{ productName, brand, model, quantity, unitPrice, totalValue, itemVariantId }] }.
// Orders that did not come from a contract (Amazon, Flipkart, manual) have none: found is false.
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireAuth(user);
  requireCompany(user);
  const params = new URL(request.url).searchParams;
  const orderid = String(params.get("orderid") || "").trim();
  const bid = String(params.get("bid") || "").trim();
  if (!orderid && !bid) return NextResponse.json({ found: false, products: [] });

  let row = null;
  if (orderid) {
    const [r] = await mysqlPool.query("SELECT contractNumber, products FROM contracts WHERE contractNumber = ? AND companyGuid = ? AND COALESCE(isDeleted, 0) = 0 ORDER BY createdAt DESC LIMIT 1", [orderid, user.companyId]);
    row = r[0] || null;
  }
  if (!row && bid) {
    const [r] = await mysqlPool.query("SELECT contractNumber, products FROM contracts WHERE bidNumber = ? AND companyGuid = ? AND COALESCE(isDeleted, 0) = 0 ORDER BY createdAt DESC LIMIT 1", [bid, user.companyId]);
    row = r[0] || null;
  }
  if (!row) return NextResponse.json({ found: false, products: [] });

  let list = [];
  try { list = typeof row.products === "string" ? JSON.parse(row.products) : row.products; } catch { list = []; }
  const products = (Array.isArray(list) ? list : []).map((p) => ({
    productName: p.productName || "",
    brand: p.brand || "",
    model: p.model || "",
    quantity: Number(p.quantity) || 0,
    unitPrice: Number(p.unitPrice) || 0,
    totalValue: Number(p.totalValue) || (Number(p.quantity) || 0) * (Number(p.unitPrice) || 0),
    itemVariantId: p.itemVariantId || null,
  }));
  return NextResponse.json({ found: products.length > 0, contractNumber: row.contractNumber, products });
});
