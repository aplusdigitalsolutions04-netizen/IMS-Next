import { NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireCompany, requirePermission, authorizeMasterWrite, authorizeMasterDelete, ApiError } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { ensureEcomOrderTables, ensureEcomStockOutTables } from "@/lib/ecomMigration";
import { withTx, audit } from "@/lib/ecom/service";
import { normalizeKey } from "@/lib/ecom/parse";
import { softDeleteOrder } from "@/lib/ecom/softDelete";
import { mapEcomErrors, authorizeOrderDelete } from "@/lib/ecomHelpers";

export const GET = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requirePermission(user, "ecomShipments", "You do not have permission to view e-commerce orders.");
  await ensureEcomOrderTables();
  const { id } = await params;

  const [[order]] = await mysqlPool.query("SELECT * FROM ecom_orders WHERE guid = ? AND companyGuid = ?", [id, user.companyId]);
  if (!order) throw new ApiError(404, "Order not found.");

  const [items] = await mysqlPool.query(
    `SELECT i.guid, i.description, i.asin, i.quantity, i.unitPrice, i.netAmount, i.taxAmount, i.totalAmount, i.skuGuid,
            s.sku, s.itemVariantId, v.variantName, im.itemName
     FROM ecom_order_items i
     LEFT JOIN ecom_sku_master s ON s.guid = i.skuGuid
     LEFT JOIN inventoryitemvariant v ON v.itemVariantId = s.itemVariantId AND v.companyGuid = i.companyGuid
     LEFT JOIN inventoryitemmaster im ON im.itemId = v.itemId AND im.companyGuid = i.companyGuid
     WHERE i.orderGuid = ? ORDER BY i.guid`,
    [id]
  );
  const [files] = await mysqlPool.query(
    `SELECT u.guid, u.originalName, fo.pageNo, (u.fileStatus = 'active' AND NOW() < u.expiresAt) AS available,
            GREATEST(0, TIMESTAMPDIFF(SECOND, NOW(), u.expiresAt)) AS remainingSeconds
     FROM ecom_file_orders fo JOIN ecom_uploads u ON u.guid = fo.uploadGuid
     WHERE fo.orderGuid = ? AND u.companyGuid = ? ORDER BY u.uploadedAt DESC, fo.pageNo`,
    [id, user.companyId]
  );
  const [history] = await mysqlPool.query(
    "SELECT action, oldValue, newValue, actedBy, actedAt FROM ecom_audit WHERE orderGuid = ? AND companyGuid = ? ORDER BY actedAt DESC, id DESC LIMIT 100",
    [id, user.companyId]
  );
  return NextResponse.json({ order, items: items.map((i) => ({ ...i, linked: !!i.itemVariantId })), files, history });
});

