import { mysqlPool } from "@/lib/db";
import { ensureEcomStockOutTables } from "@/lib/ecomMigration";

// Read-side logic for the E-commerce Pick List, Scan and Timeline screens.

// ------------------------------------------------------------------ Pick List

/** How many units of a variant can be given out now. A combo is limited by its scarcest component. */
export async function availability(variantIds) {
  const out = new Map();
  if (!variantIds.length) return out;
  // Live count per variant: Available serials for a serialized item (its inventoryvariantstock row is not kept in step
  // for those), the stock row for the rest. The same rule Current Stock uses.
  const live = async (ids) => {
    const m = new Map();
    if (!ids.length) return m;
    const [rows] = await mysqlPool.query(
      `SELECT v.itemVariantId,
              IF(i.isTrackable = 1, IFNULL(sc.n, 0), IFNULL(st.availablePCS, 0)) AS n
       FROM inventoryitemvariant v
       JOIN inventoryitemmaster i ON i.itemId = v.itemId
       LEFT JOIN inventoryvariantstock st ON st.itemVariantId = v.itemVariantId
       LEFT JOIN (SELECT itemVariantId, COUNT(*) AS n FROM inventorystockinserial
                  WHERE serialStatus = 'Available' AND isDeleted = 0 GROUP BY itemVariantId) sc ON sc.itemVariantId = v.itemVariantId
       WHERE v.itemVariantId IN (?)`,
      [ids]
    );
    for (const r of rows) m.set(r.itemVariantId, Number(r.n) || 0);
    return m;
  };
  for (const [id, n] of await live(variantIds)) out.set(id, n);
  const [combo] = await mysqlPool.query(
    "SELECT parentVariantId, childVariantId, quantity FROM inventorycombomapping WHERE parentVariantId IN (?) AND isDeleted = 0",
    [variantIds]
  );
  const childStock = await live([...new Set(combo.map((c) => c.childVariantId))]);
  const byParent = new Map();
  for (const c of combo) {
    const can = c.quantity > 0 ? Math.floor((childStock.get(c.childVariantId) || 0) / Number(c.quantity)) : 0;
    byParent.set(c.parentVariantId, Math.min(byParent.has(c.parentVariantId) ? byParent.get(c.parentVariantId) : Infinity, can));
  }
  for (const [parent, can] of byParent) out.set(parent, can);
  return out;
}

/**
 * Units to pick per SKU for the orders that are not stocked out yet.
 * scope: pending (default) | today (orders read today) | all (adds already stocked-out orders)
 * q: only the orders matching this Order ID / AWB / SKU / product text
 * Items whose SKU is not set up are grouped by product title and flagged.
 */
