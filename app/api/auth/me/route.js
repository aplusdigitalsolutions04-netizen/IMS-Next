import { NextResponse } from "next/server";
import { authenticateRequest, requireAuth } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { setFileCookie, bearerOf, FILE_COOKIE } from "@/lib/fileSession";
import { getPendingState } from "@/lib/loginFlow";

export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireAuth(user);
  const state = await getPendingState(user.id);
  const response = NextResponse.json({ user: { ...user, pending: state.pending, pendingReason: state.reason || null } });
  // keep the files cookie (private /uploads) in step with the session; sessions opened before it existed get it here
  const token = bearerOf(request);
  if (token && request.cookies.get(FILE_COOKIE)?.value !== token) setFileCookie(response, request, token);
  return response;
});
