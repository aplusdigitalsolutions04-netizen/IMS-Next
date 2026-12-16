import { NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, authorizeOrdersRequest, requireCompany, ApiError } from "@/lib/auth";
import { broadcastRealtimeEvent } from "@/lib/realtimeEvents";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { consumeNonSerializedBatch } from "@/lib/nonSerializedBatchHelpers";
import { ensureDraftReservationsTable } from "@/lib/draftReservationMigration";
import { recordOrderEvent } from "@/lib/orderEvents";

// Converts a Draft order into a real active order. Each draft order_item
// (which has no serialNumberGuid/modelGuid yet, just a quantity) is
// replaced either:
//   - for a serialized model: one order_item row per unit, each pinned to a
//     real, available serial (serials get marked Dispatched), or
//   - for a non-serialized model (stationery/consumables — models.isSerialized
//     = 0): a single order_item row carrying the quantity, with
//     models.stockQuantity decremented instead of touching the serials table.
// Either way the order moves from status 'Draft' to 'Pending' so it shows up
// as an active order.
export const POST = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  const { orderId } = await params;
  authorizeOrdersRequest(user, "POST", new URL(request.url).pathname, null);

  const body = await parseJsonBody(request);
  const { items } = body;
  const sendToBilling = body.sendToBilling === true; // "Confirm & Send to Billing"

  if (!Array.isArray(items) || items.length === 0) {
    throw new ApiError(400, "At least one item selection is required to confirm the order.");
  }

  const conn = await mysqlPool.getConnection();
  try {
    await conn.beginTransaction();

    const [orderRows] = await conn.query(
      "SELECT guid FROM orders WHERE guid = ? AND companyGuid = ? AND status = 'Draft' FOR UPDATE",
      [orderId, user.companyId]
    );
    if (!orderRows.length) {
      throw new ApiError(404, "Draft order not found.");
    }

    // Serials this same draft already reserved via "Save" (see
    // app/api/orders/draft/[orderId]/reservations/route.js) sit at
    // serialStatus='Reserved', not 'Available' — the per-item check below
    // needs to recognize those as pickable for THIS confirm (they're this
    // order's own reservation, not someone else's), while still rejecting
    // any other Reserved serial that isn't.
    await ensureDraftReservationsTable();
    const [ownReservationRows] = await conn.query(
      `SELECT r.serialGuid FROM order_draft_reservations r
       JOIN order_items oi ON r.draftItemGuid = oi.guid
       WHERE oi.orderGuid = ? AND r.companyGuid = ? AND r.serialGuid IS NOT NULL`,
      [orderId, user.companyId]
    );
    const ownReservedSerialGuids = new Set(ownReservationRows.map((r) => String(r.serialGuid)));
    const confirmedSerialGuids = new Set();

    for (const item of items) {
      const { draftItemGuid, modelGuid, serialGuids, nonSerialized, quantity: requestedQuantity, units: unitPicks } = item;
      if (!draftItemGuid || !modelGuid) {
        throw new ApiError(400, "Each item requires a model.");
      }
      if (!nonSerialized && (!Array.isArray(serialGuids) || serialGuids.length === 0)) {
        throw new ApiError(400, "Each serialized item requires at least one serial number.");
      }

      const [draftItemRows] = await conn.query(
        "SELECT sellingPrice, quantity, remarks, contractFilename, warranty, serialNumberGuid FROM order_items WHERE guid = ? AND orderGuid = ? AND companyGuid = ?",
        [draftItemGuid, orderId, user.companyId]
      );
      if (!draftItemRows.length) {
        throw new ApiError(404, `Draft item ${draftItemGuid} not found.`);
      }
      const draftItem = draftItemRows[0];

      if (nonSerialized) {
        // ConfirmDraftModal.jsx lets the user edit quantity for a
        // non-serialized item away from the draft's original — that edited
        // count is what actually got validated against available stock
        // client-side, so it's what must be booked here too. Falls back to
        // the draft's original quantity only if the request omitted it.
        const quantity = Number(requestedQuantity) > 0 ? Number(requestedQuantity) : (Number(draftItem.quantity) || 1);
        // The picker's `modelGuid` is an itemVariantId (the established
        // convention for Item-Master-only products, same as everywhere else
        // in the app — the legacy `models` table has been retired).
        const [variantRows] = await conn.query(
          "SELECT v.itemVariantId, i.isTrackable FROM inventoryitemvariant v JOIN inventoryitemmaster i ON v.itemId = i.itemId WHERE v.itemVariantId = ? AND v.isDeleted = 0",
          [modelGuid]
        );
        if (!variantRows.length) throw new ApiError(404, "Selected model not found.");
        if (variantRows[0].isTrackable) throw new ApiError(400, "Selected item is serialized — pick serial numbers for it instead.");

        const [stockResult] = await conn.query(
          "UPDATE inventoryvariantstock SET availablePCS = availablePCS - ? WHERE itemVariantId = ? AND availablePCS >= ?",
          [quantity, modelGuid, quantity]
        );
        if (stockResult.affectedRows === 0) {
          const [[stockRow]] = await conn.query("SELECT availablePCS FROM inventoryvariantstock WHERE itemVariantId = ?", [modelGuid]);
          throw new ApiError(400, stockRow ? `Not enough stock — only ${stockRow.availablePCS} available for this item.` : "Stock record not found for this item.");
        }
        await consumeNonSerializedBatch(conn, modelGuid, quantity);

        const newItemGuid = randomUUID();
        await conn.query(
          `INSERT INTO order_items
             (guid,companyGuid,orderGuid,modelGuid,itemVariantId,sellingPrice,quantity,contractFilename,remarks,warranty)
           VALUES (?,?,?,?,?,?,?,?,?,?)`,
          [newItemGuid, user.companyId, orderId, modelGuid, modelGuid, Number(draftItem.sellingPrice) || 0, quantity, draftItem.contractFilename || null, draftItem.remarks || null, draftItem.warranty || null]
        );

        await conn.query("DELETE FROM order_items WHERE guid = ? AND companyGuid = ?", [draftItemGuid, user.companyId]);
        continue;
      }

      // ConfirmDraftModal.jsx lets the user add/remove serial-number slots
      // for a serialized item, so how many units are actually being
      // dispatched is however many serials were picked — not the draft's
      // original quantity, which used to be enforced here and made the
      // Add/Remove Unit buttons unusable (any changed count was rejected).
      // order_items.sellingPrice is already a PER-UNIT price — it's written
      // straight from the contract's unitPrice at draft creation (see
      // app/api/orders/draft/route.js), never a total. Dividing it by
      // quantity again here treated it as a total and silently shrank the
      // real unit price by a factor of `quantity`.
      const perUnitPrice = Number(draftItem.sellingPrice) || 0;

      // `modelGuid` here may be a real legacy `models` row's guid — resolve it
      // to its migrated itemVariantId (same convention used elsewhere) since
      // inventorystockinserial only ever keys off itemVariantId.
      const resolveVariant = async (mg) => {
        const [mapped] = await conn.query(
          "SELECT itemVariantId FROM model_itemvariant_map WHERE modelGuid COLLATE utf8mb4_unicode_ci = ?",
          [mg]
        );
        return mapped[0]?.itemVariantId || mg;
      };
      const resolvedItemVariantId = await resolveVariant(modelGuid);
      // The units of one draft line can be different models (e.g. 2 printers of the same kind, one dw and one fdw).
      // The popup sends the model chosen for each unit; a serial is checked against ITS OWN unit's model.
      // Older callers send only the line's model, which then applies to every serial like before.
      const unitModelBySerial = new Map();
      if (Array.isArray(unitPicks)) {
        for (const u of unitPicks) {
          if (u && u.serialGuid && u.modelGuid) unitModelBySerial.set(String(u.serialGuid), String(u.modelGuid));
        }
      }

      // A serial can already be attached to this draft item directly (added
      // through the order's own edit, not this modal's "Save"). It sits at
      // 'Dispatched', so without this it was rejected as "not available" —
      // and its old item row is removed first so re-inserting the same
      // serial below can't collide with it.
      const ownAttachedSerial = draftItem.serialNumberGuid ? String(draftItem.serialNumberGuid).toLowerCase() : null;
      if (ownAttachedSerial) {
        await conn.query("DELETE FROM order_items WHERE guid = ? AND companyGuid = ?", [draftItemGuid, user.companyId]);
      }

      for (const serialGuid of serialGuids) {
        const [serialRows] = await conn.query(
          "SELECT serialStatus as status, serialNumber as value, itemVariantId FROM inventorystockinserial WHERE guid = ? AND companyGuid = ? FOR UPDATE",
          [serialGuid, user.companyId]
        );
        if (!serialRows.length) throw new ApiError(404, `Serial ${serialGuid} not found.`);
        const isOwnReservation = serialRows[0].status === "Reserved" && ownReservedSerialGuids.has(String(serialGuid));
        const isOwnAttached = !!ownAttachedSerial && String(serialGuid).toLowerCase() === ownAttachedSerial;
        if (serialRows[0].status !== "Available" && !isOwnReservation && !isOwnAttached) {
          throw new ApiError(400, `Serial ${serialRows[0].value} is not available.`);
        }
        const unitModel = unitModelBySerial.get(String(serialGuid));
        const expectedVariantId = unitModel ? await resolveVariant(unitModel) : resolvedItemVariantId;
        if (String(serialRows[0].itemVariantId) !== String(expectedVariantId)) {
          throw new ApiError(400, `Serial ${serialRows[0].value} does not belong to the selected model.`);
        }

        await conn.query("UPDATE inventorystockinserial SET serialStatus = 'Dispatched' WHERE guid = ? AND companyGuid = ?", [serialGuid, user.companyId]);
        confirmedSerialGuids.add(String(serialGuid));

        const newItemGuid = randomUUID();
        await conn.query(
          `INSERT INTO order_items
             (guid,companyGuid,orderGuid,serialNumberGuid,modelGuid,itemVariantId,sellingPrice,contractFilename,remarks,warranty)
           VALUES (?,?,?,?,?,?,?,?,?,?)`,
          [newItemGuid, user.companyId, orderId, serialGuid, unitModel || modelGuid, serialRows[0].itemVariantId, perUnitPrice, draftItem.contractFilename || null, draftItem.remarks || null, draftItem.warranty || null]
        );

        await conn.query(
          `INSERT INTO serialmovements
             (guid,companyGuid,serialNumberGuid,serialValue,dispatchGuid,actionType,status,createdBy,notes,createdAt)
           VALUES (?,?,?,?,?,?,?,?,?,NOW())`,
          [randomUUID(), user.companyId, serialGuid, serialRows[0].value, newItemGuid, "Dispatched", "Dispatched", user.username || "System", `Assigned from draft order #${orderId}`]
        );
      }

      // The serial that was attached to this draft item was swapped out for a
      // different one — put it back in stock instead of leaving it stuck at
      // 'Dispatched' with no order item pointing at it.
      if (ownAttachedSerial && !serialGuids.some((g) => String(g).toLowerCase() === ownAttachedSerial)) {
        await conn.query(
          "UPDATE inventorystockinserial SET serialStatus = 'Available' WHERE LOWER(guid) = ? AND companyGuid = ?",
          [ownAttachedSerial, user.companyId]
        );
      }

      await conn.query("DELETE FROM order_items WHERE guid = ? AND companyGuid = ?", [draftItemGuid, user.companyId]);
    }

    // Any of this draft's own reservations that didn't end up part of this
    // confirm (a unit removed, or swapped for a different serial, since the
    // last "Save") are still sitting at serialStatus='Reserved' — release
    // those back to Available rather than leaving them stuck forever, then
    // drop the now-irrelevant reservation rows (their draftItemGuid rows
    // were just deleted above anyway).
    for (const serialGuid of ownReservedSerialGuids) {
      if (confirmedSerialGuids.has(serialGuid)) continue;
      await conn.query(
        "UPDATE inventorystockinserial SET serialStatus = 'Available' WHERE guid = ? AND companyGuid = ? AND serialStatus = 'Reserved'",
        [serialGuid, user.companyId]
      );
    }
    const draftItemGuids = items.map((i) => i.draftItemGuid).filter(Boolean);
    if (draftItemGuids.length > 0) {
      await conn.query(
        `DELETE FROM order_draft_reservations WHERE companyGuid = ? AND draftItemGuid IN (${draftItemGuids.map(() => "?").join(",")})`,
        [user.companyId, ...draftItemGuids]
      );
    }

    // 'Order Confirmed' — not 'Pending' — is the status every other order
    // creation path uses (see NewDispatch.jsx's initial status) and the one
    // OrderTracking's "Send for Billing" button checks for
    // (components/orderTracking/OrderTracking.jsx). Using a different string
    // here meant a confirmed draft order could never show that button.
    await conn.query(
      "UPDATE orders SET status = ?, dispatchedBy = ?, dispatchDate = NOW() WHERE guid = ? AND companyGuid = ?",
      [sendToBilling ? "Send for Billing" : "Order Confirmed", user.username || "System", orderId, user.companyId]
    );

    await conn.commit();
    recordOrderEvent({ companyGuid: user.companyId, orderGuid: orderId, actor: user.username || "System", type: "order_confirmed", title: "Draft confirmed", detail: sendToBilling ? "Order confirmed and sent to Billing" : "Order moved to active orders" });
    broadcastRealtimeEvent(user.companyId, "orders");
    return NextResponse.json({ message: sendToBilling ? "Order confirmed and sent to Billing." : "Order confirmed and moved to active orders." }, { status: 200 });
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
});
