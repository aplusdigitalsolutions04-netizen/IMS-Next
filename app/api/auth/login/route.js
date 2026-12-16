import { ensureDashboardWidgetPermissions } from "@/lib/rolesMigration";
import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { ApiError } from "@/lib/auth";
import { safeStr, verifyPassword, hashPassword } from "@/lib/helpers";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { recordLoginAttempt } from "@/lib/rateLimiter";
import { getClientIp } from "@/lib/clientIp";
import { findUserForLogin, loadUserCompanies, finishLogin, finishPendingLogin } from "@/lib/loginFlow";
import { isVisitor } from "@/lib/userType";
import { isLoginOtpEnabled, sendLoginOtp, signPendingToken, maskEmail } from "@/lib/loginOtp";

export const POST = withErrorHandling(async (request) => {
  const { username, password } = await parseJsonBody(request);
  if (!username || !password) throw new ApiError(400, "Username and password are required.");

  // Rate limiting on /api/auth/login is per-IP (see proxy.js) — an admin
  // unblocking someone needs to know *which* IP is theirs when several show
  // up as blocked, so every failed attempt records which username was tried
  // against this IP. Same x-forwarded-for parsing as proxy.js, so this lines
  // up with the IP the rate limiter is actually tracking.
  const ip = getClientIp(request);

  await ensureDashboardWidgetPermissions();
  const user = await findUserForLogin(safeStr(username, ""));
  if (!user) {
    recordLoginAttempt(ip, username);
    throw new ApiError(401, "Invalid credentials");
  }

  const { ok, legacy } = await verifyPassword(password, user.password);
  if (!ok) {
    recordLoginAttempt(ip, username);
    throw new ApiError(401, "Invalid credentials");
  }

  const userCompanies = await loadUserCompanies(user, { allowPending: true });

  if (legacy) {
    const newHash = await hashPassword(password);
    await mysqlPool.query("UPDATE users SET password=? WHERE userid=?", [newHash, user.userid]);
  }

  // No company access yet (a new signup): a limited session that only reads the welcome page; there is nothing to protect with an OTP
  if (userCompanies.length === 0) return finishPendingLogin(user, request);

  // Password is correct; with OTP enabled a second step (email OTP) is required
  // before any session token is issued.
  // a visitor (set by the Admin on the user) logs in with the password only, never the OTP
  if (!isVisitor(user) && (await isLoginOtpEnabled())) {
    await sendLoginOtp(user, userCompanies[0]?.guid);
    return NextResponse.json({
      otpRequired: true,
      otpToken: signPendingToken(user.userid),
      maskedEmail: maskEmail(user.email),
    });
  }

  return finishLogin(user, userCompanies, request);
});
