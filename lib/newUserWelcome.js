import crypto from "node:crypto";
import { mysqlPool } from "./db";
import { sendMailUnlogged } from "./mailer";
import { columnInfo } from "./dbColumns";

// What a person sees after signing up, before an Admin has given them a role and a company: everything shown there is written by an Admin
// (Settings > New User Welcome): the welcome message, the status texts, the contact person, the guide and the links.
// The defaults below are only a starting text that the Admin can change.


export const DEFAULTS = {
  title: "Welcome to the portal",
  message: "Your account has been created. An Admin will check your details and give you access to the right pages.",
  pendingRoleText: "Waiting for an Admin to give you a role.",
  pendingCompanyText: "Your role is set. Waiting for an Admin to give you access to a company.",
  grantedText: "Your access is ready. Log in again to start working.",
  contactName: "", contactPhone: "", contactEmail: "",
  sections: [], // the guide: [{ title, text }]
  links: [], // [{ title, url }]
  verifyEmail: false, // ask new people to confirm their email with a code at signup
};

const clean = (v, n) => String(v ?? "").replace(/\r/g, "").trim().slice(0, n);
const bad = (status, message) => Object.assign(new Error(message), { status });

export function normalizeWelcome(input = {}) {
  const i = input && typeof input === "object" ? input : {};
  const sections = (Array.isArray(i.sections) ? i.sections : []).map((s) => ({ title: clean(s.title, 120), text: clean(s.text, 8000) })).filter((s) => s.title || s.text).slice(0, 40);
  const links = (Array.isArray(i.links) ? i.links : []).map((l) => ({ title: clean(l.title, 120), url: clean(l.url, 500) })).filter((l) => l.url);
  for (const l of links) if (!/^https?:\/\/\S+$/i.test(l.url)) throw bad(400, `The link "${l.title || l.url}" must start with http:// or https://`);
  const contactEmail = clean(i.contactEmail, 150);
  if (contactEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail)) throw bad(400, "The contact email is not a valid email address.");
  return {
    title: clean(i.title, 150), message: clean(i.message, 2000),
    pendingRoleText: clean(i.pendingRoleText, 500), pendingCompanyText: clean(i.pendingCompanyText, 500), grantedText: clean(i.grantedText, 500),
    contactName: clean(i.contactName, 120), contactPhone: clean(i.contactPhone, 40), contactEmail,
    sections, links: links.slice(0, 20), verifyEmail: i.verifyEmail === true || i.verifyEmail === "true" || i.verifyEmail === 1,
  };
}

