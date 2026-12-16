import { NextResponse } from "next/server";
import { authenticateRequest, requireCompany, requirePermission, authorizeMasterWrite, ApiError } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { mapEcomErrors } from "@/lib/ecomHelpers";
import { inspectReceipt } from "@/lib/ecom/returns";

// Save or revise the inspection of one receipt; good units go back into stock.
// body: { qtyGood, qtyDamaged, qtyWrong, remarks } for a non-serialized item,
//       { serials: [{ serialNumber, result: "good" | "damaged" }], remarks } for a serialized one.
export const PUT = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  authorizeMasterWrite(user, "ecomReturns", { isCreate: false, denyMessage: "You do not have permission to inspect returns." });
  const { receiptId } = await params;
  const b = await parseJsonBody(request);
  const result = await mapEcomErrors(() => inspectReceipt({
    companyGuid: user.companyId, receiptGuid: receiptId, qtyGood: b.qtyGood, qtyDamaged: b.qtyDamaged, qtyWrong: b.qtyWrong, serials: b.serials,
    remarks: b.remarks, actor: user.username || user.fullName || "user",
  }));
  return NextResponse.json({ message: "Inspection saved", ...result });
});
