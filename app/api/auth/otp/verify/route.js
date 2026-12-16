import { ApiError } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { findUserById, loadUserCompanies, finishLogin } from "@/lib/loginFlow";
import { readPendingToken, verifyLoginOtp } from "@/lib/loginOtp";

export const POST = withErrorHandling(async (request) => {
  const { otpToken, otp } = await parseJsonBody(request);
  const uid = readPendingToken(otpToken);
  if (!uid) throw new ApiError(401, "Login session expired. Please log in again.");
  if (!/^\d{6}$/.test(String(otp || "").trim())) throw new ApiError(400, "Enter the 6-digit OTP.");

  await verifyLoginOtp(uid, otp);

  const user = await findUserById(uid);
  if (!user) throw new ApiError(401, "Login session expired. Please log in again.");
  const userCompanies = await loadUserCompanies(user);
  return finishLogin(user, userCompanies, request);
});
