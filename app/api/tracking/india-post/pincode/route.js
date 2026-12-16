import { NextResponse } from "next/server";
import { authenticateRequest, authorizeDispatchRequest, requireCompany } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { searchOffices } from "@/lib/indiaPost";

// GET ?pincode=570001 -> post offices that can be used as the drop-off office
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  authorizeDispatchRequest(user, "GET", null);
  const pincode = String(new URL(request.url).searchParams.get("pincode") || "").trim();
  if (!/^\d{6}$/.test(pincode)) return NextResponse.json({ message: "Pincode must be 6 digits" }, { status: 400 });
  try {
    return NextResponse.json({ offices: await searchOffices(pincode) });
  } catch (err) {
    return NextResponse.json({ message: err.cause ? `${err.message}: ${err.cause.code || err.cause.message}` : err.message }, { status: 502 });
  }
});
