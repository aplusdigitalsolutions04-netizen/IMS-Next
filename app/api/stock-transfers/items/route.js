import { NextResponse } from "next/server";
import { authenticateRequest } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { searchItems } from "@/lib/stockTransfer";
import { authorizeTransferView } from "@/lib/stockTransferApi";

// Items of the user's company with the stock that can still be transferred; also used by the receiver to pick the matching item.
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  authorizeTransferView(user);
  const q = new URL(request.url).searchParams.get("q") || "";
  return NextResponse.json({ data: await searchItems({ companyGuid: user.companyId, q }), message: "Success" });
});
