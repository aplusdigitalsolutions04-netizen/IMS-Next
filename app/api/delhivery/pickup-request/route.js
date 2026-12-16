import { NextResponse } from "next/server";
import { authenticateRequest, requireShippingAccess } from "@/lib/auth";
import { getConfig, delhiveryRequest } from "@/lib/delhivery";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";

// Expects: { pickupDate: 'YYYY-MM-DD', pickupTime: 'HH:mm:ss', packageCount, expectedPackageCount? }
export const POST = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireShippingAccess(user);

  const config = await getConfig();
  const { pickupDate, pickupTime, packageCount, pickupLocation } = await parseJsonBody(request);
  const pickupName = String(pickupLocation || config.pickupLocation || "").trim();
  if (!pickupName) {
    return NextResponse.json({ message: "No pickup location is set. Add one in Courier Settings → Delhivery → B2C." }, { status: 400 });
  }
  if (!pickupDate || !pickupTime || !packageCount) {
    return NextResponse.json({ message: "pickupDate, pickupTime and packageCount are required." }, { status: 400 });
  }

  try {
    const result = await delhiveryRequest("/fm/request/new/", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        pickup_time: pickupTime,
        pickup_date: pickupDate,
        pickup_location: pickupName,
        expected_package_count: Number(packageCount),
      }),
    });

    return NextResponse.json({ message: "Pickup requested successfully", response: result });
  } catch (err) {
    return NextResponse.json({ message: err.message, response: err.payload || null }, { status: err.status || 500 });
  }
});
