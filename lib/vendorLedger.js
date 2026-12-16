import { mysqlPool } from "./db";
import { resolveScopedCompanyGuid } from "./auth";

// Vendor Ledger: what was bought from which vendor, how much it cost, and on which invoice date.
// Source: finalized Stock Ins (a Stock In that is still a draft is not a purchase yet). The date is the INVOICE date. A bill saved as
// "Due Purchase Bill" has no invoice date until its details are added - it is listed with the date left empty and a "Due bill" mark.
// Amount of a line = quantity x purchase rate (the same as the Stock In screen). "Re-purchase" marks serials that were sold earlier
// and bought back (see lib/serialRules.js).
// Not included: what was PAID to the vendor - IMS does not record vendor payments, so there is no "balance due" here.

const dateOnly = (d) => (/^\d{4}-\d{2}-\d{2}$/.test(String(d || "")) ? d : null);
const like = (v) => `%${String(v).replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
const MAX_LINES = 50000;

export async function loadLedger({ companyGuid, vendorId, from, to, q, repurchaseOnly }) {
  const where = ["si.status = 1", "si.isDeleted = 0", "d.isDeleted = 0"];
  const params = [];
  if (companyGuid) { where.push("si.companyGuid = ?"); params.push(companyGuid); }
  if (vendorId) { where.push("si.vendorId = ?"); params.push(vendorId); }
  if (dateOnly(from)) { where.push("si.invoiceDate >= ?"); params.push(dateOnly(from)); }
  if (dateOnly(to)) { where.push("si.invoiceDate <= ?"); params.push(dateOnly(to)); }
  if (q) { where.push("(im.itemName LIKE ? OR v.variantName LIKE ? OR si.invoiceNo LIKE ? OR vd.vendorFirmName LIKE ?)"); params.push(like(q), like(q), like(q), like(q)); }

  const [rows] = await mysqlPool.query(
    `SELECT si.stockInId, si.invoiceNo, DATE_FORMAT(si.invoiceDate, '%Y-%m-%d') AS invoiceDate, si.isDue, si.vendorId, vd.vendorFirmName AS vendorName,
            d.stockInDetailId, im.itemName, v.variantName, d.stockInQty, d.defaultPcsQty, d.purchaseRate,
            (SELECT COUNT(*) FROM inventorystockinserial s WHERE s.stockInDetailId = d.stockInDetailId AND s.isDeleted = 0) AS serialCount,
            (SELECT COUNT(*) FROM inventorystockinserial s WHERE s.stockInDetailId = d.stockInDetailId AND s.isDeleted = 0
                AND EXISTS (SELECT 1 FROM inventorystockinserial o WHERE o.serialNumber = s.serialNumber AND o.companyGuid = s.companyGuid AND o.guid <> s.guid
                            AND o.isDeleted = 0 AND o.serialStatus IN ('Dispatched','Sold') AND o.createdAt <= s.createdAt)) AS repurchaseCount
       FROM inventorystockin si
       JOIN inventorystockindetail d ON d.stockInId = si.stockInId
       LEFT JOIN inventoryitemvariant v ON d.itemVariantId = v.itemVariantId
       LEFT JOIN inventoryitemmaster im ON v.itemId = im.itemId
       LEFT JOIN inventoryvendor vd ON si.vendorId = vd.vendorId
      WHERE ${where.join(" AND ")}
      ORDER BY si.invoiceDate DESC, si.createdAt DESC, d.createdAt DESC
      LIMIT ${MAX_LINES}`,
    params
  );

  let lines = rows.map((r) => {
    const qty = Number(r.stockInQty) || 0;
    const rate = Number(r.purchaseRate) || 0;
    return {
      stockInId: r.stockInId, detailId: r.stockInDetailId, vendorId: r.vendorId, vendor: r.vendorName || "(no vendor)",
      invoiceDate: r.invoiceDate, invoiceNo: r.invoiceNo || "", isDue: !!r.isDue,
      item: [r.itemName, r.variantName].filter(Boolean).join(" - ") || "(item removed)",
      qty, pcsPerPack: Number(r.defaultPcsQty) || 1, rate, amount: Math.round(qty * rate * 100) / 100,
      serialCount: Number(r.serialCount) || 0, repurchaseCount: Number(r.repurchaseCount) || 0,
    };
  });
  if (repurchaseOnly) lines = lines.filter((l) => l.repurchaseCount > 0);

  const byVendor = new Map();
  for (const l of lines) {
    const key = l.vendorId || "none";
    if (!byVendor.has(key)) byVendor.set(key, { vendorId: l.vendorId, vendor: l.vendor, bills: new Set(), lines: 0, qty: 0, amount: 0, repurchaseQty: 0, lastInvoiceDate: null, dueBills: new Set() });
    const v = byVendor.get(key);
    v.bills.add(l.stockInId);
    if (l.isDue) v.dueBills.add(l.stockInId);
    v.lines += 1;
    v.qty += l.qty;
    v.amount += l.amount;
    v.repurchaseQty += l.repurchaseCount;
    if (l.invoiceDate && (!v.lastInvoiceDate || l.invoiceDate > v.lastInvoiceDate)) v.lastInvoiceDate = l.invoiceDate;
  }
  const summary = [...byVendor.values()]
    .map((v) => ({ vendorId: v.vendorId, vendor: v.vendor, bills: v.bills.size, dueBills: v.dueBills.size, lines: v.lines, qty: v.qty, amount: Math.round(v.amount * 100) / 100, repurchaseQty: v.repurchaseQty, lastInvoiceDate: v.lastInvoiceDate }))
    .sort((a, b) => b.amount - a.amount);

  const totals = {
    vendors: summary.length,
    bills: new Set(lines.map((l) => l.stockInId)).size,
    qty: lines.reduce((a, l) => a + l.qty, 0),
    amount: Math.round(lines.reduce((a, l) => a + l.amount, 0) * 100) / 100,
    truncated: rows.length >= MAX_LINES,
  };
  return { lines, summary, totals };
}

/** Filters of a ledger request (query string) -> options for loadLedger. */
export function ledgerOptions(user, request) {
  const sp = new URL(request.url).searchParams;
  return {
    companyGuid: resolveScopedCompanyGuid(user, request),
    vendorId: sp.get("vendorId") || null, from: sp.get("from") || null, to: sp.get("to") || null,
    q: (sp.get("q") || "").trim() || null, repurchaseOnly: sp.get("repurchase") === "1",
  };
}