export async function pickList(companyGuid, scope = "pending", q = "") {
  await ensureEcomStockOutTables();
  const where = ["o.companyGuid = ?", "o.deletedAt IS NULL"];
  if (scope !== "all") where.push("o.stockOutId IS NULL");
  if (scope === "today") where.push("DATE(o.createdAt) = CURDATE()");
  // Search: the pick list is then only for the orders that match (Order ID, AWB, SKU or product text).
  const params = [companyGuid];
  const needle = String(q || "").trim();
  if (needle) {
    where.push("(o.orderId LIKE ? OR o.awb LIKE ? OR s.sku LIKE ? OR i.description LIKE ?)");
    const like = `%${needle}%`;
    params.push(like, like, like, like);
  }

  const [rows] = await mysqlPool.query(
    `SELECT i.guid AS itemGuid, i.description, i.matchKey, i.quantity, i.asin, o.guid AS orderGuid, o.orderId, o.awb, o.customerName, (o.stockOutId IS NOT NULL) AS stocked,
            s.guid AS skuGuid, s.sku, s.productName, s.pickNote, s.itemVariantId, im.itemName, v.variantName, im.isTrackable AS isSerialized
     FROM ecom_order_items i
     JOIN ecom_orders o ON o.guid = i.orderGuid
     LEFT JOIN ecom_sku_master s ON s.guid = i.skuGuid
     LEFT JOIN inventoryitemvariant v ON v.itemVariantId = s.itemVariantId AND v.companyGuid = i.companyGuid
     LEFT JOIN inventoryitemmaster im ON im.itemId = v.itemId AND im.companyGuid = i.companyGuid
     WHERE ${where.join(" AND ")}
     ORDER BY o.createdAt, i.guid`,
    params
  );

  const groups = new Map();
  for (const r of rows) {
    const key = r.skuGuid || `title:${r.matchKey}`;
    if (!groups.has(key)) {
      groups.set(key, {
        key, sku: r.sku || null, skuGuid: r.skuGuid || null, productName: r.productName || r.description, asin: r.asin || null, pickNote: r.pickNote || null,
        itemVariantId: r.itemVariantId || null, itemName: r.itemName || null, variantName: r.variantName || null, isSerialized: !!r.isSerialized,
        qtyToPick: 0, orders: [],
      });
    }
    const g = groups.get(key);
    g.qtyToPick += Number(r.quantity);
    g.orders.push({ orderGuid: r.orderGuid, orderId: r.orderId, awb: r.awb, customerName: r.customerName, quantity: Number(r.quantity), stocked: !!r.stocked });
  }

  const list = [...groups.values()];
  const avail = await availability([...new Set(list.map((g) => g.itemVariantId).filter(Boolean))]);
  for (const g of list) {
    g.linked = !!g.itemVariantId;
    g.inStock = g.linked ? (avail.get(g.itemVariantId) ?? 0) : null;
    g.shortage = g.linked ? Math.max(0, g.qtyToPick - g.inStock) : 0;
    g.orderCount = new Set(g.orders.map((o) => o.orderGuid)).size;
  }
  list.sort((a, b) => String(a.sku || "~").localeCompare(String(b.sku || "~")) || a.productName.localeCompare(b.productName));
  return {
    rows: list,
    totals: { skus: list.length, units: list.reduce((n, g) => n + g.qtyToPick, 0), short: list.filter((g) => g.shortage > 0).length, unlinked: list.filter((g) => !g.linked).length },
  };
}

// ------------------------------------------------------------------ Scan / Timeline

const stateOf = (o) => (o.stockOutId ? "stocked" : o.needsReview || !o.itemCount ? "review" : o.unlinkedCount ? "sku" : "ready");

/** Find an order by its AWB or Amazon Order ID (what a barcode scanner types). */
export async function findOrdersByCode(companyGuid, code) {
  await ensureEcomStockOutTables();
  const c = String(code || "").trim();
  if (!c) return [];
  const [rows] = await mysqlPool.query(
    "SELECT guid, orderId, awb FROM ecom_orders WHERE companyGuid = ? AND deletedAt IS NULL AND (UPPER(awb) = UPPER(?) OR orderId = ?) ORDER BY createdAt DESC LIMIT 10",
    [companyGuid, c, c]
  );
  return rows;
}

