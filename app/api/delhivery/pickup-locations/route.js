import { NextResponse } from "next/server";
import { authenticateRequest, requireShippingAccess, ApiError } from "@/lib/auth";
import { getConfig } from "@/lib/delhivery";
import { getB2BConfig } from "@/lib/delhiveryB2B";
import { saveCurrentCourierValues } from "@/lib/courierSettings";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";

// ?mode=B2B uses the Delhivery B2B settings, anything else the B2C ones.
const setupFor = (mode) => (mode === "B2B"
  ? { provider: "delhivery_b2b", load: getB2BConfig }
  : { provider: "delhivery_b2c", load: getConfig });
const listOf = (config) => [...new Set([config.pickupLocation, ...config.pickupLocations].filter(Boolean))];

// GET -> { defaultLocation, locations } : the pickup locations Dispatch can choose from
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireShippingAccess(user);
  const config = await setupFor(new URL(request.url).searchParams.get("mode")).load();
  return NextResponse.json({ defaultLocation: config.pickupLocation || "", locations: listOf(config) });
});

// POST { name, mode? } -> remembers a new pickup location (it must already be registered in the Delhivery account)
export const POST = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireShippingAccess(user);
  const { name, mode } = await parseJsonBody(request);
  const clean = String(name || "").trim();
  if (!clean) throw new ApiError(400, "Pickup location name is required.");
  const { provider, load } = setupFor(mode);
  const config = await load();
  if (!listOf(config).some((l) => l.toLowerCase() === clean.toLowerCase())) {
    const extras = [...new Set([...config.pickupLocations, clean])].filter((l) => l !== config.pickupLocation);
    await saveCurrentCourierValues(provider, { pickupLocations: extras.join("\n") }, user.username);
  }
  const fresh = await load();
  return NextResponse.json({ defaultLocation: fresh.pickupLocation || "", locations: listOf(fresh) });
});
