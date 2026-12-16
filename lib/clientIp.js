// Real client address for rate limiting and session tracking.
//
// X-Forwarded-For is "client, proxy1, proxy2": every proxy APPENDS the address it saw. The left-most entry is
// whatever the client wrote itself (anyone can send `X-Forwarded-For: 1.2.3.4` and get a fresh rate-limit bucket
// per request), so it cannot be trusted. The entry added by OUR trusted proxy is counted from the right.
//
// TRUSTED_PROXY_HOPS = how many trusted proxies sit in front of this app (default 1: one reverse proxy such as
// nginx / LiteSpeed / the host's load balancer). Put 2 if there is a CDN (e.g. Cloudflare) in front of that proxy.
// If everybody suddenly shares one rate-limit bucket after a deploy, raise this number by one.
export function getClientIp(request) {
  const header = request.headers.get("x-forwarded-for");
  if (!header) return request.headers.get("x-real-ip")?.trim() || "unknown";
  const parts = header.split(",").map((p) => p.trim()).filter(Boolean);
  if (!parts.length) return "unknown";
  const hops = Math.max(1, Number.parseInt(process.env.TRUSTED_PROXY_HOPS || "1", 10) || 1);
  return parts[Math.max(0, parts.length - hops)];
}
