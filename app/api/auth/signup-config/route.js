import { NextResponse } from "next/server";
import { withErrorHandling } from "@/lib/apiResponse";
import { getWelcome } from "@/lib/newUserWelcome";

// Public: what the Sign Up page needs to know before it is filled (only whether the email has to be confirmed with a code).
export const GET = withErrorHandling(async () => {
  const w = await getWelcome();
  return NextResponse.json({ verifyEmail: !!w.verifyEmail });
});
