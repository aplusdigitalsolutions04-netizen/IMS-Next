import { NextResponse } from "next/server";
import { finishShopifyOAuth } from "@/lib/shopifyOAuth";

// Shopify sends the browser here after the store's owner pressed Allow. It is checked by Shopify's signature and by the signed `state` made
// when "Connect with Shopify" was pressed, so it needs no login. The person lands back on the Shopify Stores page with the result.
export async function GET(request) {
  const query = Object.fromEntries(new URL(request.url).searchParams.entries());
  const r = await finishShopifyOAuth(query);
  if (!r.origin) return new NextResponse(`Shopify connection failed: ${r.message}`, { status: 400, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  const back = new URL("/shopifyStores", r.origin);
  back.searchParams.set("oauth", r.ok ? "ok" : "error");
  back.searchParams.set("msg", r.message);
  return NextResponse.redirect(back);
}
