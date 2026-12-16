import { mysqlPool } from "@/lib/db";
import { ensureEcomReturnTables } from "@/lib/ecomMigration";
import { reverseStockOut, prepareStockOut } from "@/lib/stockOutPosting";
import { withTx, audit } from "./service";
import { EcomInputError } from "./stockOut";

// Soft delete for the E-commerce screens: a deleted row is only hidden (deletedAt set), never removed, so it can
// be restored and its history stays. Lists hide deleted rows unless they are asked for the "Deleted" view.
//
//  order  - a stocked-out order is reversed first (stock, batches and serials go back), then hidden. It comes
//           back as a normal order that has not been stocked out. Blocked while a (non-deleted) return exists.
//  upload - hides the file entry and the orders read from it that were not stocked out. Orders already stocked
//           out stay (they are real dispatches); the answer says how many.
//  return - blocked once goods were received against it (their stock movements already happened).
//  sku / reason - hidden from lists and pickers; orders and history that already use them keep showing them.

const bad = (m, status = 409) => new EcomInputError(m, status);

/** Hide an order. `via` is the upload guid when the deletion comes from deleting that upload. */
export async function softDeleteOrder({ companyGuid, orderGuid, actor, via = null }) {
  await ensureEcomReturnTables();
  await prepareStockOut(); // DDL must run before the transaction

  return withTx(async (conn) => {
    const [[order]] = await conn.query("SELECT * FROM ecom_orders WHERE guid = ? AND companyGuid = ? FOR UPDATE", [orderGuid, companyGuid]);
    if (!order) throw bad("Order not found.", 404);
    if (order.deletedAt) throw bad("This order is already deleted.");
    const [[{ returns }]] = await conn.query("SELECT COUNT(*) AS returns FROM ecom_returns WHERE orderGuid = ? AND deletedAt IS NULL", [orderGuid]);
    if (returns > 0) throw bad("A return is registered for this order. Delete the return first.");

    const wasStockedOut = !!order.stockOutId;
    if (wasStockedOut) {
      try {
        await reverseStockOut(conn, { companyGuid, stockOutId: order.stockOutId, actor, note: `Stock Out ${order.stockOutId} reversed because the e-commerce order was deleted` });
      } catch (e) {
        throw bad(e.message);
      }
      await conn.query("UPDATE ecom_orders SET stockOutId = NULL, stockedOutAt = NULL, stockedOutBy = NULL, editUntil = NULL WHERE guid = ?", [orderGuid]);
      // What was sent is cleared with the stock out; the history keeps the record of it.
      await conn.query(
        `UPDATE ecom_order_items SET sentVariantId = NULL, sentQty = NULL, reasonGuid = NULL, remark = NULL, changedBy = NULL, changedAt = NULL,
                stockOutDetailId = NULL, sentSerials = NULL WHERE orderGuid = ?`,
        [orderGuid]
      );
    }
    await conn.query("UPDATE ecom_orders SET deletedAt = NOW(), deletedBy = ?, deletedVia = ? WHERE guid = ?", [actor, via, orderGuid]);
    await audit(conn, { companyGuid, orderGuid, entity: "order", entityId: orderGuid, action: "order_deleted", oldValue: order.orderId,
      details: { awb: order.awb, wasStockedOut, stockOutId: order.stockOutId || null, viaUpload: via }, by: actor });
    return { wasStockedOut };
  });
}

export async function restoreOrder({ companyGuid, orderGuid, actor }) {
  await ensureEcomReturnTables();
  return withTx(async (conn) => {
    const [[order]] = await conn.query("SELECT guid, orderId, deletedAt FROM ecom_orders WHERE guid = ? AND companyGuid = ? FOR UPDATE", [orderGuid, companyGuid]);
    if (!order) throw bad("Order not found.", 404);
    if (!order.deletedAt) throw bad("This order is not deleted.");
    await conn.query("UPDATE ecom_orders SET deletedAt = NULL, deletedBy = NULL, deletedVia = NULL WHERE guid = ?", [orderGuid]);
    await audit(conn, { companyGuid, orderGuid, entity: "order", entityId: orderGuid, action: "order_restored", newValue: order.orderId, by: actor });
    return { ok: true };
  });
}