// kept in its own table: the guide can be long, and the general settings table only holds short values
let welcomeReady = false;
async function ensureWelcomeTable() {
  if (welcomeReady) return;
  await mysqlPool.query(`
    CREATE TABLE IF NOT EXISTS new_user_welcome (
      id TINYINT NOT NULL PRIMARY KEY, content MEDIUMTEXT NOT NULL, updatedBy VARCHAR(100) NULL, updatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  welcomeReady = true;
}

export async function getWelcome() {
  await ensureWelcomeTable();
  const [[row]] = await mysqlPool.query("SELECT content FROM new_user_welcome WHERE id = 1");
  const raw = row?.content || "";
  if (!raw) return { ...DEFAULTS };
  try { return { ...DEFAULTS, ...normalizeWelcome(JSON.parse(raw)) }; } catch { return { ...DEFAULTS }; }
}

export async function saveWelcome(input, by) {
  const n = normalizeWelcome(input);
  await ensureWelcomeTable();
  await mysqlPool.query("INSERT INTO new_user_welcome (id, content, updatedBy) VALUES (1, ?, ?) ON DUPLICATE KEY UPDATE content = VALUES(content), updatedBy = VALUES(updatedBy)", [JSON.stringify(n), by]);
  return n;
}

// ---------------------------------------------------------------- the signup note column
let columnReady = false;
export async function ensureSignupNoteColumn() {
  if (columnReady) return;
  if (!(await columnInfo("users", "signupNote")).exists) await mysqlPool.query("ALTER TABLE users ADD COLUMN signupNote VARCHAR(500) NULL");
  columnReady = true;
}

// The username is now usually an email address, which can be longer than the 50 characters the column was made for.
let usernameReady = false;
export async function ensureLongUsername() {
  if (usernameReady) return;
  const c = await columnInfo("users", "username");
  if (c.exists && c.length !== null && c.length < 190 && /^[a-z0-9_]+$/i.test(c.charset || "") && /^[a-z0-9_]+$/i.test(c.collation || "")) {
    await mysqlPool.query(`ALTER TABLE users MODIFY username VARCHAR(190) CHARACTER SET ${c.charset} COLLATE ${c.collation} ${c.nullable ? "NULL" : "NOT NULL"}`);
  }
  usernameReady = true;
}

// ---------------------------------------------------------------- email check at signup (only when the Admin switched it on)
let tableReady = false;
async function ensureCodeTable() {
  if (tableReady) return;
  await mysqlPool.query(`
    CREATE TABLE IF NOT EXISTS signup_email_codes (
      email VARCHAR(190) NOT NULL PRIMARY KEY, codeHash CHAR(64) NOT NULL, expiresAt BIGINT NOT NULL, lastSentAt BIGINT NOT NULL, attempts INT NOT NULL DEFAULT 0
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  tableReady = true;
}
const hashCode = (email, code) => crypto.createHmac("sha256", process.env.JWT_SECRET || "x").update(`${email}:${code}`).digest("hex");
const normEmail = (e) => String(e || "").trim().toLowerCase();
export const isEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(e || "").trim()) && String(e).length <= 190;

export async function sendSignupCode(email) {
  await ensureCodeTable();
  const e = normEmail(email);
  if (!isEmail(e)) throw bad(400, "Enter a valid email address.");
  const [[taken]] = await mysqlPool.query("SELECT userid FROM users WHERE LOWER(email) = ? LIMIT 1", [e]);
  if (taken) throw bad(400, "An account with this email already exists.");
  const now = Date.now();
  const [[prev]] = await mysqlPool.query("SELECT lastSentAt FROM signup_email_codes WHERE email = ?", [e]);
  if (prev && now - Number(prev.lastSentAt) < 60000) throw bad(429, `Please wait ${Math.ceil((60000 - (now - Number(prev.lastSentAt))) / 1000)}s before asking for another code.`);
  const code = String(crypto.randomInt(100000, 1000000));
  await mysqlPool.query(
    "INSERT INTO signup_email_codes (email, codeHash, expiresAt, lastSentAt, attempts) VALUES (?, ?, ?, ?, 0) ON DUPLICATE KEY UPDATE codeHash = VALUES(codeHash), expiresAt = VALUES(expiresAt), lastSentAt = VALUES(lastSentAt), attempts = 0",
    [e, hashCode(e, code), now + 10 * 60000, now]);
  try {
    await sendMailUnlogged({ companyGuid: null, purpose: "general", to: e, subject: "Your signup code", bodyHtml: `<p>Your verification code is <b style="font-size:20px;letter-spacing:3px">${code}</b>.</p><p>It is valid for 10 minutes. If you did not ask for it, ignore this email.</p>` });
  } catch (err) {
    await mysqlPool.query("DELETE FROM signup_email_codes WHERE email = ?", [e]);
    throw bad(500, `The code email could not be sent: ${err.message}`);
  }
}

export async function checkSignupCode(email, code) {
  await ensureCodeTable();
  const e = normEmail(email);
  const [[row]] = await mysqlPool.query("SELECT * FROM signup_email_codes WHERE email = ?", [e]);
  if (!row || Date.now() > Number(row.expiresAt)) throw bad(400, "The email code has expired. Ask for a new one.");
  if (row.attempts >= 5) { await mysqlPool.query("DELETE FROM signup_email_codes WHERE email = ?", [e]); throw bad(400, "Too many wrong codes. Ask for a new one."); }
  const given = Buffer.from(hashCode(e, String(code || "").trim()));
  const stored = Buffer.from(row.codeHash);
  if (given.length !== stored.length || !crypto.timingSafeEqual(given, stored)) {
    await mysqlPool.query("UPDATE signup_email_codes SET attempts = attempts + 1 WHERE email = ?", [e]);
    throw bad(400, "The email code is not correct.");
  }
  await mysqlPool.query("DELETE FROM signup_email_codes WHERE email = ?", [e]); // single use
}
