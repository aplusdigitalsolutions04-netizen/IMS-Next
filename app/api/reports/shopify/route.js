import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireCompany } from "@/lib/auth";
import { authorizeReports } from "@/lib/reportsAuth";
import { withErrorHandling } from "@/lib/apiResponse";
import { ensureShopifyTables } from "@/lib/shopifyMigration";
import { getShopifyFirms } from "@/lib/shopifyFirms";

// Shopify report: order-wise details (items, courier, freight, cost, profit / loss) and totals for a date range (default: the last 30 days).
// Sales = orders that are Dispatched or Delivered (stock is out). profit = order total - cost of the goods (landing price) - freight.
// GET ?startDate=yyyy-mm-dd&endDate=yyyy-mm-dd&status=
const parse = (v) => { if (!v) return null; if (typeof v === "object") return v; try { return JSON.parse(v); } catch { return null; } };
const money = (n) => Math.round(Number(n || 0) * 100) / 100;

export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  authorizeReports(user, "GET");
  await ensureShopifyTables();

  const firms = await getShopifyFirms();
  const empty = { enabled: false, rows: [], summary: null, byCourier: [], byStatus: {} };
  if (!firms.some((f) => String(f.guid) === String(user.companyId))) return NextResponse.json(empty);

  const sp = new URL(request.url).searchParams;
  const day = (v) => (/^\d{4}-\d{2}-\d{2}/.test(String(v || "")) ? String(v).slice(0, 10) : null);
  const end = day(sp.get("endDate")) || new Date().toISOString().slice(0, 10);
  const start = day(sp.get("startDate")) || new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
  const status = String(sp.get("status") || "");

  const where = ["so.companyGuid = ?", "COALESCE(so.shopifyCreatedAt, so.receivedAt) >= ?", "COALESCE(so.shopifyCreatedAt, so.receivedAt) <= ?"];
  const args = [user.companyId, `${start} 00:00:00`, `${end} 23:59:59`];
  if (status) { where.push("so.status = ?"); args.push(status); }

  const [rows] = await mysqlPool.query(
    `SELECT so.guid, so.orderNumber, so.shopifyOrderId, so.customerName, so.customerPhone, so.status, so.paymentMethod, so.totalPrice, so.costAmount, so.freightCharges, so.freightSource,
            so.courierPartner, so.trackingId, so.shipmentStatus, so.remarks, so.shopifyCreatedAt, so.receivedAt, so.deliveredAt, so.stockedOutAt, so.items, so.imsLines, so.shippingAddress, so.rejectReason
     FROM shopify_orders so WHERE ${where.join(" AND ")} ORDER BY COALESCE(so.shopifyCreatedAt, so.receivedAt) DESC LIMIT 5000`, args);

  const out = rows.map((r) => {
    const lines = parse(r.imsLines);
    const raw = parse(r.items);
    const items = (Array.isArray(lines) && lines.length ? lines.map((l) => ({ name: [l.itemName, l.variantName].filter(Boolean).join(" - ") || l.title, qty: Number(l.quantity) || 1 }))
      : (Array.isArray(raw) ? raw : []).map((i) => ({ name: i.title || i.sku || "Item", qty: Number(i.quantity) || 1 })));
    const ship = parse(r.shippingAddress) || {};
    const hasCost = r.costAmount != null;
    const total = Number(r.totalPrice || 0);
    return {
      guid: r.guid, orderNumber: r.orderNumber || r.shopifyOrderId, manual: String(r.shopifyOrderId || "").startsWith("M-"), customer: r.customerName || "", status: r.status,
      date: r.shopifyCreatedAt || r.receivedAt, deliveredAt: r.deliveredAt, payment: r.paymentMethod || "", city: ship.city || "", state: ship.state || "", pincode: ship.pincode || "",
      items, itemsText: items.map((i) => `${i.name} x${i.qty}`).join("; "), courier: r.courierPartner || "", trackingId: r.trackingId || "", shipmentStatus: r.shipmentStatus || "",
      remarks: r.remarks || "", total: money(total), cost: hasCost ? money(r.costAmount) : null, freight: r.freightCharges != null ? money(r.freightCharges) : null, freightSource: r.freightSource || "",
      profit: hasCost ? money(total - Number(r.costAmount) - Number(r.freightCharges || 0)) : null,
    };
  });

  const byStatus = {};
  for (const r of out) byStatus[r.status] = (byStatus[r.status] || 0) + 1;
  const sales = out.filter((r) => ["Dispatched", "Delivered"].includes(r.status));
  const withCost = sales.filter((r) => r.cost != null);
  const byCourierMap = new Map();
  for (const r of out.filter((x) => x.courier && x.freight != null)) {
    const e = byCourierMap.get(r.courier) || { courier: r.courier, orders: 0, freight: 0 };
    e.orders += 1; e.freight = money(e.freight + r.freight); byCourierMap.set(r.courier, e);
  }
  const summary = {
    orders: out.filter((r) => !["Rejected", "Cancelled"].includes(r.status)).length,
    sales: sales.length,
    revenue: money(sales.reduce((a, r) => a + r.total, 0)),
    cost: money(withCost.reduce((a, r) => a + r.cost, 0)),
    freight: money(out.filter((r) => !["Rejected", "Cancelled"].includes(r.status)).reduce((a, r) => a + (r.freight || 0), 0)),
    profit: money(withCost.reduce((a, r) => a + r.profit, 0)),
    profitOrders: withCost.filter((r) => r.profit >= 0).length,
    lossOrders: withCost.filter((r) => r.profit < 0).length,
    lossAmount: money(withCost.filter((r) => r.profit < 0).reduce((a, r) => a + r.profit, 0)),
    withoutCost: sales.length - withCost.length,
    withoutFreight: sales.filter((r) => r.freight == null).length,
  };
  return NextResponse.json({ enabled: true, start, end, rows: out, summary, byCourier: [...byCourierMap.values()].sort((a, b) => b.freight - a.freight), byStatus });
});
