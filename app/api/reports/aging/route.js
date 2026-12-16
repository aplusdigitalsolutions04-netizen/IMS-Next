import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireCompany, resolveScopedCompanyGuid } from "@/lib/auth";
import { authorizeReports } from "@/lib/reportsAuth";
import { withErrorHandling } from "@/lib/apiResponse";
import { ensureNonSerializedBatchTable } from "@/lib/nonSerializedBatchMigration";

// Stock aging: how long the stock that is still available has been sitting in the godown.
// Serialized items age from the serial's creation date, non-serialized ones from their batch's creation date.
const BUCKETS = [
  { label: "0-30 days", max: 30 },
  { label: "31-60 days", max: 60 },
  { label: "61-90 days", max: 90 },
  { label: "91-180 days", max: 180 },
  { label: "180+ days", max: Infinity },
];

export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  authorizeReports(user, "GET");
  await ensureNonSerializedBatchTable();
  const companyGuid = resolveScopedCompanyGuid(user, request);
  const cs = companyGuid ? " AND s.companyGuid = ?" : "";
  const cb = companyGuid ? " AND nsb.companyGuid = ?" : "";
  const p = companyGuid ? [companyGuid] : [];

  const [serials] = await mysqlPool.query(
    `SELECT iv.variantName AS name, bm.brandName AS brand, DATEDIFF(NOW(), s.createdAt) AS days,
            COALESCE(NULLIF(s.landingPrice, 0), iv.purchasePrice, 0) AS value, 1 AS qty
     FROM inventorystockinserial s
     JOIN inventoryitemvariant iv ON s.itemVariantId = iv.itemVariantId AND iv.isDeleted = 0
     LEFT JOIN inventoryitemmaster im ON iv.itemId = im.itemId
     LEFT JOIN inventorybrandmaster bm ON im.brandId = bm.brandId
     WHERE s.serialStatus = 'Available' AND s.isDeleted = 0${cs}`, p);
  const [batches] = await mysqlPool.query(
    `SELECT iv.variantName AS name, bm.brandName AS brand, DATEDIFF(NOW(), nsb.createdAt) AS days,
            nsb.qtyRemaining * nsb.purchaseRate AS value, nsb.qtyRemaining AS qty
     FROM inventorynonserializedbatch nsb
     JOIN inventoryitemvariant iv ON nsb.itemVariantId = iv.itemVariantId AND iv.isDeleted = 0
     LEFT JOIN inventoryitemmaster im ON iv.itemId = im.itemId
     LEFT JOIN inventorybrandmaster bm ON im.brandId = bm.brandId
     WHERE nsb.qtyRemaining > 0${cb}`, p);

  const buckets = BUCKETS.map((b) => ({ label: b.label, qty: 0, value: 0 }));
  const items = {};
  [...serials, ...batches].forEach((r) => {
    const days = Math.max(0, Number(r.days) || 0);
    const qty = Number(r.qty) || 0;
    const value = Number(r.value) || 0;
    const bi = BUCKETS.findIndex((b) => days <= b.max);
    buckets[bi].qty += qty;
    buckets[bi].value += value;
    const k = r.name || "Unknown";
    if (!items[k]) items[k] = { name: k, brand: r.brand || "", qty: 0, value: 0, oldestDays: 0 };
    items[k].qty += qty;
    items[k].value += value;
    items[k].oldestDays = Math.max(items[k].oldestDays, days);
  });
  const oldest = Object.values(items).sort((a, b) => b.oldestDays - a.oldestDays || b.value - a.value).slice(0, 15);
  return NextResponse.json({ buckets, oldest });
});
