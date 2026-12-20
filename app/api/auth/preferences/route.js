import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireAuth, ApiError } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";

// A person's own preferences (My Preferences page), kept per user so they follow the person to any browser.
// Only the keys below are accepted; anything else is ignored.
const PAGE_SIZES = [10, 25, 50, 100];
const RULES = {
  landingPage: (v) => (typeof v === "string" && /^\/[A-Za-z0-9/_-]{0,80}$/.test(v) ? v : undefined), // the page opened right after login
  rowsPerPage: (v) => (PAGE_SIZES.includes(Number(v)) ? Number(v) : undefined),
  sidebarPinned: (v) => (typeof v === "boolean" ? v : undefined),
  dayFilter: (v) => (typeof v === "string" && /^[A-Za-z0-9_-]{1,40}$/.test(v) && v !== "custom" ? v : undefined), // default time filter
  density: (v) => (["comfortable", "compact"].includes(v) ? v : undefined), // table row spacing
  textSize: (v) => (["small", "normal", "large"].includes(v) ? v : undefined),
  reduceMotion: (v) => (typeof v === "boolean" ? v : undefined),
  showClock: (v) => (typeof v === "boolean" ? v : undefined), // date and time chip in the top bar
  favourites: (v) => (Array.isArray(v) && v.length <= 12 && v.every((x) => typeof x === "string" && /^[A-Za-z0-9_-]{1,60}$/.test(x)) ? [...new Set(v)] : undefined), // pages starred in the sidebar
  // My own arrangement of the sidebar's sub-menus: the order of the pages inside a group, and the pages I do not want listed.
  menuOrder: (v) => {
    if (!v || typeof v !== "object" || Array.isArray(v)) return undefined;
    const id = (x) => typeof x === "string" && /^[A-Za-z0-9_-]{1,60}$/.test(x);
    const out = {};
    for (const [g, list] of Object.entries(v).slice(0, 60)) { if (!id(g) || !Array.isArray(list) || list.length > 60 || !list.every(id)) return undefined; out[g] = [...new Set(list)]; }
    return out;
  },
  menuHidden: (v) => (Array.isArray(v) && v.length <= 300 && v.every((x) => typeof x === "string" && /^[A-Za-z0-9_-]{1,60}$/.test(x)) ? [...new Set(v)] : undefined),
  orderTab: (v) => (["active", "hold", "completed", "cancelled"].includes(v) ? v : undefined), // tab Order Processing opens on
};

let ensured = false;
async function ensureTable() {
  if (ensured) return;
  await mysqlPool.query(`
    CREATE TABLE IF NOT EXISTS user_preferences (
      userId VARCHAR(64) NOT NULL PRIMARY KEY,
      prefs LONGTEXT NOT NULL,
      updatedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  ensured = true;
}

async function read(userId) {
  await ensureTable();
  const [[row]] = await mysqlPool.query("SELECT prefs FROM user_preferences WHERE userId = ?", [String(userId)]);
  try { return row ? JSON.parse(row.prefs) : {}; } catch { return {}; }
}

export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireAuth(user);
  return NextResponse.json({ prefs: await read(user.id) });
});

// PUT { key: value, ... } changes only the keys sent; a key sent as null goes back to its default. PUT { reset: true } clears everything.
export const PUT = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireAuth(user);
  const body = await parseJsonBody(request);
  let prefs = body.reset ? {} : await read(user.id);
  if (!body.reset) {
    for (const [key, rule] of Object.entries(RULES)) {
      if (!(key in body)) continue;
      if (body[key] === null) { delete prefs[key]; continue; }
      const v = rule(body[key]);
      if (v === undefined) throw new ApiError(400, `Invalid value for ${key}.`);
      prefs[key] = v;
    }
  }
  await ensureTable();
  await mysqlPool.query(
    "INSERT INTO user_preferences (userId, prefs) VALUES (?, ?) ON DUPLICATE KEY UPDATE prefs = VALUES(prefs)",
    [String(user.id), JSON.stringify(prefs)]
  );
  return NextResponse.json({ prefs });
});
