import { recordShipmentAccount, useShipmentAccount } from "@/lib/courierShipmentAccounts";
import { NextResponse } from "next/server";
import { authenticateRequest, requireShippingAccess } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { delhiveryRequest } from "@/lib/delhivery";
import { mysqlPool } from "@/lib/db";

// POST { waybill, orderId? } -> cancels a Delhivery B2C shipment (allowed by Delhivery until it is picked up / in transit), then
// removes that tracking ID from the order so the order can be booked again.
export const POST = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireShippingAccess(user);
  const b = await parseJsonBody(request);
  const waybill = String(b.waybill || "").trim();
  if (!waybill) return NextResponse.json({ message: "waybill is required." }, { status: 400 });
  await useShipmentAccount(waybill);

  let result;
  try {
    result = await delhiveryRequest("/api/p/edit", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ waybill, cancellation: "true" }),
    });
  } catch (err) {
    return NextResponse.json({ message: `Delhivery did not cancel it: ${err.message}`, response: err.payload || null }, { status: err.status || 500 });
  }
  const failed = result?.status === false || /error|fail|not\s*allowed|cannot/i.test(String(result?.error || result?.rmk || ""));
  if (failed) {
    return NextResponse.json({ message: `Delhivery did not cancel it: ${result?.error || result?.rmk || "refused (the parcel may already be in transit)."}`, response: result }, { status: 400 });
  }

  if (user.companyId) {
    // Take the tracking ID off the order and put it back to Active in Dispatch: the In Transit / similar status Delhivery
    // tracking had set goes too, unless the parcel was already closed out (Delivered / Completed / RTO).
    await mysqlPool.query(
      `UPDATE order_logistics ol JOIN orders o ON o.guid = ol.orderGuid
       SET ol.trackingId = NULL,
           ol.logisticsStatus = IF(ol.logisticsStatus IS NULL OR ol.logisticsStatus NOT IN ('Delivered','Completed','RTO'), NULL, ol.logisticsStatus)
       WHERE ol.trackingId = ? AND o.companyGuid = ?`,
      [waybill, user.companyId],
    );
  }
  return NextResponse.json({ message: `Shipment ${waybill} cancelled at Delhivery. The order can be booked again.`, response: result });
});
