import { mysqlPool } from "./db";
import { ApiError } from "./auth";

// Sender rules on an email account: "mails from <address or @domain> are shown only to these users". Admin and the person who added the
// mailbox always see everything. A mail that matches no rule is shown to everyone the mailbox is shared with, as before.
let ensured = false;
export async function ensureEmailAccountsRulesColumn() {
  if (ensured) return;
  try { await mysqlPool.query("ALTER TABLE email_accounts ADD COLUMN senderRules MEDIUMTEXT NULL"); } catch (e) { if (e?.code !== "ER_DUP_FIELDNAME") throw e; }
  ensured = true;
}

export function parseRules(raw) {
  try {
    const v = typeof raw === "string" ? JSON.parse(raw) : raw;
    return (Array.isArray(v) ? v : []).map((r) => ({ match: String(r?.match || "").trim().toLowerCase(), userIds: (Array.isArray(r?.userIds) ? r.userIds : []).map(String) })).filter((r) => r.match);
  } catch { return []; }
}

// Checks what the form sent: an address (a@b.com) or a whole domain (@b.com); at most 50 rules.
export function cleanRules(input) {
  if (input === undefined || input === null) return null;
  if (!Array.isArray(input)) throw new ApiError(400, "Sender rules are not valid.");
  const out = [];
  for (const r of input.slice(0, 50)) {
    const match = String(r?.match || "").trim().toLowerCase().replace(/^<|>$/g, "");
    if (!match) continue;
    if (!/^[^\s@]*@[^\s@]+\.[^\s@]+$/.test(match) || match.length > 200) throw new ApiError(400, `"${match}" is not a mail address or a domain like @example.com.`);
    out.push({ match, userIds: [...new Set((Array.isArray(r?.userIds) ? r.userIds : []).map(String))].slice(0, 500) });
  }
  return JSON.stringify(out);
}

// SQL that hides, from this user, the mails that a rule keeps for other people. Uses the aliases m (email_messages) of the callers.
export async function senderRuleExclusion(user, isAdmin) {
  if (isAdmin) return { sql: "", params: [] };
  await ensureEmailAccountsRulesColumn();
  const [accounts] = await mysqlPool.query("SELECT guid, createdBy, senderRules FROM email_accounts WHERE senderRules IS NOT NULL AND senderRules <> '' AND senderRules <> '[]'");
  const parts = [];
  const params = [];
  for (const a of accounts) {
    if (String(a.createdBy) === String(user.id)) continue; // the person who added the mailbox sees all of it
    for (const r of parseRules(a.senderRules)) {
      if (r.userIds.includes(String(user.id))) continue;
      if (r.match.startsWith("@")) { parts.push("(m.emailAccountGuid = ? AND LOWER(m.fromAddress) LIKE ?)"); params.push(a.guid, `%${r.match.replace(/[\\%_]/g, "\\$&")}`); }
      else { parts.push("(m.emailAccountGuid = ? AND LOWER(TRIM(m.fromAddress)) = ?)"); params.push(a.guid, r.match); }
    }
  }
  return parts.length ? { sql: ` AND NOT (${parts.join(" OR ")})`, params } : { sql: "", params: [] };
}
