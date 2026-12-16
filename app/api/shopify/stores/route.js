import { NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireRoles, ApiError } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { ensureShopifyTables } from "@/lib/shopifyMigration";
import { newApiKey, cleanDomain } from "@/lib/shopify";

// Shopify Stores: which store sends orders to which IMS company. Admin only (the API key and secret are shown here).
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireRoles(user, ["Admin"], "Only an Admin can manage Shopify stores.");
  await ensureShopifyTables();
  const [rows] = await mysqlPool.query(
    `SELECT s.guid, s.shopDomain, s.storeName, s.companyGuid, c.name AS companyName, s.apiKey, (s.webhookSecret IS NOT NULL AND s.webhookSecret <> '') AS hasSecret, ((s.accessToken IS NOT NULL AND s.accessToken <> '') OR (s.clientSecret IS NOT NULL AND s.clientSecret <> '')) AS hasToken, (s.clientSecret IS NOT NULL AND s.clientSecret <> '') AS hasClient, s.clientId,
            s.isActive, s.lastOrderAt, s.lastSyncAt, s.lastPollAt, s.pollError, s.createdAt,
            (SELECT COUNT(*) FROM shopify_orders o WHERE o.storeGuid = s.guid) AS orderCount
     FROM shopify_stores s LEFT JOIN companies c ON c.guid = s.companyGuid ORDER BY s.createdAt DESC`
  );
  return NextResponse.json({ data: rows, message: "Success" });
});

export const POST = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireRoles(user, ["Admin"], "Only an Admin can manage Shopify stores.");
  await ensureShopifyTables();
  const body = await parseJsonBody(request);
  const shopDomain = cleanDomain(body.shopDomain);
  if (!/^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}$/.test(shopDomain)) throw new ApiError(400, "Enter the store domain, e.g. mystore.myshopify.com.");
  if (!body.companyGuid) throw new ApiError(400, "Choose the company these orders belong to.");
  const [[company]] = await mysqlPool.query("SELECT guid FROM companies WHERE guid = ?", [body.companyGuid]);
  if (!company) throw new ApiError(400, "That company was not found.");
  const [[dup]] = await mysqlPool.query("SELECT guid FROM shopify_stores WHERE shopDomain = ?", [shopDomain]);
  if (dup) throw new ApiError(400, `${shopDomain} is already added.`);

  const guid = randomUUID();
  await mysqlPool.query(
    "INSERT INTO shopify_stores (guid, shopDomain, storeName, companyGuid, apiKey, webhookSecret, createdBy) VALUES (?,?,?,?,?,?,?)",
    [guid, shopDomain, String(body.storeName || "").trim().slice(0, 150) || null, body.companyGuid, newApiKey(), String(body.webhookSecret || "").trim() || null, user.username || user.fullName || null]
  );
  return NextResponse.json({ message: "Store added", guid }, { status: 201 });
});
