import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireCompany } from "@/lib/auth";
import { requireAnyPermission } from "@/lib/ecomHelpers";
import { withErrorHandling } from "@/lib/apiResponse";
import { ensureEcomStockOutTables } from "@/lib/ecomMigration";
import { availability } from "@/lib/ecom/views";

// Order state as shown to the user:
//   review  - Order ID missing / no product read, or flagged by the reader
//   sku     - some item's SKU is not linked to an Item Master item yet
//   ready   - every item is linked; the order can go to Stock Out
//   stocked - already stocked out (the 48-hour correction window is tracked by editUntil)
// Serves both the Shipments screen and the E-commerce Stock Out queue.
const DERIVED = `
  SELECT o.*,
    (SELECT COUNT(*) FROM ecom_order_items i WHERE i.orderGuid = o.guid) AS itemCount,
    (SELECT COUNT(*) FROM ecom_order_items i LEFT JOIN ecom_sku_master s ON s.guid = i.skuGuid
       WHERE i.orderGuid = o.guid AND (s.guid IS NULL OR s.itemVariantId IS NULL)) AS unlinkedCount,
    (o.stockOutId IS NOT NULL) AS isStocked,
    GREATEST(0, TIMESTAMPDIFF(SECOND, NOW(), o.editUntil)) AS editRemainingSeconds
  FROM ecom_orders o WHERE o.companyGuid = ?`;

const STATE_SQL = {
  review: "(t.isStocked = 0 AND (t.needsReview = 1 OR t.itemCount = 0))",
  sku: "(t.isStocked = 0 AND t.needsReview = 0 AND t.itemCount > 0 AND t.unlinkedCount > 0)",
  ready: "(t.isStocked = 0 AND t.needsReview = 0 AND t.itemCount > 0 AND t.unlinkedCount = 0)",
  stocked: "(t.isStocked = 1)",
};

export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requireAnyPermission(user, ["ecomShipments", "ecomStockOut"], "You do not have permission to view e-commerce orders.");
  await ensureEcomStockOutTables();

  const { searchParams } = new URL(request.url);
  const q = (searchParams.get("q") || "").trim();
  const status = searchParams.get("status") || "";
  const page = Math.max(1, Number(searchParams.get("page")) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(searchParams.get("pageSize")) || 25));

  const deleted = searchParams.get("deleted") === "1";
  const where = ["t.companyGuid = ?", deleted ? "t.deletedAt IS NOT NULL" : "t.deletedAt IS NULL"];
  const params = [user.companyId];
  if (STATE_SQL[status]) where.push(STATE_SQL[status]);
  // Only the orders read from one uploaded file (the Orders link of the Daily Uploads screen).
  const upload = (searchParams.get("upload") || "").trim();
  if (upload) {
    where.push("EXISTS (SELECT 1 FROM ecom_file_orders fo WHERE fo.orderGuid = t.guid AND fo.uploadGuid = ?)");
    params.push(upload);
  }
  if (q) {
    where.push(`(t.orderId LIKE ? OR t.awb LIKE ? OR t.customerName LIKE ? OR EXISTS (
      SELECT 1 FROM ecom_order_items i LEFT JOIN ecom_sku_master s ON s.guid = i.skuGuid
      WHERE i.orderGuid = t.guid AND (i.description LIKE ? OR s.sku LIKE ? OR i.asin LIKE ?)))`);
    const like = `%${q}%`;
    params.push(like, like, like, like, like, like);
  }

  const base = `FROM (${DERIVED}) t WHERE ${where.join(" AND ")}`;
  const [orders] = await mysqlPool.query(
    `SELECT t.* ${base} ORDER BY t.createdAt DESC, t.guid LIMIT ? OFFSET ?`,
    [user.companyId, ...params, pageSize, (page - 1) * pageSize]
  );
  const [[{ total }]] = await mysqlPool.query(`SELECT COUNT(*) AS total ${base}`, [user.companyId, ...params]);

  let items = [];
  if (orders.length) {
    [items] = await mysqlPool.query(
      `SELECT i.guid, i.orderGuid, i.description, i.asin, i.quantity, i.unitPrice, i.totalAmount, i.skuGuid, s.sku, s.pickNote, s.itemVariantId,
              v.variantName, IF(im.itemName = 'SYSTEM_COMBOS', v.variantName, im.itemName) AS itemName, im.isTrackable AS isSerialized, st.availablePCS,
              i.sentVariantId, i.sentQty, i.reasonGuid, i.remark, i.sentSerials, r.name AS reasonName,
              sv.variantName AS sentVariantName, IF(sim.itemName = 'SYSTEM_COMBOS', sv.variantName, sim.itemName) AS sentItemName, sim.isTrackable AS sentIsSerialized
       FROM ecom_order_items i
       LEFT JOIN ecom_sku_master s ON s.guid = i.skuGuid
       LEFT JOIN inventoryitemvariant v ON v.itemVariantId = s.itemVariantId AND v.companyGuid = i.companyGuid
       LEFT JOIN inventoryitemmaster im ON im.itemId = v.itemId AND im.companyGuid = i.companyGuid
       LEFT JOIN inventoryvariantstock st ON st.itemVariantId = s.itemVariantId
       LEFT JOIN ecom_reasons r ON r.guid = i.reasonGuid
       LEFT JOIN inventoryitemvariant sv ON sv.itemVariantId = i.sentVariantId AND sv.companyGuid = i.companyGuid
       LEFT JOIN inventoryitemmaster sim ON sim.itemId = sv.itemId AND sim.companyGuid = i.companyGuid
       WHERE i.orderGuid IN (?) ORDER BY i.guid`,
      [orders.map((o) => o.guid)]
    );
  }
  // A combo SKU has no stock row of its own; its available count comes from its parts.
  const stock = await availability([...new Set(items.map((i) => i.itemVariantId).filter(Boolean))]);
  for (const it of items) if (it.itemVariantId && stock.has(it.itemVariantId)) it.availablePCS = stock.get(it.itemVariantId);
  const byOrder = new Map();
  for (const it of items) {
    if (!byOrder.has(it.orderGuid)) byOrder.set(it.orderGuid, []);
    byOrder.get(it.orderGuid).push({
      ...it,
      linked: !!it.itemVariantId,
      sentSerials: it.sentSerials ? JSON.parse(it.sentSerials) : [],
    });
  }
  const data = orders.map((o) => ({
    ...o,
    items: byOrder.get(o.guid) || [],
    state: o.isStocked ? "stocked" : o.needsReview || !o.itemCount ? "review" : o.unlinkedCount ? "sku" : "ready",
  }));

  const [[counts]] = await mysqlPool.query(
    `SELECT SUM(t.deletedAt IS NULL) AS total, SUM(t.deletedAt IS NOT NULL) AS deleted,
            SUM(t.deletedAt IS NULL AND ${STATE_SQL.review}) AS review, SUM(t.deletedAt IS NULL AND ${STATE_SQL.sku}) AS sku,
            SUM(t.deletedAt IS NULL AND ${STATE_SQL.ready}) AS ready, SUM(t.deletedAt IS NULL AND ${STATE_SQL.stocked}) AS stocked
     FROM (${DERIVED}) t`,
    [user.companyId]
  );
  return NextResponse.json({
    data, total, page, pageSize, pages: Math.max(1, Math.ceil(total / pageSize)),
    counts: { total: Number(counts.total) || 0, deleted: Number(counts.deleted) || 0, review: Number(counts.review) || 0, sku: Number(counts.sku) || 0, ready: Number(counts.ready) || 0, stocked: Number(counts.stocked) || 0 },
  });
});