const ACTION_TEXT = {
  order_identified: (e) => ({ title: "Order read from the label PDF", detail: e.newValue ? `Order ID ${e.newValue}` : "Order ID could not be read" }),
  order_merged: () => ({ title: "More details added from another page or file" }),
  duplicate_scan: () => ({ title: "The same label was read again (no new order)" }),
  edit_orderId: (e) => ({ title: "Order ID changed", detail: `${e.oldValue || "-"} → ${e.newValue || "-"}` }),
  edit_awb: (e) => ({ title: "AWB changed", detail: `${e.oldValue || "-"} → ${e.newValue || "-"}` }),
  edit_dispatchDate: (e) => ({ title: "Dispatch date changed", detail: `${e.oldValue || "-"} → ${e.newValue || "-"}` }),
  edit_customerName: (e) => ({ title: "Customer name changed", detail: `${e.oldValue || "-"} → ${e.newValue || "-"}` }),
  quantity_adjusted: (e) => ({ title: "Ordered quantity adjusted", detail: `${e.oldValue} → ${e.newValue}` }),
  edit_description: () => ({ title: "Product title edited" }),
  sku_mapped: (e, d) => ({ title: d?.auto ? "SKU matched automatically" : "SKU linked by a user", detail: d?.auto ? undefined : e.newValue || undefined }),
  sent_changed: (e, d, reason) => ({ title: "Sent product differs from the order", detail: `${e.oldValue} → ${e.newValue}${reason ? ` · ${reason}` : ""}${d?.remark ? ` · “${d.remark}”` : ""}` }),
  stocked_out: (e) => ({ title: "Stocked out", detail: e.newValue }),
  sent_corrected: (e, d, reason) => ({ title: "Sent product corrected", detail: `${e.oldValue} → ${e.newValue}${reason ? ` · ${reason}` : ""}` }),
  stock_out_corrected: () => ({ title: "Stock Out redone after a correction" }),
  order_deleted: (e, d) => ({ title: "Order deleted", detail: d?.wasStockedOut ? "Its stock was put back" : undefined }),
  order_restored: () => ({ title: "Order restored" }),
  window_reopened: (e, d) => ({ title: "Correction window reopened by an admin", detail: `${d?.hours || 48} more hours` }),
};

