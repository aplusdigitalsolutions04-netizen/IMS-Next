import { NextResponse } from "next/server";
import { authenticateRequest, ApiError } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { availableSerials } from "@/lib/stockTransfer";
import { authorizeTransferWork } from "@/lib/stockTransferApi";

export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  authorizeTransferWork(user);
  const itemVariantId = new URL(request.url).searchParams.get("itemVariantId");
  if (!itemVariantId) throw new ApiError(400, "Choose an item first.");
  return NextResponse.json({ data: await availableSerials({ companyGuid: user.companyId, itemVariantId }), message: "Success" });
});
