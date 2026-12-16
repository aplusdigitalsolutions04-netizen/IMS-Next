import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireAuth, requirePermission, ApiError } from "@/lib/auth";
import { saveUploadedFile, deleteUploadedFile } from "@/lib/upload";
import { withErrorHandling } from "@/lib/apiResponse";

// The photo shown on the right of the dashboard's welcome banner. One photo for the whole system (not per company);
// anyone signed in can see it; changing or removing it needs the "dash_bannerPhoto" permission (Admin always has it).
const ALLOWED_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);
const MAX_SIZE_BYTES = 5 * 1024 * 1024;
const KEY = "dashboard_banner_image";

let ensured = false;
async function ensureTable() {
  if (ensured) return;
  await mysqlPool.query(`
    CREATE TABLE IF NOT EXISTS dashboard_settings (
      k VARCHAR(100) NOT NULL PRIMARY KEY,
      v VARCHAR(255) NULL,
      updatedBy VARCHAR(100) NULL,
      updatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  ensured = true;
}

const TITLE_KEY = "dashboard_banner_title";
const SUBTITLE_KEY = "dashboard_banner_subtitle";

const SECTIONS_KEY = "dashboard_sections";
const ACTIONS_KEY = "dashboard_quick_actions";
const SECTION_IDS = ["platformOrders", "orderStages", "quickActions", "recentOrders"];
const ACTION_IDS = ["create", "stockIn", "transfer", "companyTransfer", "warranty"];

function parseJson(v) {
  try { return v ? JSON.parse(v) : null; } catch { return null; }
}

async function readAll() {
  await ensureTable();
  const [rows] = await mysqlPool.query("SELECT k, v FROM dashboard_settings WHERE k IN (?, ?, ?, ?, ?)", [KEY, TITLE_KEY, SUBTITLE_KEY, SECTIONS_KEY, ACTIONS_KEY]);
  const m = Object.fromEntries(rows.map((r) => [r.k, r.v]));
  return {
    filename: m[KEY] || null,
    title: m[TITLE_KEY] ?? null,
    subtitle: m[SUBTITLE_KEY] ?? null,
    sections: parseJson(m[SECTIONS_KEY]),          // { platformOrders, orderStages, quickActions, recentOrders } booleans; null = all shown
    quickActions: parseJson(m[ACTIONS_KEY]),       // ["create", "stockIn", ...]; null = all shown
  };
}

async function currentFilename() {
  await ensureTable();
  const [rows] = await mysqlPool.query("SELECT v FROM dashboard_settings WHERE k = ?", [KEY]);
  return rows[0]?.v || null;
}

export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireAuth(user);
  return NextResponse.json(await readAll());
});

// PUT { title, subtitle } - the two lines of text on the banner. "{name}" in the title becomes the signed-in user's name.
// An empty value goes back to the default wording.
export const PUT = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requirePermission(user, "dash_bannerPhoto", "You do not have permission to change the dashboard banner.");
  await ensureTable();
  const body = await request.json().catch(() => ({}));
  for (const [key, raw] of [[TITLE_KEY, body.title], [SUBTITLE_KEY, body.subtitle]]) {
    if (raw === undefined) continue;
    const value = String(raw ?? "").trim().slice(0, 200);
    if (!value) {
      await mysqlPool.query("DELETE FROM dashboard_settings WHERE k = ?", [key]);
    } else {
      await mysqlPool.query(
        "INSERT INTO dashboard_settings (k, v, updatedBy) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE v = VALUES(v), updatedBy = VALUES(updatedBy)",
        [key, value, user.username || "Admin"]
      );
    }
  }

  if (body.sections !== undefined) {
    const picked = Object.fromEntries(SECTION_IDS.map((id) => [id, body.sections?.[id] !== false]));
    await mysqlPool.query(
      "INSERT INTO dashboard_settings (k, v, updatedBy) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE v = VALUES(v), updatedBy = VALUES(updatedBy)",
      [SECTIONS_KEY, JSON.stringify(picked), user.username || "Admin"]
    );
  }
  if (body.quickActions !== undefined) {
    const picked = (Array.isArray(body.quickActions) ? body.quickActions : []).filter((id) => ACTION_IDS.includes(id));
    await mysqlPool.query(
      "INSERT INTO dashboard_settings (k, v, updatedBy) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE v = VALUES(v), updatedBy = VALUES(updatedBy)",
      [ACTIONS_KEY, JSON.stringify(picked), user.username || "Admin"]
    );
  }
  return NextResponse.json({ message: "Dashboard settings saved.", ...(await readAll()) });
});

export const POST = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requirePermission(user, "dash_bannerPhoto", "You do not have permission to change the dashboard photo.");

  const formData = await request.formData();
  const file = formData.get("file");
  if (!file || typeof file.arrayBuffer !== "function") throw new ApiError(400, "No file uploaded");
  if (!ALLOWED_TYPES.has(file.type)) throw new ApiError(400, "Only JPG, PNG, WEBP, or GIF images are allowed.");
  if (file.size > MAX_SIZE_BYTES) throw new ApiError(400, "The photo must be smaller than 5 MB.");

  const old = await currentFilename();
  const saved = await saveUploadedFile(file, { prefix: "dashboard-banner", folder: "dashboardBanner" });
  await mysqlPool.query(
    "INSERT INTO dashboard_settings (k, v, updatedBy) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE v = VALUES(v), updatedBy = VALUES(updatedBy)",
    [KEY, saved.filename, user.username || "Admin"]
  );
  if (old) await deleteUploadedFile(old);
  return NextResponse.json({ message: "Dashboard photo updated.", filename: saved.filename });
});

export const DELETE = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requirePermission(user, "dash_bannerPhoto", "You do not have permission to change the dashboard photo.");
  const old = await currentFilename();
  await mysqlPool.query("DELETE FROM dashboard_settings WHERE k = ?", [KEY]);
  if (old) await deleteUploadedFile(old);
  return NextResponse.json({ message: "Dashboard photo removed.", filename: null });
});
