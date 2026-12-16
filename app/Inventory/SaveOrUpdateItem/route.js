import { NextResponse } from "next/server";
import { v4 as uuidv4 } from "uuid";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireAuth, requireCompany, authorizeMasterWrite } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { ApiError } from "@/lib/auth";
import { ensureGstColumn, parseGst, gstForHsn, fillGstForHsn } from "@/lib/itemGst";

export const POST = withErrorHandling(async (request) => {
  const body = await parseJsonBody(request);
  const user = await authenticateRequest(request);
  requireAuth(user);
  requireCompany(user);

  const { ItemId, CategoryId, BrandId, ItemName, ItemCode, HsnCode, HSNCode, UnitId, IsTrackable, UseSerialTab, GstRate } = body;
  const finalHsnCode = HsnCode || HSNCode || "";
  let finalItemId = ItemId;
  const isCreate = !(ItemId && ItemId !== "0" && ItemId !== "");
  authorizeMasterWrite(user, "item", { isCreate });
  await ensureGstColumn();
  let gst;
  try { gst = parseGst(GstRate); } catch (err) { throw new ApiError(400, err.message); }
  // No GST typed, but other items with this HSN code already have one: this item takes it (a new item with a known HSN needs no typing)
  let gstFromHsn = false;
  if (gst === null && finalHsnCode) {
    const known = await gstForHsn(user.companyId, finalHsnCode);
    if (known.gstRate !== null) { gst = known.gstRate; gstFromHsn = true; }
  }
  if (ItemId && ItemId !== "0" && ItemId !== "") {
    await mysqlPool.execute(
      "UPDATE inventoryitemmaster SET categoryId=?, brandId=?, itemName=?, itemCode=?, hsnCode=?, gstRate=?, unitId=?, isTrackable=?, useSerialTab=? WHERE itemId=? AND companyGuid=?",
      [CategoryId, BrandId, ItemName, ItemCode, finalHsnCode, gst, UnitId, IsTrackable ? 1 : 0, UseSerialTab ? 1 : 0, ItemId, user.companyId]
    );
  } else {
    finalItemId = uuidv4();
    await mysqlPool.execute(
      "INSERT INTO inventoryitemmaster (itemId, companyGuid, categoryId, brandId, itemName, itemCode, hsnCode, gstRate, unitId, isTrackable, useSerialTab) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
      [finalItemId, user.companyId, CategoryId, BrandId, ItemName, ItemCode, finalHsnCode, gst, UnitId, IsTrackable ? 1 : 0, UseSerialTab ? 1 : 0]
    );
  }
  // The GST of this item also goes to the other items with the same HSN code that have none yet
  const gstFilled = gst !== null && finalHsnCode ? await fillGstForHsn(user.companyId, finalHsnCode, gst, finalItemId) : 0;
  return NextResponse.json({ message: "Success", itemId: finalItemId, gstRate: gst, gstFromHsn, gstFilled });
});
