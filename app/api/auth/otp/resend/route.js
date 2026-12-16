import { NextResponse } from "next/server";
import { ApiError } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { findUserById, loadUserCompanies } from "@/lib/loginFlow";
import { readPendingToken, sendLoginOtp, maskEmail } from "@/lib/loginOtp";

export const POST = withErrorHandling(async (request) => {
  const { otpToken } = await parseJsonBody(request);
  const uid = readPendingToken(otpToken);
  if (!uid) throw new ApiError(401, "Login session expired. Please log in again.");

  const user = await findUserById(uid);
  if (!user) throw new ApiError(401, "Login session expired. Please log in again.");
  const userCompanies = await loadUserCompanies(user);
  await sendLoginOtp(user, userCompanies[0]?.guid);
  return NextResponse.json({ ok: true, maskedEmail: maskEmail(user.email) });
});
