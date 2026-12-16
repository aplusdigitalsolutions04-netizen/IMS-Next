import { NextResponse } from "next/server";
import { authenticateRequest, hasAllCompaniesAccess, ApiError } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { authorizeGroups, requireGroupFlag } from "@/lib/contractGroupsHelpers";
import { findMergeClusters, mergeGroups } from "@/lib/contractGroupsMerge";

// Merging touches groups of every company, so only people with all-companies access can do it.
async function authorizeMerge(user) {
  await authorizeGroups(user);
  requireGroupFlag(user, "allow_group_merge", "merge groups");
  if (!hasAllCompaniesAccess(user)) throw new ApiError(403, "Only users who can see every company can merge groups.");
}

// Sets of groups of the same buyer, for the merge screen.
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  await authorizeMerge(user);
  return NextResponse.json({ clusters: await findMergeClusters() });
});

export const POST = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  await authorizeMerge(user);
  const { targetGuid, sourceGuids } = await parseJsonBody(request);
  const result = await mergeGroups({ targetGuid, sourceGuids });
  return NextResponse.json({ message: `Merged ${result.merged} group(s)`, ...result });
});
