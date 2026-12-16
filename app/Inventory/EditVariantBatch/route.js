import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireAuth, requireCompany, requireEditPermission, ApiError } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { logStock } from "@/lib/auditTrail";
import { ensureNonSerializedBatchVendorColumn } from "@/lib/nonSerializedBatchMigration";

// Edits a batch that was added from Item Master (Add Stock): its quantity, purchase rate, godown and vendor.
// - A batch that came in through a Stock In is edited in Stock In, not here.
// - The quantity cannot go below what has already been taken out of the batch.
// - The variant's totals follow: available stock moves by the change, and the average / last purchase rate are worked out again
//   from the batches that still hold stock.
// Same permission as Add Stock (allow_add_nonserialized_stock).
export const POST = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireAuth(user);
  requireCompany(user);
  requireEditPermission(user, "allow_add_nonserialized_stock");
  await ensureNonSerializedBatchVendorColumn();

  const { batchGuid, qty, purchaseRate, godownGuid, vendorId } = await parseJsonBody(request);
  // godownGuid / vendorId: left out = unchanged, "" or null = cleared, a value = changed to it.
  const godownGiven = godownGuid !== undefined;
  const vendorGiven = vendorId !== undefined;
  const wantGodown = godownGiven ? (godownGuid || null) : undefined;
  const wantVendor = vendorGiven ? (vendorId || null) : undefined;
  const newQty = Math.floor(Number(qty));
  const newRate = Number(purchaseRate);
  if (!batchGuid) throw new ApiError(400, "batchGuid is required.");
  if (!Number.isFinite(newQty) || newQty < 1) throw new ApiError(400, "Quantity must be 1 or more.");
  if (!Number.isFinite(newRate) || newRate < 0) throw new ApiError(400, "Purchase rate must be 0 or more.");

  const conn = await mysqlPool.getConnection();
  try {
    await conn.beginTransaction();

    const [[batch]] = await conn.query(
      "SELECT guid, itemVariantId, godownGuid, vendorId, stockInDetailId, qtyReceived, qtyRemaining, purchaseRate FROM inventorynonserializedbatch WHERE guid = ? AND companyGuid = ? FOR UPDATE",
      [batchGuid, user.companyId]
    );
    if (!batch) throw new ApiError(404, "Batch not found.");
    if (batch.stockInDetailId) throw new ApiError(400, "This stock came in through a Stock In. Edit it there.");

    if (wantGodown) {
      const [g] = await conn.query("SELECT guid FROM godowns WHERE guid = ? AND companyGuid = ? AND isDeleted = 0", [wantGodown, user.companyId]);
      if (!g.length) throw new ApiError(400, "That godown was not found.");
    }
    if (wantVendor) {
      const [v] = await conn.query("SELECT vendorId FROM inventoryvendor WHERE vendorId = ? AND companyGuid = ? AND isDeleted = 0", [wantVendor, user.companyId]);
      if (!v.length) throw new ApiError(400, "That vendor was not found.");
    }

    const used = batch.qtyReceived - batch.qtyRemaining;
    if (newQty < used) throw new ApiError(400, `${used} of this batch are already used, so the quantity cannot be less than ${used}.`);
    const delta = newQty - batch.qtyReceived;

    if (delta !== 0) {
      const [[stock]] = await conn.query("SELECT availablePCS FROM inventoryvariantstock WHERE itemVariantId = ? FOR UPDATE", [batch.itemVariantId]);
      if (!stock || Number(stock.availablePCS) + delta < 0) throw new ApiError(400, "That would take the variant's stock below zero.");
      await conn.query("UPDATE inventoryvariantstock SET availablePCS = availablePCS + ?, lastUpdatedOn = NOW() WHERE itemVariantId = ?", [delta, batch.itemVariantId]);
      if (batch.godownGuid) {
        await conn.query("UPDATE inventorygodownstock SET availablePCS = GREATEST(availablePCS + ?, 0) WHERE itemVariantId = ? AND godownGuid = ?", [delta, batch.itemVariantId, batch.godownGuid]);
      }
    }

    await conn.query(
      "UPDATE inventorynonserializedbatch SET qtyReceived = ?, qtyRemaining = qtyRemaining + ?, purchaseRate = ? WHERE guid = ?",
      [newQty, delta, newRate, batchGuid]
    );

    // Godown changed: what this batch still holds moves from the old godown's stock to the new one's.
    const oldGodown = batch.godownGuid || null;
    const godownChanged = godownGiven && (wantGodown || null) !== oldGodown;
    if (godownChanged) {
      const holding = Number(batch.qtyRemaining) + delta;
      if (holding > 0) {
        if (oldGodown) {
          await conn.query("UPDATE inventorygodownstock SET availablePCS = GREATEST(availablePCS - ?, 0) WHERE itemVariantId = ? AND godownGuid = ?", [holding, batch.itemVariantId, oldGodown]);
        }
        if (wantGodown) {
          await conn.query(
            `INSERT INTO inventorygodownstock (itemVariantId, godownGuid, availablePCS) VALUES (?, ?, ?)
             ON DUPLICATE KEY UPDATE availablePCS = availablePCS + VALUES(availablePCS)`,
            [batch.itemVariantId, wantGodown, holding]
          );
        }
      }
      await conn.query("UPDATE inventorynonserializedbatch SET godownGuid = ? WHERE guid = ?", [wantGodown, batchGuid]);
    }
    const vendorChanged = vendorGiven && (wantVendor || null) !== (batch.vendorId || null);
    if (vendorChanged) {
      await conn.query("UPDATE inventorynonserializedbatch SET vendorId = ? WHERE guid = ?", [wantVendor, batchGuid]);
    }

    // average of the batches that still hold stock, and the newest batch's rate as the last one
    const [[agg]] = await conn.query(
      "SELECT COALESCE(SUM(qtyRemaining), 0) AS q, COALESCE(SUM(qtyRemaining * purchaseRate), 0) AS v FROM inventorynonserializedbatch WHERE itemVariantId = ? AND qtyRemaining > 0",
      [batch.itemVariantId]
    );
    const [[newest]] = await conn.query(
      "SELECT purchaseRate FROM inventorynonserializedbatch WHERE itemVariantId = ? ORDER BY createdAt DESC LIMIT 1",
      [batch.itemVariantId]
    );
    if (Number(agg.q) > 0) {
      await conn.query("UPDATE inventoryvariantstock SET avgPurchaseRate = ? WHERE itemVariantId = ?", [Number(agg.v) / Number(agg.q), batch.itemVariantId]);
    }
    if (newest) {
      await conn.query("UPDATE inventoryvariantstock SET lastPurchaseRate = ? WHERE itemVariantId = ?", [newest.purchaseRate, batch.itemVariantId]);
      await conn.query("UPDATE inventoryitemvariant SET purchasePrice = ? WHERE itemVariantId = ?", [newest.purchaseRate, batch.itemVariantId]);
    }

    await conn.commit();
    await logStock(request, user, {
      action: "Stock batch edited", itemVariantId: batch.itemVariantId, summary: `Batch quantity ${batch.qtyReceived} -> ${newQty}, rate ${batch.purchaseRate ?? ""} -> ${newRate}`,
      changes: [
        ...(newQty !== Number(batch.qtyReceived) ? [{ field: "quantity", oldValue: String(batch.qtyReceived), newValue: String(newQty) }] : []),
        ...(Number(batch.purchaseRate) !== newRate ? [{ field: "purchase rate", oldValue: String(batch.purchaseRate ?? ""), newValue: String(newRate) }] : []),
        ...(godownChanged ? [{ field: "godown", oldValue: String(oldGodown ?? ""), newValue: String(wantGodown ?? "") }] : []),
        ...(vendorChanged ? [{ field: "vendor", oldValue: String(batch.vendorId ?? ""), newValue: String(wantVendor ?? "") }] : []),
      ],
    });
    return NextResponse.json({ message: "Success" });
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
});
