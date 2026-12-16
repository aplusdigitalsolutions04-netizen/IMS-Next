import { NextResponse } from "next/server";
import { authenticateRequest, requirePermission } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { runRetentionCleanup, getRetentionStats } from "@/lib/dataRetention";

// "Clean now": delete everything past its retention days right away (it also runs by itself every 6 hours).
export const POST = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requirePermission(user, "dataRetention", "You do not have permission to run the cleanup.");
  const deleted = await runRetentionCleanup();
  return NextResponse.json({ message: "Cleanup done", deleted, stats: await getRetentionStats() });
});
