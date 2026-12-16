import { NextResponse } from "next/server";
import { authenticateRequest, requireAuth } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { searchOffices } from "@/lib/indiaPost";

const titleCase = (s) => String(s || "").toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());

// GET ?pincode=122002 -> { city, state } to pre-fill address forms. Only the pincode is looked up.
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireAuth(user);
  const pincode = String(new URL(request.url).searchParams.get("pincode") || "").trim();
  if (!/^\d{6}$/.test(pincode)) return NextResponse.json({ message: "Pincode must be 6 digits" }, { status: 400 });

  // India Post's own data first (when its login is set up), then the public postal pincode directory.
  try {
    const o = (await searchOffices(pincode))?.[0];
    if (o?.city_name || o?.state_name) return NextResponse.json({ city: titleCase(o.city_name), state: titleCase(o.state_name) });
  } catch { /* fall through */ }
  try {
    const r = await fetch(`https://api.postalpincode.in/pincode/${pincode}`, { signal: AbortSignal.timeout(6000) });
    const po = (await r.json())?.[0]?.PostOffice?.[0];
    if (po) return NextResponse.json({ city: po.District || po.Block || "", state: po.State || "" });
  } catch { /* nothing found */ }
  return NextResponse.json({ city: "", state: "" });
});
