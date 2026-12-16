import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireCompany } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { serialHistory } from "@/lib/serialHistory";

// GET ?serial=<serial number> -> { history: [...] } for a serial of the user's company: orders, returns and C-S transfers it went through.
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  const serial = String(new URL(request.url).searchParams.get("serial") || "").trim();
  if (serial.length < 3) return NextResponse.json({ history: [] });
  const [[s]] = await mysqlPool.query("SELECT guid, serialId FROM inventorystockinserial WHERE serialNumber = ? AND companyGuid = ? AND isDeleted = 0 LIMIT 1", [serial, user.companyId]);
  return NextResponse.json({ history: s ? await serialHistory({ guid: s.guid, serialId: s.serialId }) : [] });
});
