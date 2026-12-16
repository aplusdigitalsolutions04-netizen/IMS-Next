import { NextResponse } from "next/server";
import { authenticateRequest, requireAuth, requireRoles, ApiError } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { listDayFilterOptions, saveDayFilterOptions } from "@/lib/dayFilterOptions";

// GET -> the time filter options every screen shows (same for all companies); PUT { options: [...] } -> an Admin saves the list.
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireAuth(user);
  return NextResponse.json({ options: await listDayFilterOptions() });
});

export const PUT = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireRoles(user, [], "Only an Admin can change the time filter options.");
  const body = await parseJsonBody(request);
  try {
    return NextResponse.json({ options: await saveDayFilterOptions(body.options, user.username), message: "Saved" });
  } catch (err) {
    if (err.status === 400) throw new ApiError(400, err.message);
    throw err;
  }
});
