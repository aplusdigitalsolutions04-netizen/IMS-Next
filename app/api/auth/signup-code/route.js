import { NextResponse } from "next/server";
import { ApiError } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { getWelcome, sendSignupCode } from "@/lib/newUserWelcome";

// Public: emails a 6-digit code so a new person can confirm their email address (only when an Admin switched that on).
export const POST = withErrorHandling(async (request) => {
  const { email } = await parseJsonBody(request);
  if (!(await getWelcome()).verifyEmail) throw new ApiError(400, "Email confirmation is not required.");
  try {
    await sendSignupCode(email);
    return NextResponse.json({ message: "We sent a code to your email." });
  } catch (err) { throw err.status ? new ApiError(err.status, err.message) : err; }
});
