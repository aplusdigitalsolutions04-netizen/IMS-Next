import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireCompany, requirePermission } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { createManualOrder } from "@/lib/shopifyManual";
import { ensureShopifyTables } from "@/lib/shopifyMigration";
import { requireShopifyFirm, canSeeShopifyProfit } from "@/lib/shopifyFirms";

// The Shopify inbox of the active company.
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requirePermission(user, "shopifyOrders", "You do not have permission to view Shopify orders.");
  await requireShopifyFirm(user);
  await ensureShopifyTables();

  const sp = new URL(request.url).searchParams;
  const status = sp.get("status") || "";
  const q = (sp.get("q") || "").trim();
  const page = Math.max(1, Number(sp.get("page")) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(sp.get("pageSize")) || 20));

  const where = ["o.companyGuid = ?"]; const args = [user.companyId];
  if (status) { where.push("o.status = ?"); args.push(status); }
  if (q) {
    where.push("(o.orderNumber LIKE ? OR o.shopifyOrderId LIKE ? OR o.customerName LIKE ? OR o.customerPhone LIKE ? OR o.trackingId LIKE ? OR o.shopifyTracking LIKE ?)");
    const like = `%${q}%`; args.push(like, like, like, like, like, like);
  }
  const [rows] = await mysqlPool.query(
    `SELECT o.*, s.shopDomain, s.storeName FROM shopify_orders o LEFT JOIN shopify_stores s ON s.guid = o.storeGuid
     WHERE ${where.join(" AND ")} ORDER BY COALESCE(o.shopifyCreatedAt, o.receivedAt) DESC, LENGTH(o.orderNumber) DESC, o.orderNumber DESC, o.receivedAt DESC LIMIT ? OFFSET ?`,
    [...args, pageSize, (page - 1) * pageSize]
  );
  const [[{ total }]] = await mysqlPool.query(`SELECT COUNT(*) AS total FROM shopify_orders o WHERE ${where.join(" AND ")}`, args);
  const [counts] = await mysqlPool.query("SELECT status, COUNT(*) AS n FROM shopify_orders WHERE companyGuid = ? GROUP BY status", [user.companyId]);
  const money = canSeeShopifyProfit(user);
  const [syncRows] = await mysqlPool.query("SELECT COALESCE(storeName, shopDomain) AS store, lastSyncAt, lastPollAt, pollError, (accessToken IS NOT NULL OR clientSecret IS NOT NULL) AS hasAccess FROM shopify_stores WHERE companyGuid = ? AND isActive = 1", [user.companyId]);
  return NextResponse.json({ autoFetch: syncRows.map((r) => ({ store: r.store, lastSyncAt: r.lastSyncAt, lastPollAt: r.lastPollAt, error: r.pollError || null, hasAccess: !!r.hasAccess })), data: money ? rows : rows.map((r) => ({ ...r, costAmount: null })), canSeeProfit: money, total: Number(total), counts: Object.fromEntries(counts.map((c) => [c.status, Number(c.n)])), message: "Success" });
});

// An order typed in by hand (phone / WhatsApp / walk-in): body { customerName, phone, paymentMethod, shipping, items: [...], acceptNow? }
export const POST = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requirePermission(user, "shopifyCreateOrder", "You do not have permission to create Shopify orders by hand. An Admin can give it in Manage Roles.");
  await requireShopifyFirm(user);
  const body = await parseJsonBody(request);
  const r = await createManualOrder(user, body);
  return NextResponse.json({ message: "Order created", ...r }, { status: 201 });
});
