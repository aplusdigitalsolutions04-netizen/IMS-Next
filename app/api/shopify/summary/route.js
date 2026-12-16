import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireCompany, requirePermission } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { ensureShopifyTables } from "@/lib/shopifyMigration";
import { getShopifyFirms, canSeeShopifyProfit } from "@/lib/shopifyFirms";

// The Shopify card of the Dashboard: orders by status, what needs attention, and this month's sales, freight and profit (money only for people who may see it).
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requirePermission(user, "shopifyOrders", "You do not have permission to view Shopify orders.");
  await ensureShopifyTables();
  const firms = await getShopifyFirms();
  if (!firms.some((f) => String(f.guid) === String(user.companyId))) return NextResponse.json({ enabled: false });

  const c = user.companyId;
  const [counts] = await mysqlPool.query("SELECT status, COUNT(*) AS n FROM shopify_orders WHERE companyGuid = ? GROUP BY status", [c]);
  const by = Object.fromEntries(counts.map((r) => [r.status, Number(r.n)]));
  const [[attn]] = await mysqlPool.query(
    `SELECT
       SUM(status = 'Accepted' AND stockOutId IS NULL AND imsOrderGuid IS NULL) AS toStockOut,
       SUM(status = 'Accepted' AND stockOutId IS NOT NULL AND (trackingId IS NULL OR trackingId = '') AND imsOrderGuid IS NULL) AS toShip,
       SUM(status IN ('New', 'Accepted', 'Dispatched') AND (pendingPush IS NOT NULL OR (fulfillError IS NOT NULL AND fulfilledTracking IS NULL))) AS notSent
     FROM shopify_orders WHERE companyGuid = ?`, [c]);
  const monthStart = new Date(); monthStart.setDate(1); monthStart.setHours(0, 0, 0, 0);
  const [[m]] = await mysqlPool.query(
    `SELECT COUNT(*) AS orders,
            COALESCE(SUM(CASE WHEN status IN ('Dispatched', 'Delivered') THEN totalPrice END), 0) AS sales,
            COALESCE(SUM(CASE WHEN status NOT IN ('Rejected', 'Cancelled') THEN freightCharges END), 0) AS freight,
            COALESCE(SUM(CASE WHEN status IN ('Dispatched', 'Delivered') AND costAmount IS NOT NULL THEN totalPrice - costAmount - COALESCE(freightCharges, 0) END), 0) AS profit
     FROM shopify_orders WHERE companyGuid = ? AND status NOT IN ('Rejected', 'Cancelled') AND COALESCE(shopifyCreatedAt, receivedAt) >= ?`, [c, monthStart]);
  const money = canSeeShopifyProfit(user);
  return NextResponse.json({
    enabled: true, byStatus: by,
    attention: { toStockOut: Number(attn?.toStockOut || 0), toShip: Number(attn?.toShip || 0), notSent: Number(attn?.notSent || 0) },
    month: { orders: Number(m.orders), freight: Number(m.freight), ...(money ? { sales: Number(m.sales), profit: Number(m.profit) } : {}) }, canSeeMoney: money,
  });
});
