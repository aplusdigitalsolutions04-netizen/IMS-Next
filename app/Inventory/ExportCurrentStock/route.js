import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireAuth, requireCompany } from "@/lib/auth";
import { authorizeInventory } from "@/lib/inventoryAuth";
import { withErrorHandling } from "@/lib/apiResponse";
import { ensureNonSerializedBatchTable } from "@/lib/nonSerializedBatchMigration";

// Row-per-serial version of GetCurrentStock, for the "Export All Stock"
// button — GetCurrentStock only returns one aggregated row per variant (and
// only the current page), so the Excel export could never show individual
// serial numbers. Trackable variants get one row per Available serial (with
// that serial's own landing price); non-trackable variants keep one summary
// row each (serialNumber left blank — there's nothing per-unit to list).
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  authorizeInventory(user, "GET");
  requireAuth(user);
  requireCompany(user);
  await ensureNonSerializedBatchTable();

  const { searchParams } = new URL(request.url);
  const brandId = searchParams.get("brandId");
  const search = searchParams.get("search");
  const hideZero = searchParams.get("hideZero") === "1";

  // Deleting an item (DeleteItem route) only soft-deletes the item row
  // itself — its variants keep isDeleted = 0 — so this must exclude
  // deleted items explicitly, not just rely on the variant's own flag.
  let whereClause = "WHERE v.isDeleted = 0 AND i.isDeleted = 0 AND v.companyGuid = ? AND EXISTS (SELECT 1 FROM companies WHERE guid = v.companyGuid AND isActive = 1) AND i.itemName != 'SYSTEM_COMBOS' AND v.itemVariantId NOT IN (SELECT parentVariantId FROM inventorycombomapping WHERE isDeleted = 0)";
  const params = [user.companyId];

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
  // Hide zero stock: a serialized item then only has its Available serials (a row without one has none left), and a
  // plain item only when its quantity is above 0.
  if (hideZero) whereClause += " AND ((i.isTrackable = 1 AND s.serialNumber IS NOT NULL) OR (i.isTrackable = 0 AND IFNULL(vs.availablePCS, 0) > 0))";

  const [rows] = await mysqlPool.query(
    `SELECT v.itemVariantId, v.variantName, i.itemName, i.itemCode as sku, u.unitName, i.isTrackable,
       s.serialNumber, s.landingPrice as serialLandingPrice,
       IFNULL(vs.avgPurchaseRate, 0) as variantAvgPurchaseRate, IFNULL(vs.availablePCS, 0) as variantAvailablePCS,
       v.purchasePrice as itemPurchasePrice, lk.lastLandingPrice,
       nsb.avgRate as batchAvgRate, nsb.totalValue as batchTotalValue, nsb.qty as batchQty
     FROM inventoryitemvariant v
     JOIN inventoryitemmaster i ON v.itemId = i.itemId
     LEFT JOIN inventoryunitmaster u ON i.unitId = u.unitId
     LEFT JOIN inventoryvariantstock vs ON v.itemVariantId = vs.itemVariantId
     LEFT JOIN inventorystockinserial s ON s.itemVariantId = v.itemVariantId AND s.serialStatus = 'Available' AND s.isDeleted = 0 AND i.isTrackable = 1
     LEFT JOIN (
       SELECT itemVariantId, landingPrice as lastLandingPrice FROM (
         SELECT itemVariantId, landingPrice,
                ROW_NUMBER() OVER (PARTITION BY itemVariantId ORDER BY createdAt DESC, guid DESC) as rn
         FROM inventorystockinserial WHERE isDeleted = 0
       ) ranked WHERE rn = 1
     ) lk ON v.itemVariantId = lk.itemVariantId
     LEFT JOIN (
       SELECT itemVariantId, SUM(qtyRemaining) as qty, SUM(qtyRemaining * purchaseRate) as totalValue,
              SUM(qtyRemaining * purchaseRate) / NULLIF(SUM(qtyRemaining), 0) as avgRate
       FROM inventorynonserializedbatch
       WHERE qtyRemaining > 0
       GROUP BY itemVariantId
     ) nsb ON v.itemVariantId = nsb.itemVariantId
     ${whereClause}
     ORDER BY i.itemName, v.variantName, s.createdAt`,
    params
  );

  const data = rows.map((r) => {
    // A trackable variant with 0 stock has no Available serial to pull a
    // landingPrice from — fall back to the last serial's price regardless of
    // status (matches Item Master's "Add Serial" history, which lists every
    // status), then to inventoryvariantstock's avgPurchaseRate, then to
    // Item Master's own purchasePrice, so out-of-stock rows still show a
    // price instead of blank/0 (qty stays 0 either way, so this doesn't
    // affect totalValue for those rows).
    const qty = r.isTrackable ? (r.serialNumber ? 1 : 0) : (Number(r.variantAvailablePCS) || 0);
    // Non-serialized stock can hold several price batches at once — a single
    // blended rate times the full quantity is wrong once two batches differ
    // in price (10 @ ₹80 + 22 @ ₹8 must total ₹976, not qty * one rate).
    // batchTotalValue sums exactly that from the still-remaining batches;
    // fall back to the old single-rate logic only when a variant has no
    // batch rows at all (stock added before this table existed).
    const hasBatchData = !r.isTrackable && r.batchQty != null;
    const landingPrice = r.isTrackable
      ? (Number(r.serialLandingPrice) || Number(r.lastLandingPrice) || Number(r.variantAvgPurchaseRate) || Number(r.itemPurchasePrice) || 0)
      : hasBatchData
        ? Number(r.batchAvgRate) || 0
        : (Number(r.variantAvgPurchaseRate) || Number(r.itemPurchasePrice) || 0);
    const totalValue = hasBatchData ? Number(r.batchTotalValue) || 0 : qty * landingPrice;
    return {
      itemName: r.itemName,
      variantName: r.variantName,
      sku: r.sku || "N/A",
      serialNumber: r.serialNumber || "",
      availableQty: qty,
      landingPrice,
      totalValue,
    };
  });

  return NextResponse.json({ data, message: "Success" });
});
