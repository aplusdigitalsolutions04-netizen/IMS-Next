import { NextResponse } from "next/server";
import { authenticateRequest } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { targetCompanies } from "@/lib/stockTransfer";
import { authorizeTransferWork } from "@/lib/stockTransferApi";

export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  authorizeTransferWork(user);
  return NextResponse.json({ data: await targetCompanies(user.companyId), message: "Success" });
});
