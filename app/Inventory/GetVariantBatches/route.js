import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireAuth, requireCompany } from "@/lib/auth";
import { authorizeInventory } from "@/lib/inventoryAuth";
import { withErrorHandling } from "@/lib/apiResponse";
import { ensureNonSerializedBatchVendorColumn } from "@/lib/nonSerializedBatchMigration";

// Price batches of a non-serialized variant. By default only the batches that still have stock (Current Stock uses that).
// ?all=1 lists every batch, used up or not, newest first, with its vendor and whether it was added from Item Master
// (stockInDetailId empty: it can be edited there) or came in through a Stock In (edited in Stock In).
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  authorizeInventory(user, "GET");
  requireAuth(user);
  requireCompany(user);
  await ensureNonSerializedBatchVendorColumn();

  const { searchParams } = new URL(request.url);
  const itemVariantId = searchParams.get("itemVariantId");
  const all = searchParams.get("all") === "1";
  if (!itemVariantId) {
    return NextResponse.json({ message: "itemVariantId is required" }, { status: 400 });
  }

  const [rows] = await mysqlPool.query(
    `SELECT b.guid, b.purchaseRate, b.qtyReceived, b.qtyRemaining, b.createdAt, b.stockInDetailId, b.godownGuid, b.vendorId, g.godownName, vd.vendorFirmName AS vendorName
     FROM inventorynonserializedbatch b
     LEFT JOIN godowns g ON b.godownGuid = g.guid
     LEFT JOIN inventoryvendor vd ON b.vendorId = vd.vendorId
     WHERE b.itemVariantId = ? AND b.companyGuid = ? ${all ? "" : "AND b.qtyRemaining > 0"}
     ORDER BY b.createdAt ${all ? "DESC" : "ASC"}`,
    [itemVariantId, user.companyId]
  );

  return NextResponse.json({ data: rows, total: rows.length, message: "Success" });
});
