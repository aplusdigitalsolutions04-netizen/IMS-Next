import { NextResponse } from "next/server";
import { withErrorHandling } from "@/lib/apiResponse";
import { ApiError } from "@/lib/auth";
import { authenticateStore, ingestOrder, normalizeOrder } from "@/lib/shopify";

// Receives orders from a Shopify store. Called by the store's app (our JSON format) or by a Shopify webhook (raw format).
// Auth: `x-api-key` of the store (Shopify Stores page), or Shopify's X-Shopify-Hmac-Sha256 signature with the store's webhook secret.
// Not a logged-in user, so there is no session; the store row decides the company the order belongs to.
export const POST = withErrorHandling(async (request) => {
  const rawBody = await request.text();
  let body;
  try { body = JSON.parse(rawBody || "{}"); } catch { throw new ApiError(400, "Body must be valid JSON."); }
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new ApiError(400, "Body must be a JSON object.");

  const h = (n) => request.headers.get(n);
  const order = normalizeOrder(body, { topic: h("x-shopify-topic"), shopDomain: h("x-shopify-shop-domain") });
  const store = await authenticateStore({ shopDomain: order.shopDomain, apiKey: h("x-api-key"), hmac: h("x-shopify-hmac-sha256"), rawBody });
  const out = await ingestOrder(store, order);
  return NextResponse.json({ success: true, data: out }, { status: out.result === "created" ? 201 : 200 });
});
