import { NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, authorizeOrdersRequest, requireAuth, requireCompany, ApiError } from "@/lib/auth";
import { mapDispatchRow, recordSerialMovement } from "@/lib/helpers";
import { ORDER_SELECT } from "@/lib/ordersQuery";
import { ensureInstallationExtras } from "@/lib/installationExtras";
import { ensureOrderRemarksColumns } from "@/lib/orderRemarks";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { recordOrderEvent } from "@/lib/orderEvents";
import { ensureCarePackColumn, ensureCarePackPriceColumn } from "@/lib/carePackMigration";
import { consumeNonSerializedBatch } from "@/lib/nonSerializedBatchHelpers";

export const POST = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  requireAuth(user);
  requireCompany(user);
  authorizeOrdersRequest(user, "POST", new URL(request.url).pathname, null);
  await ensureCarePackColumn();
  await ensureCarePackPriceColumn();
  const { id: orderGuid } = await params;

  const body = await parseJsonBody(request);
  const { newSerialId, sellingPrice, warranty, addedBy } = body;
  // Non-serialized items can come as one (itemVariantId + quantity) or as a list (items: [{itemVariantId, quantity, sellingPrice}]).
  const plainItems = Array.isArray(body.items) && body.items.length
    ? body.items
    : (body.itemVariantId ? [{ itemVariantId: body.itemVariantId, quantity: body.quantity, sellingPrice }] : []);
  if (!newSerialId && plainItems.length === 0) throw new ApiError(400, "newSerialId or itemVariantId is required");
  if (plainItems.length > 50) throw new ApiError(400, "Add at most 50 items at a time");

  const [orderRows] = await mysqlPool.query("SELECT guid, platform, customerName FROM orders WHERE guid=? AND isDeleted=0 AND companyGuid=?", [orderGuid, user.companyId]);
  if (!orderRows.length) throw new ApiError(404, "Order not found");
  const order = orderRows[0];

  // Non-serialized items (stationery / consumables): no serial to pin, so each is added as one row carrying a quantity,
  // and the stock goes down by that quantity (a combo item takes its parts) - the same way a new order books it,
  // and the order's own edit later gives it back when the quantity is lowered. All items go in ONE transaction:
  // if any one fails (not enough stock, ...), none of them is added and no stock is taken.
  if (!newSerialId) {
    const c = await mysqlPool.getConnection();
    const added = [];
    try {
      await c.beginTransaction();
      for (const it of plainItems) {
        const quantity = Math.floor(Number(it.quantity));
        const price = Number(it.sellingPrice) || 0;
        if (!it.itemVariantId) throw new ApiError(400, "Each item needs a model");
        if (!(quantity > 0)) throw new ApiError(400, "Quantity must be 1 or more");
        if (price < 0) throw new ApiError(400, "Selling price cannot be negative");
        const [variantRows] = await c.query(
          "SELECT v.itemVariantId, v.variantName, i.itemName, i.isTrackable FROM inventoryitemvariant v JOIN inventoryitemmaster i ON v.itemId = i.itemId WHERE v.itemVariantId = ? AND v.isDeleted = 0",
          [it.itemVariantId]
        );
        if (!variantRows.length) throw new ApiError(404, "Item not found");
        const label = `${variantRows[0].itemName} \u2014 ${variantRows[0].variantName}`;
        if (variantRows[0].isTrackable) throw new ApiError(400, `${variantRows[0].variantName} has serial numbers - add it with Add Serial`);

        const [combo] = await c.query("SELECT childVariantId, quantity FROM inventorycombomapping WHERE parentVariantId = ? AND isDeleted = 0", [it.itemVariantId]);
        const targets = combo.length > 0
          ? combo.map((x) => ({ id: x.childVariantId, qty: x.quantity * quantity }))
          : [{ id: it.itemVariantId, qty: quantity }];
        for (const t of targets) {
          const [r] = await c.query(
            "UPDATE inventoryvariantstock SET availablePCS = availablePCS - ? WHERE itemVariantId = ? AND availablePCS >= ?",
            [t.qty, t.id, t.qty]
          );
          if (r.affectedRows === 0) {
            const [[st]] = await c.query("SELECT availablePCS FROM inventoryvariantstock WHERE itemVariantId = ?", [t.id]);
            throw new ApiError(400, st ? `Not enough stock for ${variantRows[0].variantName} - only ${st.availablePCS} available` : `Stock record not found for ${variantRows[0].variantName}`);
          }
          await consumeNonSerializedBatch(c, t.id, t.qty);
        }
        const itemGuid = randomUUID();
        await c.query(
          `INSERT INTO order_items (guid,companyGuid,orderGuid,itemVariantId,sellingPrice,quantity,warranty,remarks)
           VALUES (?,?,?,?,?,?,?,?)`,
          [itemGuid, user.companyId, orderGuid, it.itemVariantId, price, quantity, warranty || null, label]
        );
        added.push({ itemGuid, label, quantity, price });
      }
      await c.commit();
    } catch (e) {
      await c.rollback();
      throw e;
    } finally {
      c.release();
    }
    const out = [];
    for (const a of added) {
      recordOrderEvent({ companyGuid: user.companyId, orderGuid, actor: addedBy || user.username || user.fullName, type: "order_edited", title: "Item added to the order", detail: `${a.label} x ${a.quantity}${a.price ? ` \u00b7 \u20b9${a.price}` : ""}` });
      await ensureInstallationExtras();
      await ensureOrderRemarksColumns();
      const [row] = await mysqlPool.query(ORDER_SELECT + " WHERE oi.guid=? AND oi.companyGuid=?", [...Array(8).fill(user.companyId), a.itemGuid, user.companyId]);
      if (row[0]) out.push(mapDispatchRow(row[0]));
    }
    return NextResponse.json({ message: out.length > 1 ? `${out.length} items added to order` : "Item added to order", item: out[0], items: out }, { status: 201 });
  }

  const newItemGuid = randomUUID();

  const conn = await mysqlPool.getConnection();
  let serRow;
  try {
    await conn.beginTransaction();

    // Locked + checked inside the transaction (not before it) so two
    // concurrent requests for the same serial can't both read "Available"
    // and both proceed — the second request blocks on FOR UPDATE until the
    // first commits, then sees the already-Dispatched status.
    const [serRows] = await conn.query(
      "SELECT *, serialStatus as status, serialNumber as value FROM inventorystockinserial WHERE guid=? AND isDeleted=0 AND companyGuid=? FOR UPDATE",
      [newSerialId, user.companyId]
    );
    if (!serRows.length) throw new ApiError(404, "Serial not found");
    if (serRows[0].status !== "Available") throw new ApiError(400, "Selected serial is not Available");
    serRow = serRows[0];

    await conn.query(
      `INSERT INTO order_items (guid,companyGuid,orderGuid,serialNumberGuid,modelGuid,itemVariantId,sellingPrice,warranty)
       VALUES (?,?,?,?,?,?,?,?)`,
      [newItemGuid, user.companyId, orderGuid, newSerialId, serRow.itemVariantId, serRow.itemVariantId, sellingPrice || 0, warranty || null]
    );
    // Belt-and-suspenders: even with the row locked above, the guard here
    // means this can never flip a serial that isn't Available, regardless
    // of how this query is reached in the future.
    const [updateResult] = await conn.query(
      "UPDATE inventorystockinserial SET serialStatus='Dispatched' WHERE guid=? AND companyGuid=? AND serialStatus='Available'",
      [newSerialId, user.companyId]
    );
    if (updateResult.affectedRows === 0) throw new ApiError(400, "Selected serial is not Available");

    await conn.commit();
  } catch (txErr) {
    await conn.rollback();
    throw txErr;
  } finally {
    conn.release();
  }

  await recordSerialMovement(mysqlPool, {
    companyGuid: user.companyId,
    serialNumberGuid: newSerialId,
    serialValue: serRow.value,
    dispatchGuid: newItemGuid,
    actionType: "Dispatched",
    status: "Dispatched",
    reason: "Added to existing order",
    firmName: order.platform,
    customerName: order.customerName || "",
    createdBy: addedBy || "System",
  });

  recordOrderEvent({ companyGuid: user.companyId, orderGuid, actor: addedBy || user.username || user.fullName, type: "order_edited", title: "Item added to the order", detail: `Serial ${serRow.value}${sellingPrice ? ` · ₹${sellingPrice}` : ""}` });

  const [newRow] = await mysqlPool.query(
    ORDER_SELECT + " WHERE oi.guid=? AND oi.companyGuid=?",
    [...Array(8).fill(user.companyId), newItemGuid, user.companyId]
  );
  return NextResponse.json({ message: "Serial added to order", item: mapDispatchRow(newRow[0]) }, { status: 201 });
});
