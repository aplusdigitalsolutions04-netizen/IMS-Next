import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireAuth, requireCompany, resolveScopedCompanyGuid } from "@/lib/auth";
import { authorizeInventory } from "@/lib/inventoryAuth";
import { withErrorHandling } from "@/lib/apiResponse";
import { ensureNonSerializedBatchTable } from "@/lib/nonSerializedBatchMigration";

export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  authorizeInventory(user, "GET");
  requireAuth(user);
  requireCompany(user);
  await ensureNonSerializedBatchTable();

  const { searchParams } = new URL(request.url);
  const page = Number(searchParams.get("page")) || 1;
  const limit = Number(searchParams.get("limit")) || 10;
  const brandId = searchParams.get("brandId");
  const search = searchParams.get("search");
  const hideZero = searchParams.get("hideZero") === "1";
  const offset = (page - 1) * limit;

  // Deleting an item (DeleteItem route) only soft-deletes the item row
  // itself — its variants keep isDeleted = 0 — so this must exclude
  // deleted items explicitly, not just rely on the variant's own flag.
  // companyGuid=all (Admin, Dashboard's "All Companies") sums every company; a plain call stays on the session company.
  const cid = resolveScopedCompanyGuid(user, request);
  let whereClause = `WHERE v.isDeleted = 0 AND i.isDeleted = 0 ${cid ? "AND v.companyGuid = ?" : ""} AND EXISTS (SELECT 1 FROM companies WHERE guid = v.companyGuid AND isActive = 1) AND i.itemName != 'SYSTEM_COMBOS' AND v.itemVariantId NOT IN (SELECT parentVariantId FROM inventorycombomapping WHERE isDeleted = 0)`;
  const params = cid ? [cid] : [];

  if (brandId && brandId !== "all") {
    whereClause += " AND i.brandId = ?";
    params.push(brandId);
  }

  if (search) {
    // item / variant name, a serial number of the variant (any status), or a specification value from Item Master
    whereClause += ` AND (i.itemName LIKE ? OR v.variantName LIKE ?
      OR EXISTS (SELECT 1 FROM inventorystockinserial ss WHERE ss.itemVariantId = v.itemVariantId AND ss.isDeleted = 0 AND ss.serialNumber LIKE ?)
      OR EXISTS (SELECT 1 FROM inventoryitemvariantspecvalue sp WHERE sp.itemVariantId = v.itemVariantId AND sp.value LIKE ?))`;
    params.push(`%${search}%`, `%${search}%`, `%${search}%`, `%${search}%`);
  }

  // "Hide zero stock": only variants that have stock now (the same live count the list shows: Available serials for
  // serialized items, inventoryvariantstock.availablePCS for the rest). The list, its total and the page count all
  // follow it, because they share this WHERE.
  if (hideZero) whereClause += " AND IF(i.isTrackable, IFNULL(sc.availableCount, 0), IFNULL(s.availablePCS, 0)) > 0";

  // For trackable (serialized) variants, availablePCS in inventoryvariantstock
  // is only ever incremented (Stock In, Add Serial No.) — dispatch/return only
  // flip serials.status and never touch it, so it drifts stale/inflated over
  // time. Live-count Available serials instead for those; non-trackable
  // variants keep using inventoryvariantstock.availablePCS, which dispatch's
  // non-serialized path does keep in sync.
  // "Purchase Rate" here now shows Landing Price — for trackable variants
  // that's the average landingPrice across their currently-Available serials
  // (the real per-unit cost). When stock is 0 there's no Available serial to
  // average, so fall back to `lk`: the landingPrice of the single MOST
  // RECENT serial for that variant regardless of status — i.e. the last
  // price paid even if every unit since sold out. That's what Item Master's
  // own "Add Serial" history shows (it lists serials of every status), so
  // this keeps Current Stock's out-of-stock rows consistent with it instead
  // of going straight to blank/0. inventoryvariantstock's
  // lastPurchaseRate/avgPurchaseRate and finally the variant's own
  // purchasePrice from Item Master are further fallbacks after that.
  // Multiplying by availablePCS=0 still keeps totalValue at 0 for
  // out-of-stock rows, so none of this affects inventory valuation — only
  // the price display.
  const serializedPriceExpr = "IFNULL(NULLIF(lp.avgLandingPrice, 0), IFNULL(NULLIF(lk.lastLandingPrice, 0), IFNULL(NULLIF(s.lastPurchaseRate, 0), IFNULL(NULLIF(s.avgPurchaseRate, 0), IFNULL(v.purchasePrice, 0)))))";
  // Non-serialized items can hold several price batches at once (see
  // lib/nonSerializedBatchHelpers.js) — a single blended rate multiplied by
  // the full quantity is wrong the moment two batches have different prices
  // (e.g. 10 @ ₹80 + 22 @ ₹8 must value at 10*80 + 22*8 = ₹976, not
  // 32 * whichever rate happened to be the most recent stock-in). `nsb`
  // below sums exactly that, batch by batch, from the still-remaining
  // quantity in each. Falls back to the old single-rate logic only when a
  // variant has no batch rows at all (stock added before this table existed).
  const nonSerializedPriceExpr = "IFNULL(nsb.avgRate, IFNULL(NULLIF(s.lastPurchaseRate, 0), IFNULL(NULLIF(s.avgPurchaseRate, 0), IFNULL(v.purchasePrice, 0))))";
  const priceExpr = `IF(i.isTrackable, ${serializedPriceExpr}, ${nonSerializedPriceExpr})`;
  const totalValueExpr = `IF(i.isTrackable, IFNULL(sc.availableCount, 0) * (${serializedPriceExpr}), IFNULL(nsb.totalValue, IFNULL(s.availablePCS, 0) * (${nonSerializedPriceExpr})))`;
  const nonSerializedBatchJoin = `
    LEFT JOIN (
      SELECT itemVariantId, SUM(qtyRemaining) as qty, SUM(qtyRemaining * purchaseRate) as totalValue,
             SUM(qtyRemaining * purchaseRate) / NULLIF(SUM(qtyRemaining), 0) as avgRate
      FROM inventorynonserializedbatch
      WHERE qtyRemaining > 0
      GROUP BY itemVariantId
    ) nsb ON v.itemVariantId = nsb.itemVariantId`;
  // Picks exactly one serial per itemVariantId — a plain "join to the max
  // createdAt" (what this used to do) can match MORE than one row when
  // several serials share the exact same createdAt (e.g. a batch/bulk
  // import inserts them all with one timestamp), which fans the whole
  // result set out into duplicate rows. The guid tiebreaker in the
  // window-function ranking guarantees a single row even when timestamps tie
  // (the old per-row correlated subquery took ~8s on 2.5k serials, this ~50ms).
  const lastKnownJoin = `
    LEFT JOIN (
      SELECT itemVariantId, landingPrice as lastLandingPrice FROM (
        SELECT itemVariantId, landingPrice,
               ROW_NUMBER() OVER (PARTITION BY itemVariantId ORDER BY createdAt DESC, guid DESC) as rn
        FROM inventorystockinserial
        WHERE isDeleted = 0
      ) ranked
      WHERE rn = 1
    ) lk ON v.itemVariantId = lk.itemVariantId`;

  const [rows] = await mysqlPool.query(`
    SELECT v.itemVariantId, v.variantName, i.itemName, i.brandId, u.unitName, i.isTrackable,
           cat.categoryName, br.brandName,
           IF(i.isTrackable, IFNULL(sc.availableCount, 0), IFNULL(s.availablePCS, 0)) as availablePCS,
           ${priceExpr} as avgPurchaseRate,
           (${totalValueExpr}) as totalValue
    FROM inventoryitemvariant v
    JOIN inventoryitemmaster i ON v.itemId = i.itemId
    LEFT JOIN inventoryunitmaster u ON i.unitId = u.unitId
    LEFT JOIN inventorycategorymaster cat ON i.categoryId = cat.categoryId
    LEFT JOIN inventorybrandmaster br ON i.brandId = br.brandId
    LEFT JOIN inventoryvariantstock s ON v.itemVariantId = s.itemVariantId
    LEFT JOIN (
      SELECT itemVariantId, COUNT(*) as availableCount FROM inventorystockinserial
      WHERE serialStatus = 'Available' AND isDeleted = 0 GROUP BY itemVariantId
    ) sc ON v.itemVariantId = sc.itemVariantId
    LEFT JOIN (
      SELECT itemVariantId, AVG(NULLIF(landingPrice, 0)) as avgLandingPrice FROM inventorystockinserial
      WHERE serialStatus = 'Available' AND isDeleted = 0 GROUP BY itemVariantId
    ) lp ON v.itemVariantId = lp.itemVariantId
    ${lastKnownJoin}
    ${nonSerializedBatchJoin}
    ${whereClause}
    ORDER BY i.itemName ASC, v.variantName ASC
    LIMIT ? OFFSET ?
  `, [...params, limit, offset]);

  // Item Master specifications of each listed variant, and (when searching) the serial numbers that matched the search.
  if (rows.length) {
    const ids = rows.map((r) => r.itemVariantId);
    const [specRows] = await mysqlPool.query(
      `SELECT sv.itemVariantId, dm.dropdown_name AS specName, sv.value
         FROM inventoryitemvariantspecvalue sv
         LEFT JOIN dropdown_master dm ON sv.specificationId = dm.id
        WHERE sv.itemVariantId IN (?) AND sv.value IS NOT NULL AND sv.value <> ''
        ORDER BY dm.displayOrder, dm.dropdown_name`,
      [ids]
    );
    const specsBy = {};
    for (const r of specRows) (specsBy[r.itemVariantId] ||= []).push({ specName: r.specName || "Spec", value: r.value });
    let serialsBy = {};
    if (search) {
      const [serRows] = await mysqlPool.query(
        `SELECT itemVariantId, serialNumber, serialStatus FROM inventorystockinserial
          WHERE itemVariantId IN (?) AND isDeleted = 0 AND serialNumber LIKE ?
          ORDER BY serialNumber LIMIT 500`,
        [ids, `%${search}%`]
      );
      for (const r of serRows) { const l = (serialsBy[r.itemVariantId] ||= []); if (l.length < 5) l.push({ serialNumber: r.serialNumber, status: r.serialStatus }); }
    }
    for (const r of rows) { r.specDetails = specsBy[r.itemVariantId] || []; r.matchedSerials = serialsBy[r.itemVariantId] || []; }
  }

  const [[{ total, totalValue, totalQty, lowStockCount }]] = await mysqlPool.query(`
    SELECT
      COUNT(*) as total,
      SUM(${totalValueExpr}) as totalValue,
      SUM(IF(i.isTrackable, IFNULL(sc.availableCount, 0), IFNULL(s.availablePCS, 0))) as totalQty,
      COUNT(CASE WHEN IF(i.isTrackable, IFNULL(sc.availableCount, 0), IFNULL(s.availablePCS, 0)) < 10 THEN 1 END) as lowStockCount
    FROM inventoryitemvariant v
    JOIN inventoryitemmaster i ON v.itemId = i.itemId
    LEFT JOIN inventoryvariantstock s ON v.itemVariantId = s.itemVariantId
    LEFT JOIN (
      SELECT itemVariantId, COUNT(*) as availableCount FROM inventorystockinserial
      WHERE serialStatus = 'Available' AND isDeleted = 0 GROUP BY itemVariantId
    ) sc ON v.itemVariantId = sc.itemVariantId
    LEFT JOIN (
      SELECT itemVariantId, AVG(NULLIF(landingPrice, 0)) as avgLandingPrice FROM inventorystockinserial
      WHERE serialStatus = 'Available' AND isDeleted = 0 GROUP BY itemVariantId
    ) lp ON v.itemVariantId = lp.itemVariantId
    ${lastKnownJoin}
    ${nonSerializedBatchJoin}
    ${whereClause}
  `, params);

  return NextResponse.json({
    data: rows,
    total,
    totalValue: totalValue || 0,
    totalQty: totalQty || 0,
    lowStockCount: lowStockCount || 0,
    message: "Success",
  });
});
