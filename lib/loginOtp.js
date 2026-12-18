import crypto from "crypto";
import jwt from "jsonwebtoken";
import { mysqlPool } from "@/lib/db";
import { ApiError } from "@/lib/auth";
import { sendMailUnlogged, resolveEmailAccountByGuid } from "@/lib/mailer";
import { getOtpSettings } from "@/lib/loginOtpSettings";

const PENDING_TOKEN_TTL = "10m";

// The env flag stays as an emergency off-switch on top of the screen's own toggle.
export async function isLoginOtpEnabled() {
  if (String(process.env.LOGIN_OTP_ENABLED ?? "true").toLowerCase() === "false") return false;
  return (await getOtpSettings()).enabled;
}

function secret() {
  const s = process.env.JWT_SECRET;
  if (!s) throw new Error("JWT_SECRET environment variable is not set.");
  return s;
}

let tableReady = false;
async function ensureTable() {
  if (tableReady) return;
  await mysqlPool.query(
    `CREATE TABLE IF NOT EXISTS login_otps (
       userid VARCHAR(64) NOT NULL PRIMARY KEY,
       otpHash CHAR(64) NOT NULL,
       expiresAt BIGINT NOT NULL,
       lastSentAt BIGINT NOT NULL,
       attempts INT NOT NULL DEFAULT 0
     )`
  );
  tableReady = true;
}

const hashOtp = (userid, otp) =>
  crypto.createHmac("sha256", secret()).update(`${userid}:${otp}`).digest("hex");

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

function renderOtpMail(settings, vars) {
  const fill = (text) => Object.entries(vars).reduce((acc, [k, v]) => acc.split(`{{${k}}}`).join(v), text || "");
  return { subject: fill(settings.emailSubject), bodyHtml: fill(settings.emailBody) };
}

export function maskEmail(email) {
  const [name, domain] = String(email).split("@");
  if (!domain) return "your email";
  return `${name.slice(0, 2)}${"*".repeat(Math.max(1, name.length - 2))}@${domain}`;
}

// Short-lived token proving the password step passed; carries no session rights.
export function signPendingToken(userid) {
  return jwt.sign({ uid: String(userid), purpose: "login-otp" }, secret(), { expiresIn: PENDING_TOKEN_TTL });
}

export function readPendingToken(token) {
  try {
    const p = jwt.verify(String(token || ""), secret());
    if (p.purpose !== "login-otp") return null;
    return p.uid;
  } catch {
    return null;
  }
}

export async function sendLoginOtp(user, companyGuid) {
  if (!user.email) {
    throw new ApiError(403, "No email is set on your account, so an OTP cannot be sent. Ask an Admin to add your email.");
  }
  await ensureTable();
  const settings = await getOtpSettings();
  const ttlMs = settings.expiryMinutes * 60 * 1000;
  const gapMs = settings.resendSeconds * 1000;
  const uid = String(user.userid);
  const now = Date.now();

  const [[existing]] = await mysqlPool.query("SELECT lastSentAt FROM login_otps WHERE userid = ?", [uid]);
  if (existing && now - Number(existing.lastSentAt) < gapMs) {
    const wait = Math.ceil((gapMs - (now - Number(existing.lastSentAt))) / 1000);
    throw new ApiError(429, `Please wait ${wait}s before requesting another OTP.`);
  }

  const otp = String(crypto.randomInt(100000, 1000000));
  await mysqlPool.query(
    `INSERT INTO login_otps (userid, otpHash, expiresAt, lastSentAt, attempts) VALUES (?, ?, ?, ?, 0)
     ON DUPLICATE KEY UPDATE otpHash = VALUES(otpHash), expiresAt = VALUES(expiresAt), lastSentAt = VALUES(lastSentAt), attempts = 0`,
    [uid, hashOtp(uid, otp), now + ttlMs, now]
  );

  try {
    const [[company]] = companyGuid
      ? await mysqlPool.query("SELECT name FROM companies WHERE guid = ?", [companyGuid])
      : [[null]];
    const { subject, bodyHtml } = renderOtpMail(settings, {
      OTP: otp,
      USER_NAME: esc(user.fullName || user.username),
      EXPIRY_MINUTES: String(settings.expiryMinutes),
      COMPANY_NAME: esc(company?.name || "A Plus Digital Solutions"),
    });
    // the mailbox chosen in Login OTP Settings; if it was removed or switched off, fall back to the automatic one so nobody is locked out
    const chosen = settings.senderAccountGuid ? await resolveEmailAccountByGuid(settings.senderAccountGuid) : null;
    await sendMailUnlogged({ companyGuid: companyGuid || null, purpose: "general", ...(chosen ? { accountGuid: chosen.guid } : {}), to: user.email, subject, bodyHtml });
  } catch (err) {
    await mysqlPool.query("DELETE FROM login_otps WHERE userid = ?", [uid]);
    throw new ApiError(500, `Could not send the OTP email: ${err.message}`);
  }
}

export async function verifyLoginOtp(userid, otp) {
  await ensureTable();
  const { maxAttempts } = await getOtpSettings();
  const uid = String(userid);
  const [[row]] = await mysqlPool.query("SELECT * FROM login_otps WHERE userid = ?", [uid]);
  if (!row || Date.now() > Number(row.expiresAt)) {
    throw new ApiError(401, "OTP expired. Please request a new one.");
  }
  if (row.attempts >= maxAttempts) {
    await mysqlPool.query("DELETE FROM login_otps WHERE userid = ?", [uid]);
    throw new ApiError(401, "Too many wrong attempts. Please log in again.");
  }
  const given = Buffer.from(hashOtp(uid, String(otp || "").trim()));
  const stored = Buffer.from(row.otpHash);
  if (given.length !== stored.length || !crypto.timingSafeEqual(given, stored)) {
    await mysqlPool.query("UPDATE login_otps SET attempts = attempts + 1 WHERE userid = ?", [uid]);
    // Say which mail is the valid one: each login or Resend replaces the previous code, and a code from an older email
    // is the usual reason a "correct looking" OTP is refused.
    const sentAt = new Date(Number(row.lastSentAt)).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", second: "2-digit" });
    const left = Math.max(0, maxAttempts - (row.attempts + 1));
    throw new ApiError(401, `Incorrect OTP. Only the code from the LATEST email works (sent at ${sentAt}); older emails stop working when a new one is sent. ${left} attempt${left === 1 ? "" : "s"} left.`);
  }
  await mysqlPool.query("DELETE FROM login_otps WHERE userid = ?", [uid]); // single use
}
