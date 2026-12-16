import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { ApiError } from "@/lib/auth";
import { sanitizeUser, safeStr, hashPassword } from "@/lib/helpers";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { createNotification } from "@/lib/notifications";
import { getWelcome, ensureSignupNoteColumn, ensureLongUsername, checkSignupCode, isEmail } from "@/lib/newUserWelcome";

async function getUserCount() {
  const [rows] = await mysqlPool.query("SELECT COUNT(*) as total FROM users");
  return Number(rows[0]?.total || 0);
}

export const POST = withErrorHandling(async (request) => {
  const { username, password, confirmPassword, fullName, email, phone, note, emailCode } = await parseJsonBody(request);
  if (!password) throw new ApiError(400, "Password is required.");
  if (confirmPassword !== undefined && confirmPassword !== password) throw new ApiError(400, "The two passwords do not match.");

  // The same details an Admin types when creating a user, so the Admin only has to check them and give access.
  const name = String(fullName ?? "").trim();
  if (name.length < 2 || name.length > 100) throw new ApiError(400, "Enter your full name.");
  const mail = String(email ?? "").trim();
  if (!isEmail(mail)) throw new ApiError(400, "Enter a valid email address.");
  const tel = String(phone ?? "").trim();
  const digits = tel.replace(/\D/g, "");
  if (!/^[0-9+\-\s()]{7,20}$/.test(tel) || digits.length < 7 || digits.length > 15) throw new ApiError(400, "Enter a valid phone number.");
  const msg = String(note ?? "").trim().slice(0, 500);
  // the email is the username (the login also accepts the email, so nothing else has to be remembered)
  const safeUsername = mail.toLowerCase();

  const total = await getUserCount();

  const [check] = await mysqlPool.query("SELECT userid FROM users WHERE username=?", [safeUsername]);
  if (check.length > 0) throw new ApiError(400, "Username already exists.");
  const [mailTaken] = await mysqlPool.query("SELECT userid FROM users WHERE LOWER(email)=LOWER(?) LIMIT 1", [mail]);
  if (mailTaken.length > 0) throw new ApiError(400, "An account with this email already exists.");

  // When an Admin switched it on (Settings > New User Welcome), the email must be confirmed with the code mailed to it.
  // Not for the very first account: nothing is set up to send mail yet.
  if (total > 0 && (await getWelcome()).verifyEmail) {
    try { await checkSignupCode(mail, emailCode); } catch (err) { throw err.status ? new ApiError(err.status, err.message) : err; }
  }

  // This page bootstraps the first Admin account (total === 0) with no login required. After that, signup is a public *access
  // request*: the account is created with no roleId and no company access. The person can log in and read the welcome page
  // an Admin wrote (see /api/new-user/welcome), but cannot reach any business data until an Admin reviews the request on the
  // Users page and assigns a role, permissions and company access there.
  //
  // `role` is a fixed MySQL ENUM (no blank/"pending" member, NOT NULL) and keeps the enum's own default ('User'); a pending
  // request is identified by `roleId IS NULL`, exactly like sanitizeUser() already treats "no roleId" as "no permissions yet".
  const requestedRole = total === 0 ? "Admin" : "User";
  const hashed = await hashPassword(password);
  await ensureSignupNoteColumn();
  await ensureLongUsername();

  await mysqlPool.query(
    "INSERT INTO users (userid, username, password, role, roleId, fullName, email, phone, signupNote, createdAt, updatedAt) VALUES (UUID(),?,?,?,NULL,?,?,?,?,NOW(),NOW())",
    [safeUsername, hashed, requestedRole, name, mail, tel, msg || null]
  );

  const [newUser] = await mysqlPool.query("SELECT * FROM users WHERE username=?", [safeUsername]);

  if (total > 0) {
    // tell the Admins there is a request waiting
    // (a notification belongs to a company, so one is made per active company; each Admin sees the one of the company they work in)
    const [cos] = await mysqlPool.query("SELECT guid FROM companies WHERE isActive = 1");
    for (const co of cos) {
      await createNotification(mysqlPool, {
        targetRole: "Admin", companyGuid: co.guid, title: "New signup request", message: `${name} (${safeUsername}) asked for access. Open User Management to review and give a role.`,
        type: "info", priority: "medium", link: "/users",
      });
    }
  }

  return NextResponse.json({
    message: total === 0
      ? "Admin account created successfully."
      : "Your account was created. You can log in now; an Admin will give you access to the pages you need.",
    user: sanitizeUser(newUser[0]),
  });
});