// Edit an order's details and link an item's SKU. Orders can be edited freely until they are
// stocked out (that step, and the 48-hour correction window that follows it, come in a later phase).
export const PATCH = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  authorizeMasterWrite(user, "ecomShipments", { isCreate: false, denyMessage: "You do not have permission to edit e-commerce orders." });
  await ensureEcomStockOutTables();
  const { id } = await params;
  const body = await parseJsonBody(request);
  const actor = user.username || user.fullName || "user";
  const companyGuid = user.companyId;

  await withTx(async (conn) => {
    const [[cur]] = await conn.query("SELECT * FROM ecom_orders WHERE guid = ? AND companyGuid = ? FOR UPDATE", [id, companyGuid]);
    if (!cur) throw new ApiError(404, "Order not found.");
    if (cur.deletedAt) throw new ApiError(409, "This order is deleted. Restore it to edit it.");
    if (cur.stockOutId) throw new ApiError(409, "This order is already stocked out. Its Sent product is corrected from the Stock Out screen.");

    const fields = {
      orderId: body.orderId,
      awb: body.awb && String(body.awb).trim().toUpperCase(),
      dispatchDate: body.dispatchDate,
      customerName: body.customerName,
    };
    for (const [k, v] of Object.entries(fields)) {
      if (v === undefined) continue;
      const nv = v === "" || v === null ? null : String(v).trim();
      if (String(nv ?? "") === String(cur[k] instanceof Date ? cur[k].toISOString().slice(0, 10) : cur[k] ?? "")) continue;
      if (k === "awb" && nv) {
        const [[dup]] = await conn.query("SELECT guid FROM ecom_orders WHERE companyGuid = ? AND awb = ? AND guid <> ?", [companyGuid, nv, id]);
        if (dup) throw new ApiError(409, "Another order already uses this AWB.");
      }
      await conn.query(`UPDATE ecom_orders SET ${k} = ? WHERE guid = ?`, [nv, id]);
      await audit(conn, { companyGuid, orderGuid: id, entity: "order", entityId: id, action: `edit_${k}`, oldValue: cur[k] == null ? null : String(cur[k]), newValue: nv, by: actor });
    }

    if (body.addItem) {
      const description = String(body.addItem.description || "").trim();
      if (!description) throw new ApiError(400, "Enter the product name.");
      const qty = Number(body.addItem.quantity ?? 1);
      if (!Number.isInteger(qty) || qty < 1 || qty > 10000) throw new ApiError(400, "Quantity must be a whole number between 1 and 10000.");
      const matchKey = normalizeKey(description);
      // A title seen before already knows its SKU.
      const [[known]] = await conn.query("SELECT skuGuid FROM ecom_sku_mappings WHERE companyGuid = ? AND matchKey = ?", [companyGuid, matchKey]);
      const itemGuid = randomUUID();
      await conn.query(
        "INSERT INTO ecom_order_items (guid, companyGuid, orderGuid, description, matchKey, skuGuid, quantity) VALUES (?,?,?,?,?,?,?)",
        [itemGuid, companyGuid, id, description.slice(0, 1000), matchKey, known?.skuGuid || null, qty]
      );
      await audit(conn, { companyGuid, orderGuid: id, entity: "item", entityId: itemGuid, action: "item_added", newValue: description.slice(0, 200), details: { quantity: qty, byHand: true }, by: actor });
    }

    if (body.item) {
      const it = body.item;
      const [[item]] = await conn.query("SELECT * FROM ecom_order_items WHERE guid = ? AND orderGuid = ? FOR UPDATE", [it.guid, id]);
      if (!item) throw new ApiError(404, "Item not found.");

      if (it.quantity !== undefined) {
        const q = Number(it.quantity);
        if (!Number.isInteger(q) || q < 1 || q > 10000) throw new ApiError(400, "Quantity must be a whole number between 1 and 10000.");
        if (q !== item.quantity) {
          await conn.query("UPDATE ecom_order_items SET quantity = ? WHERE guid = ?", [q, item.guid]);
          await audit(conn, { companyGuid, orderGuid: id, entity: "item", entityId: item.guid, action: "quantity_adjusted", oldValue: String(item.quantity), newValue: String(q), by: actor });
        }
      }
      if (it.description !== undefined && String(it.description).trim() && it.description !== item.description) {
        await conn.query("UPDATE ecom_order_items SET description = ?, matchKey = ? WHERE guid = ?", [String(it.description).trim(), normalizeKey(it.description), item.guid]);
        await audit(conn, { companyGuid, orderGuid: id, entity: "item", entityId: item.guid, action: "edit_description", oldValue: item.description, newValue: it.description, by: actor });
      }
      if (it.skuGuid !== undefined) {
        // Map the product to a SKU once; every other still-unmapped item with the same title gets it too, and later reads reuse it.
        const [[sku]] = await conn.query("SELECT guid, sku FROM ecom_sku_master WHERE guid = ? AND companyGuid = ? AND deletedAt IS NULL", [it.skuGuid, companyGuid]);
        if (!sku) throw new ApiError(404, "SKU not found.");
        await conn.query(
          `INSERT INTO ecom_sku_mappings (guid, companyGuid, matchKey, sampleDescription, skuGuid, createdBy) VALUES (?,?,?,?,?,?)
           ON DUPLICATE KEY UPDATE skuGuid = VALUES(skuGuid)`,
          [randomUUID(), companyGuid, item.matchKey, item.description, sku.guid, actor]
        );
        const [upd] = await conn.query(
          "UPDATE ecom_order_items SET skuGuid = ? WHERE companyGuid = ? AND matchKey = ? AND (skuGuid IS NULL OR guid = ?)",
          [sku.guid, companyGuid, item.matchKey, item.guid]
        );
        await audit(conn, { companyGuid, orderGuid: id, entity: "item", entityId: item.guid, action: "sku_mapped", oldValue: item.skuGuid, newValue: sku.sku, details: { alsoApplied: upd.affectedRows - 1 }, by: actor });
      }
    }

    // Needs review until the order has an Order ID, an AWB and at least one product.
    await conn.query(
      `UPDATE ecom_orders SET needsReview = IF(orderId IS NOT NULL AND orderId <> '' AND awb IS NOT NULL AND awb <> ''
         AND EXISTS (SELECT 1 FROM ecom_order_items i WHERE i.orderGuid = ecom_orders.guid), 0, 1) WHERE guid = ?`,
      [id]
    );
  });
  return NextResponse.json({ message: "Order updated" });
});

// Soft delete: the order is hidden, not removed (restore from the Deleted view). A stocked-out order has its stock
// put back first. Blocked while a return is registered for it. Its documents and history are kept.
export const DELETE = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  authorizeOrderDelete(user);
  const { id } = await params;
  const out = await mapEcomErrors(() => softDeleteOrder({ companyGuid: user.companyId, orderGuid: id, actor: user.username || user.fullName || "user" }));
  return NextResponse.json({ message: out.wasStockedOut ? "Order deleted and its stock put back" : "Order deleted", ...out });
});
