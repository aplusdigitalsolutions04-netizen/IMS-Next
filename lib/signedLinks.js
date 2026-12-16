import crypto from "node:crypto";

// Signed, expiring file links for files shared outside the app (the Order Processing Excel export).
//
// A link looks like  /uploads/<file>?exp=<unix seconds>&sig=<signature>.  The signature covers the file name and the
// expiry, so the expiry cannot be edited by hand. exp=0 means "never expires". How many days a link stays valid is
// chosen by an Admin on the Data Retention settings page ("Shared file links").
//
// NOTE: plain /uploads/<file> links (no signature) still open, because the app itself links to files that way in many
// screens. A signed link therefore proves the link is genuine and enforces its expiry, but it does not by itself make
// the file private.

function key() {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error("JWT_SECRET is not set - cannot sign file links.");
  return crypto.createHmac("sha256", secret).update("file-link-v1").digest();
}

const mac = (filename, exp) => crypto.createHmac("sha256", key()).update(`${filename}|${exp}`).digest("base64url");

/** days <= 0 means the link never expires. */
export function signedUploadUrl(baseUrl, filename, days) {
  const n = Number(days);
  const exp = Number.isFinite(n) && n > 0 ? Math.floor(Date.now() / 1000) + Math.round(n * 86400) : 0;
  return `${baseUrl}/uploads/${encodeURIComponent(filename)}?exp=${exp}&sig=${mac(filename, exp)}`;
}

/** "none" (no signature on the link), "ok", "expired" or "bad" (signature does not match). */
export function checkSignedLink(filename, searchParams) {
  const sig = searchParams.get("sig");
  const expRaw = searchParams.get("exp");
  if (sig === null && expRaw === null) return "none";
  if (!sig || expRaw === null || !/^\d{1,12}$/.test(expRaw)) return "bad";
  const exp = Number(expRaw);
  const expected = mac(filename, exp);
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return "bad";
  if (exp !== 0 && exp < Math.floor(Date.now() / 1000)) return "expired";
  return "ok";
}
