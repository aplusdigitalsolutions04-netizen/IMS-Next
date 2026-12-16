import { NextResponse } from "next/server";
import { authenticateRequest, authorizeDispatchRequest, requireCompany } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { getTariff } from "@/lib/indiaPost";

// GET ?product=SP|BP&weight=&sourcePincode=&destinationPincode=&length=&width=&height=&insurance=&pod=1
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  authorizeDispatchRequest(user, "GET", null);
  const q = Object.fromEntries(new URL(request.url).searchParams);
  const weight = Math.round(Number(q.weight));
  if (!(weight >= 1 && weight <= 35000)) return NextResponse.json({ message: "Weight must be a whole number of grams (1–35000)" }, { status: 400 });
  if (!/^\d{6}$/.test(q.sourcePincode || "") || !/^\d{6}$/.test(q.destinationPincode || "")) {
    return NextResponse.json({ message: "Source and destination pincode must be 6 digits" }, { status: 400 });
  }
  try {
    const t = await getTariff({
      product: q.product === "BP" ? "BP" : "SP", weight, sourcePincode: q.sourcePincode, destinationPincode: q.destinationPincode,
      length: q.length || 0, width: q.width || 0, height: q.height || 0, insurance: q.insurance, pod: q.pod === "1",
    });
    return NextResponse.json({ tariff: t });
  } catch (err) {
    return NextResponse.json({ message: err.cause ? `${err.message}: ${err.cause.code || err.cause.message}` : err.message }, { status: 502 });
  }
});
