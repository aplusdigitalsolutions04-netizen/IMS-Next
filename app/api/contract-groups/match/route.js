import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, hasAllCompaniesAccess, ApiError } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { authorizeGroups, matchingGroupsForContract, CONTRACT_COLS } from "@/lib/contractGroupsHelpers";

// After a contract is uploaded: the groups it belongs to by their combination (GSTIN, address, or any other
// combination a group was made with). 0 = none, 1 = the related group, 2+ = the user has to choose.
export const POST = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  await authorizeGroups(user);
  const { contractGuid } = await parseJsonBody(request);
  if (!contractGuid) throw new ApiError(400, "A contract is required.");

  const [[contract]] = await mysqlPool.query(`SELECT ${CONTRACT_COLS} FROM contracts WHERE guid = ? AND isDeleted = 0`, [contractGuid]);
  if (!contract || (!hasAllCompaniesAccess(user) && contract.companyGuid !== user.companyId)) throw new ApiError(404, "Contract not found.");

  return NextResponse.json({ groups: await matchingGroupsForContract(contract, user) });
});
