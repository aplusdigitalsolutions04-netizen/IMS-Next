// Private files: /uploads/<file> is only served to a logged-in user (or through a signed expiring link, lib/signedLinks.js).
//
// The app opens files with plain <a href> / <img src> links, which cannot carry the Authorization header (the login
// token lives in sessionStorage). So the login also puts the same session token in a small HttpOnly cookie that the
// browser sends only to /uploads. The cookie is set at login and refreshed by /api/auth/me (which the app polls), so
// sessions that were already open before this change get it within seconds.

export const FILE_COOKIE = "ims_files";

const isHttps = (request) => (request.headers.get("x-forwarded-proto") || new URL(request.url).protocol.replace(":", "")) === "https";

export function setFileCookie(response, request, token) {
  const hours = Number(process.env.SESSION_HOURS || 8);
  response.cookies.set(FILE_COOKIE, token, { httpOnly: true, sameSite: "lax", secure: isHttps(request), path: "/uploads", maxAge: Math.round(hours * 3600) });
  return response;
}

export function clearFileCookie(response, request) {
  response.cookies.set(FILE_COOKIE, "", { httpOnly: true, sameSite: "lax", secure: isHttps(request), path: "/uploads", maxAge: 0 });
  return response;
}

export const bearerOf = (request) => {
  const h = request.headers.get("authorization") || "";
  return h.startsWith("Bearer ") ? h.slice(7).trim() || null : null;
};
