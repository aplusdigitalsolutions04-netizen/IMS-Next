import { mysqlPool } from "./db";
import { getSetting, putSetting } from "./appSettings";

// "Regenerate" = asking the AI to write a saved quotation again. An Admin decides how many times each user may do that
// for one quotation: a number (0 = not allowed, 3, 4, ...), or unlimited. Users with no rule of their own get the default.
// Admins are always unlimited.

export const DEFAULT_KEY = "quotation_regen_default";
export const UNLIMITED = -1;
const bad = (status, message) => Object.assign(new Error(message), { status });

let ready = false;
async function ensureTables() {
  if (ready) return;
  await mysqlPool.query(`
    CREATE TABLE IF NOT EXISTS quotation_regen_limits (
      userId VARCHAR(100) NOT NULL PRIMARY KEY, maxRegen INT NOT NULL, updatedBy VARCHAR(100) NULL, updatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  await mysqlPool.query(`
    CREATE TABLE IF NOT EXISTS quotation_regen_log (
      id BIGINT AUTO_INCREMENT PRIMARY KEY, quotationGuid CHAR(36) NOT NULL, userId VARCHAR(100) NOT NULL, createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_regen (quotationGuid, userId)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  ready = true;
}

const uid = (user) => String(user.id ?? user.userid ?? user.username ?? "");
const isAdmin = (user) => String(user.role || "").toLowerCase() === "admin";

export async function getDefaultLimit() {
  const v = Number(await getSetting(DEFAULT_KEY, "3"));
  return Number.isInteger(v) && v >= UNLIMITED ? v : 3;
}

export async function limitFor(user) {
  await ensureTables();
  if (isAdmin(user)) return UNLIMITED;
  const [[r]] = await mysqlPool.query("SELECT maxRegen FROM quotation_regen_limits WHERE userId = ?", [uid(user)]);
  return r ? Number(r.maxRegen) : getDefaultLimit();
}

/** { used, limit (-1 = unlimited), left (null = unlimited) } for this user on this quotation */
export async function regenStatus(user, quotationGuid) {
  await ensureTables();
  const limit = await limitFor(user);
  const [[c]] = await mysqlPool.query("SELECT COUNT(*) AS n FROM quotation_regen_log WHERE quotationGuid = ? AND userId = ?", [quotationGuid, uid(user)]);
  const used = Number(c.n);
  return { used, limit, left: limit === UNLIMITED ? null : Math.max(0, limit - used) };
}

/** Counts one regeneration, or refuses when the user's allowance for this quotation is used up. */
export async function consumeRegen(user, quotationGuid) {
  const st = await regenStatus(user, quotationGuid);
  if (st.limit !== UNLIMITED && st.used >= st.limit) {
    throw bad(403, st.limit === 0 ? "You are not allowed to regenerate quotations. Ask an Admin." : `You have used all ${st.limit} regenerations allowed for this quotation. Ask an Admin for more.`);
  }
  await mysqlPool.query("INSERT INTO quotation_regen_log (quotationGuid, userId) VALUES (?, ?)", [quotationGuid, uid(user)]);
  return { ...st, used: st.used + 1, left: st.left === null ? null : st.left - 1 };
}

/** Gives one back when the AI call failed after it was counted. */
export async function refundRegen(user, quotationGuid) {
  await mysqlPool.query("DELETE FROM quotation_regen_log WHERE quotationGuid = ? AND userId = ? ORDER BY id DESC LIMIT 1", [quotationGuid, uid(user)]);
}

export async function overview() {
  await ensureTables();
  const [users] = await mysqlPool.query("SELECT userid, username, fullName, role FROM users ORDER BY fullName, username");
  const [lims] = await mysqlPool.query("SELECT userId, maxRegen FROM quotation_regen_limits");
  const [used] = await mysqlPool.query("SELECT userId, COUNT(*) AS n FROM quotation_regen_log GROUP BY userId");
  const lm = new Map(lims.map((l) => [String(l.userId), Number(l.maxRegen)]));
  const um = new Map(used.map((u) => [String(u.userId), Number(u.n)]));
  return {
    defaultLimit: await getDefaultLimit(),
    users: users.filter((u) => String(u.role || "").toLowerCase() !== "admin").map((u) => ({
      userId: String(u.userid), name: u.fullName || u.username, username: u.username, role: u.role, limit: lm.has(String(u.userid)) ? lm.get(String(u.userid)) : null, totalUsed: um.get(String(u.userid)) || 0,
    })),
  };
}

const parseLimit = (v, label) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < UNLIMITED || n > 1000) throw bad(400, `${label}: enter a whole number from 0 to 1000, or choose Unlimited.`);
  return n;
};

/** body: { defaultLimit?, limits: [{ userId, limit }] } ; limit null = use the default, -1 = unlimited */
export async function saveLimits({ defaultLimit, limits }, by) {
  await ensureTables();
  if (defaultLimit !== undefined && defaultLimit !== null) await putSetting(DEFAULT_KEY, String(parseLimit(defaultLimit, "Default")), { label: "Quotation regenerations allowed by default", by });
  for (const l of Array.isArray(limits) ? limits.slice(0, 500) : []) {
    const userId = String(l.userId || "").slice(0, 100);
    if (!userId) continue;
    if (l.limit === null || l.limit === "" || l.limit === undefined) await mysqlPool.query("DELETE FROM quotation_regen_limits WHERE userId = ?", [userId]);
    else await mysqlPool.query("INSERT INTO quotation_regen_limits (userId, maxRegen, updatedBy) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE maxRegen = VALUES(maxRegen), updatedBy = VALUES(updatedBy)", [userId, parseLimit(l.limit, userId), by]);
  }
  return overview();
}
