import crypto from "crypto";
import jwt from "jsonwebtoken";
import { mysqlPool } from "./db";
import { ApiError } from "./auth";
import { encryptSecret, decryptSecret } from "./credentialsCrypto";
import { ensureShopifyTables } from "./shopifyMigration";

// "Connect with Shopify": the OAuth install flow of an app made in the Shopify Dev Dashboard. For a store where the Client ID + secret
// token request is refused ("Client credentials cannot be performed on this shop"), this gives IMS a token after the store's owner
// presses Allow once on Shopify's own page.
//   1. startShopifyOAuth: keeps the app's Client ID + secret (encrypted) and returns the Shopify page to open.
//   2. Shopify sends the browser back to /api/shopify/oauth/callback with a code: finishShopifyOAuth swaps it for the token and saves it.
// The token is a normal offline Admin API token (it does not expire). The app's "Admin API token expiry" must be OFF for such a token to work.
export const OAUTH_SCOPES = "read_orders,write_orders,write_fulfillments";
const secret = () => { const s = process.env.JWT_SECRET; if (!s) throw new ApiError(500, "JWT_SECRET is not set on the server."); return s; };
const cleanOrigin = (o) => { const v = String(o || "").trim().replace(/\/+$/, ""); if (!/^https?:\/\/[^/\s]+$/i.test(v)) throw new ApiError(400, "Could not tell the address of this IMS."); return v; };
export const redirectUriFor = (origin) => `${cleanOrigin(origin)}/api/shopify/oauth/callback`;

export async function startShopifyOAuth(storeGuid, { clientId, clientSecret, origin }) {
  await ensureShopifyTables();
  const id = String(clientId || "").trim(); const sec = String(clientSecret || "").trim();
  if (!id || !sec) throw new ApiError(400, "Enter both the Client ID and the Client secret.");
  const [[store]] = await mysqlPool.query("SELECT guid, shopDomain FROM shopify_stores WHERE guid = ?", [storeGuid]);
  if (!store) throw new ApiError(404, "Store not found.");
  const o = cleanOrigin(origin);
  await mysqlPool.query("UPDATE shopify_stores SET oauthClientId = ?, oauthClientSecret = ? WHERE guid = ?", [id, encryptSecret(sec), storeGuid]);
  const state = jwt.sign({ p: "shopify-oauth", sg: storeGuid, o }, secret(), { expiresIn: "20m" });
  const url = `https://${store.shopDomain}/admin/oauth/authorize?${new URLSearchParams({ client_id: id, scope: OAUTH_SCOPES, redirect_uri: redirectUriFor(o), state }).toString()}`;
  return { url, redirectUri: redirectUriFor(o) };
}

// query: the callback's query parameters (code, hmac, shop, state, timestamp ...). Returns { origin, ok, message }.
export async function finishShopifyOAuth(query) {
  let origin = "";
  try {
    const state = jwt.verify(String(query.state || ""), secret());
    if (state.p !== "shopify-oauth") throw new Error("bad state");
    origin = state.o;
    await ensureShopifyTables();
    const [[store]] = await mysqlPool.query("SELECT guid, shopDomain, oauthClientId, oauthClientSecret FROM shopify_stores WHERE guid = ?", [state.sg]);
    if (!store || !store.oauthClientId || !store.oauthClientSecret) throw new Error("This connection was not started from IMS (or was already finished). Start it again from the Shopify Stores page.");
    const clientSecret = decryptSecret(store.oauthClientSecret);

    // Shopify signs the callback: check it, and that it is for this very store
    const { hmac, ...rest } = query;
    const msg = Object.keys(rest).sort().map((k) => `${k}=${rest[k]}`).join("&");
    const digest = crypto.createHmac("sha256", clientSecret).update(msg).digest("hex");
    const a = Buffer.from(digest); const b = Buffer.from(String(hmac || ""));
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) throw new Error("Shopify's signature on the reply is not valid. Check the Client secret and try again.");
    if (String(query.shop || "").toLowerCase() !== store.shopDomain.toLowerCase()) throw new Error(`The reply is for ${query.shop}, not for ${store.shopDomain}.`);
    if (!query.code) throw new Error("Shopify did not send a code.");

    const base = process.env.SHOPIFY_API_BASE_OVERRIDE; // tests only
    const res = await fetch(base ? `${base}/admin/oauth/access_token` : `https://${store.shopDomain}/admin/oauth/access_token`, {
      method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ client_id: store.oauthClientId, client_secret: clientSecret, code: String(query.code) }),
      signal: AbortSignal.timeout(20000),
    });
    const text = await res.text();
    let json = null; try { json = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
    if (!res.ok || !json?.access_token) throw new Error(`Shopify did not give a token (${res.status}): ${json?.error_description || json?.error || text.slice(0, 160)}`);

    // a fixed token replaces any Client ID + secret token; the app's credentials kept for the flow are forgotten
    await mysqlPool.query(
      "UPDATE shopify_stores SET accessToken = ?, clientId = NULL, clientSecret = NULL, tokenExpiresAt = NULL, oauthClientId = NULL, oauthClientSecret = NULL WHERE guid = ?",
      [encryptSecret(json.access_token), store.guid]
    );
    const got = String(json.scope || "").split(",").map((s) => s.trim());
    const missing = OAUTH_SCOPES.split(",").filter((s) => !got.includes(s) && !(s.startsWith("read_") && got.includes(`write_${s.slice(5)}`)));
    return { ok: true, origin, message: missing.length ? `Connected, but the app is missing the scope(s): ${missing.join(", ")}. Add them to the app, release it and connect again.` : "Connected to Shopify." };
  } catch (err) {
    return { ok: false, origin, message: String(err.message || err).slice(0, 300) };
  }
}