/** Everything that happened to an order, oldest first, plus a summary card. */
export async function orderTimeline(companyGuid, orderGuid) {
  await ensureEcomStockOutTables();
  const [[o]] = await mysqlPool.query(
    `SELECT o.*, (SELECT COUNT(*) FROM ecom_order_items i WHERE i.orderGuid = o.guid) AS itemCount,
            (SELECT COUNT(*) FROM ecom_order_items i LEFT JOIN ecom_sku_master s ON s.guid = i.skuGuid WHERE i.orderGuid = o.guid AND (s.guid IS NULL OR s.itemVariantId IS NULL)) AS unlinkedCount,
            (o.editUntil IS NOT NULL AND o.editUntil > NOW()) AS windowOpen,
            GREATEST(0, TIMESTAMPDIFF(SECOND, NOW(), o.editUntil)) AS editRemainingSeconds,
            TIMESTAMPDIFF(DAY, o.createdAt, NOW()) AS daysSinceRead
     FROM ecom_orders o WHERE o.guid = ? AND o.companyGuid = ? AND o.deletedAt IS NULL`,
    [orderGuid, companyGuid]
  );
  if (!o) return null;

  const [items] = await mysqlPool.query(
    `SELECT i.guid, i.description, i.quantity, i.totalAmount, i.sentVariantId, i.sentQty, i.remark, i.sentSerials, r.name AS reasonName,
            s.sku, IF(im.itemName = 'SYSTEM_COMBOS', v.variantName, im.itemName) AS itemName, v.variantName, sv.variantName AS sentVariantName, IF(sim.itemName = 'SYSTEM_COMBOS', sv.variantName, sim.itemName) AS sentItemName
     FROM ecom_order_items i
     LEFT JOIN ecom_sku_master s ON s.guid = i.skuGuid
     LEFT JOIN inventoryitemvariant v ON v.itemVariantId = s.itemVariantId AND v.companyGuid = i.companyGuid
     LEFT JOIN inventoryitemmaster im ON im.itemId = v.itemId AND im.companyGuid = i.companyGuid
     LEFT JOIN inventoryitemvariant sv ON sv.itemVariantId = i.sentVariantId AND sv.companyGuid = i.companyGuid
     LEFT JOIN inventoryitemmaster sim ON sim.itemId = sv.itemId AND sim.companyGuid = i.companyGuid
     LEFT JOIN ecom_reasons r ON r.guid = i.reasonGuid
     WHERE i.orderGuid = ? ORDER BY i.guid`,
    [orderGuid]
  );
  const [uploads] = await mysqlPool.query(
    `SELECT u.originalName, u.uploadedAt, u.uploadedBy, fo.pageNo FROM ecom_file_orders fo JOIN ecom_uploads u ON u.guid = fo.uploadGuid
     WHERE fo.orderGuid = ? AND u.companyGuid = ? ORDER BY u.uploadedAt`,
    [orderGuid, companyGuid]
  );
  const [audit] = await mysqlPool.query(
    "SELECT id, action, oldValue, newValue, details, actedBy, actedAt FROM ecom_audit WHERE orderGuid = ? AND companyGuid = ? ORDER BY actedAt, id",
    [orderGuid, companyGuid]
  );
  // details is a JSON column: mysql2 already hands it back as an object (a string only for odd drivers / old rows).
  const detailsOf = (a) => { try { return typeof a.details === "string" ? JSON.parse(a.details) : a.details || null; } catch { return null; } };
  const reasonIds = [...new Set(audit.map((a) => detailsOf(a)?.reasonGuid).filter(Boolean))];
  const [reasonRows] = reasonIds.length ? await mysqlPool.query("SELECT guid, name FROM ecom_reasons WHERE guid IN (?)", [reasonIds]) : [[]];
  const reasonName = new Map(reasonRows.map((r) => [r.guid, r.name]));

  const events = [];
  for (const u of uploads) events.push({ at: u.uploadedAt, kind: "file", title: "Label PDF uploaded", detail: `${u.originalName} · page ${u.pageNo}`, actor: u.uploadedBy });
  for (const a of audit) {
    const make = ACTION_TEXT[a.action];
    if (!make) continue; // order_recorded and the like are bookkeeping, not worth a line
    const d = detailsOf(a);
    const text = make(a, d, d?.reasonGuid ? reasonName.get(d.reasonGuid) : null);
    events.push({ at: a.actedAt, kind: a.action, title: text.title, detail: text.detail || null, actor: a.actedBy });
  }
  if (o.editUntil) {
    events.push({ at: o.editUntil, kind: "window", title: o.windowOpen ? "Correction window closes" : "Correction window closed", detail: o.windowOpen ? "Sent product can be corrected until then" : "What was sent is locked", actor: null, future: !!o.windowOpen });
  }
  events.sort((a, b) => new Date(a.at) - new Date(b.at));

  const state = stateOf(o);
  const changed = items.filter((i) => i.sentVariantId || i.sentQty).length;
  const next = {
    review: "Fix the Order ID or product, then link the SKUs.",
    sku: "Link the SKU of each product to an Item Master item.",
    ready: "Confirm the Stock Out.",
    stocked: o.windowOpen ? "Sent product can still be corrected." : "Locked. An admin can reopen the correction window.",
  }[state];

  return {
    summary: {
      guid: o.guid, orderId: o.orderId, awb: o.awb, platform: o.platform, state, customerName: o.customerName,
      readAt: o.createdAt, dispatchDate: o.dispatchDate, daysSinceRead: Number(o.daysSinceRead) || 0,
      invoiceTotal: o.invoiceTotal, shippingCharges: o.shippingCharges,
      itemCount: Number(o.itemCount), unitsOrdered: items.reduce((n, i) => n + i.quantity, 0), changedLines: changed,
      stockOutId: o.stockOutId, stockedOutAt: o.stockedOutAt, stockedOutBy: o.stockedOutBy,
      editUntil: o.editUntil, windowOpen: !!o.windowOpen, editRemainingSeconds: Number(o.editRemainingSeconds) || 0,
      uploads: uploads.length, nextStep: next,
    },
    items: items.map((i) => ({ ...i, sentSerials: i.sentSerials ? JSON.parse(i.sentSerials) : [] })),
    events,
  };
}
