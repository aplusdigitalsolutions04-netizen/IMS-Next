import { recordShipmentAccount, useShipmentAccount } from "@/lib/courierShipmentAccounts";
import { NextResponse } from "next/server";
import { authenticateRequest, requireShippingAccess } from "@/lib/auth";
import { createB2CShipment } from "@/lib/delhivery";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { assertNotAlreadyBooked, assertNotAlreadyAtDelhivery,isDuplicateAtCourier, DUPLICATE_AT_COURIER_MESSAGE } from "@/lib/shipmentGuard";

// Expects: { orderId, consigneeName, consigneeAddress, consigneePincode, consigneePhone,
//            paymentMode: 'Prepaid'|'COD', codAmount?, weightGrams?, dimensionsCm?: {l,b,h},
//            quantity, productDescription }
export const POST = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireShippingAccess(user);

  const input = await parseJsonBody(request);
  await assertNotAlreadyBooked(user, input.orderId); // already booked in IMS (any courier)? say so instead of booking twice
  await assertNotAlreadyAtDelhivery(input.orderId); // already on Delhivery although never saved in IMS?
  try {
    const result = await createB2CShipment(input);
    await recordShipmentAccount(result.waybill, "delhivery_b2c", user.companyId);
    return NextResponse.json({
      message: "Shipment created successfully",
      waybill: result.waybill,
      refnum: result.refnum,
      response: result.response,
    });
  } catch (err) {
    if (isDuplicateAtCourier(err.message)) return NextResponse.json({ message: DUPLICATE_AT_COURIER_MESSAGE, alreadyBooked: true, response: err.payload || null }, { status: 409 });
    return NextResponse.json({ message: err.message, response: err.payload || null }, { status: err.status || 500 });
  }
});
