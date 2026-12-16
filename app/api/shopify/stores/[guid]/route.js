import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireRoles, ApiError } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { ensureShopifyTables } from "@/lib/shopifyMigration";
import { newApiKey } from "@/lib/shopify";
import { encryptSecret } from "@/lib/credentialsCrypto";
import { requestClientCredentialsToken } from "@/lib/shopifyFulfil";

// Edit a store (name, company, on/off, webhook secret) or, with { regenerateKey: true }, issue a new API key.
export const PUT = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  requireRoles(user, ["Admin"], "Only an Admin can manage Shopify stores.");
  await ensureShopifyTables();
  const { guid } = await params;
  const body = await parseJsonBody(request);
  const [[store]] = await mysqlPool.query("SELECT guid, shopDomain FROM shopify_stores WHERE guid = ?", [guid]);
  if (!store) throw new ApiError(404, "Store not found.");

  const sets = []; const vals = [];
  if (body.storeName !== undefined) { sets.push("storeName = ?"); vals.push(String(body.storeName || "").trim().slice(0, 150) || null); }
  if (body.isActive !== undefined) { sets.push("isActive = ?"); vals.push(body.isActive ? 1 : 0); }
  if (body.webhookSecret !== undefined) { sets.push("webhookSecret = ?"); vals.push(String(body.webhookSecret || "").trim() || null); }
  if (body.accessToken !== undefined) {
    const t = String(body.accessToken || "").trim();
    try { sets.push("accessToken = ?"); vals.push(t ? encryptSecret(t) : null); }
    catch (err) { throw new ApiError(500, err.message); }
    sets.push("clientId = NULL", "clientSecret = NULL", "tokenExpiresAt = NULL"); // a fixed token replaces the Client ID + secret
  }
  // The app's Client ID + Client secret (Shopify Dev Dashboard): checked now by asking Shopify for a token; the token itself is renewed by itself later.
  if (body.clientId !== undefined || body.clientSecret !== undefined) {
    const id = String(body.clientId || "").trim(); const secret = String(body.clientSecret || "").trim();
    if (!id && !secret) { sets.push("clientId = NULL", "clientSecret = NULL", "tokenExpiresAt = NULL", "accessToken = NULL"); }
    else {
      if (!id || !secret) throw new ApiError(400, "Enter both the Client ID and the Client secret.");
      let t;
      try { t = await requestClientCredentialsToken(store.shopDomain, id, secret); }
      catch (err) { throw new ApiError(400, `Shopify did not accept these credentials, so nothing was saved: ${err.message}`); }
      try { sets.push("clientId = ?", "clientSecret = ?", "accessToken = ?", "tokenExpiresAt = ?"); vals.push(id, encryptSecret(secret), encryptSecret(t.token), t.expiresAt); }
      catch (err) { throw new ApiError(500, err.message); }
    }
  }
  if (body.companyGuid) {
    const [[company]] = await mysqlPool.query("SELECT guid FROM companies WHERE guid = ?", [body.companyGuid]);
    if (!company) throw new ApiError(400, "That company was not found.");
    sets.push("companyGuid = ?"); vals.push(body.companyGuid);
  }
  if (body.regenerateKey) { sets.push("apiKey = ?"); vals.push(newApiKey()); }
  if (!sets.length) throw new ApiError(400, "Nothing to change.");
  await mysqlPool.query(`UPDATE shopify_stores SET ${sets.join(", ")} WHERE guid = ?`, [...vals, guid]);
  return NextResponse.json({ message: "Saved" });
});

// A store that already sent orders cannot be removed (its inbox rows point at it): switch it off instead.
export const DELETE = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  requireRoles(user, ["Admin"], "Only an Admin can manage Shopify stores.");
  await ensureShopifyTables();
  const { guid } = await params;
  const [[{ n }]] = await mysqlPool.query("SELECT COUNT(*) AS n FROM shopify_orders WHERE storeGuid = ?", [guid]);
  if (Number(n) > 0) throw new ApiError(400, "This store already has orders in the inbox, so it cannot be deleted. Switch it off instead.");
  await mysqlPool.query("DELETE FROM shopify_stores WHERE guid = ?", [guid]);
  return NextResponse.json({ message: "Store deleted" });
});
