import { NextResponse } from "next/server";
import { authenticateRequest, requireShippingAccess } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { getB2BConfig, delhiveryB2BRequest } from "@/lib/delhiveryB2B";

// POST { pickupDate: 'YYYY-MM-DD', pickupTime: 'HH:mm:ss', packageCount, pickupLocation? } -> asks Delhivery to collect the boxes
export const POST = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireShippingAccess(user);

  const { pickupDate, pickupTime, packageCount, pickupLocation } = await parseJsonBody(request);
  const config = await getB2BConfig();
  const warehouse = String(pickupLocation || config.pickupLocation || "").trim();
  if (!warehouse) return NextResponse.json({ message: "No pickup location is set. Add one in Courier Settings → Delhivery → B2B." }, { status: 400 });
  if (!pickupDate || !pickupTime || !packageCount) {
    return NextResponse.json({ message: "pickupDate, pickupTime and packageCount are required." }, { status: 400 });
  }

  try {
    const result = await delhiveryB2BRequest("/pickup_requests/", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        client_warehouse: warehouse,
        pickup_date: pickupDate,
        start_time: pickupTime.length === 5 ? `${pickupTime}:00` : pickupTime,
        expected_package_count: Number(packageCount),
      }),
    });
    return NextResponse.json({ message: "Pickup requested successfully", response: result });
  } catch (err) {
    return NextResponse.json({ message: err.message, response: err.payload || null }, { status: err.status || 500 });
  }
});