export async function softDeleteUpload({ companyGuid, uploadGuid, actor }) {
  await ensureEcomReturnTables();
  const [[up]] = await mysqlPool.query("SELECT guid, status, deletedAt FROM ecom_uploads WHERE guid = ? AND companyGuid = ?", [uploadGuid, companyGuid]);
  if (!up) throw bad("File not found.", 404);
  if (up.deletedAt) throw bad("This file is already deleted.");
  if (up.status === "pending" || up.status === "processing") throw bad("This file is still being read. Delete it once reading is finished.");

  const [orders] = await mysqlPool.query(
    `SELECT DISTINCT o.guid, o.stockOutId FROM ecom_file_orders fo JOIN ecom_orders o ON o.guid = fo.orderGuid
     WHERE fo.uploadGuid = ? AND o.companyGuid = ? AND o.deletedAt IS NULL`,
    [uploadGuid, companyGuid]
  );
  let deleted = 0;
  let kept = 0;
  for (const o of orders) {
    if (o.stockOutId) { kept++; continue; } // a real dispatch is never removed by deleting its label file
    try {
      await softDeleteOrder({ companyGuid, orderGuid: o.guid, actor, via: uploadGuid });
      deleted++;
    } catch (e) {
      if (!(e instanceof EcomInputError)) throw e;
      kept++; // e.g. it has a return
    }
  }
  await mysqlPool.query("UPDATE ecom_uploads SET deletedAt = NOW(), deletedBy = ? WHERE guid = ?", [actor, uploadGuid]);
  await audit(null, { companyGuid, entity: "upload", entityId: uploadGuid, action: "upload_deleted", details: { ordersDeleted: deleted, ordersKept: kept }, by: actor });
  return { ordersDeleted: deleted, ordersKept: kept };
}

export async function restoreUpload({ companyGuid, uploadGuid, actor }) {
  await ensureEcomReturnTables();
  const [[up]] = await mysqlPool.query("SELECT guid, deletedAt FROM ecom_uploads WHERE guid = ? AND companyGuid = ?", [uploadGuid, companyGuid]);
  if (!up) throw bad("File not found.", 404);
  if (!up.deletedAt) throw bad("This file is not deleted.");
  const [orders] = await mysqlPool.query("SELECT guid FROM ecom_orders WHERE companyGuid = ? AND deletedVia = ? AND deletedAt IS NOT NULL", [companyGuid, uploadGuid]);
  for (const o of orders) await restoreOrder({ companyGuid, orderGuid: o.guid, actor });
  await mysqlPool.query("UPDATE ecom_uploads SET deletedAt = NULL, deletedBy = NULL WHERE guid = ?", [uploadGuid]);
  await audit(null, { companyGuid, entity: "upload", entityId: uploadGuid, action: "upload_restored", details: { ordersRestored: orders.length }, by: actor });
  return { ordersRestored: orders.length };
}

export async function softDeleteReturn({ companyGuid, returnGuid, actor }) {
  await ensureEcomReturnTables();
  return withTx(async (conn) => {
    const [[r]] = await conn.query("SELECT * FROM ecom_returns WHERE guid = ? AND companyGuid = ? FOR UPDATE", [returnGuid, companyGuid]);
    if (!r) throw bad("Return not found.", 404);
    if (r.deletedAt) throw bad("This return is already deleted.");
    const [[{ n }]] = await conn.query("SELECT COUNT(*) AS n FROM ecom_return_receipts WHERE returnGuid = ?", [returnGuid]);
    if (n > 0) throw bad("Goods were already received against this return, so its stock entries exist. It cannot be deleted.");
    await conn.query("UPDATE ecom_returns SET deletedAt = NOW(), deletedBy = ? WHERE guid = ?", [actor, returnGuid]);
    await audit(conn, { companyGuid, orderGuid: r.orderGuid, entity: "return", entityId: returnGuid, action: "return_deleted", oldValue: r.returnAwb, by: actor });
    return { ok: true };
  });
}

export async function restoreReturn({ companyGuid, returnGuid, actor }) {
  await ensureEcomReturnTables();
  return withTx(async (conn) => {
    const [[r]] = await conn.query("SELECT * FROM ecom_returns WHERE guid = ? AND companyGuid = ? FOR UPDATE", [returnGuid, companyGuid]);
    if (!r) throw bad("Return not found.", 404);
    if (!r.deletedAt) throw bad("This return is not deleted.");
    const [[o]] = await conn.query("SELECT deletedAt, stockOutId FROM ecom_orders WHERE guid = ?", [r.orderGuid]);
    if (o?.deletedAt) throw bad("The order of this return is deleted. Restore the order first.");
    if (!o?.stockOutId) throw bad("The order of this return is not stocked out, so the return cannot be restored.");
    const [[{ already }]] = await conn.query("SELECT CAST(COALESCE(SUM(expectedQty),0) AS SIGNED) AS already FROM ecom_returns WHERE itemGuid = ? AND deletedAt IS NULL", [r.itemGuid]);
    const [[item]] = await conn.query("SELECT quantity, sentQty FROM ecom_order_items WHERE guid = ?", [r.itemGuid]);
    if (already + r.expectedQty > (item?.sentQty ?? item?.quantity ?? 0)) throw bad("Restoring this return would exceed the quantity that was sent. Delete the newer return first.");
    await conn.query("UPDATE ecom_returns SET deletedAt = NULL, deletedBy = NULL WHERE guid = ?", [returnGuid]);
    await audit(conn, { companyGuid, orderGuid: r.orderGuid, entity: "return", entityId: returnGuid, action: "return_restored", newValue: r.returnAwb, by: actor });
    return { ok: true };
  });
}
