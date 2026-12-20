import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireCompany } from "@/lib/auth";
import { authorizeReports } from "@/lib/reportsAuth";
import { withErrorHandling } from "@/lib/apiResponse";
import { ensureShipmentsTable } from "@/lib/indiaPostBooking";
import { ensureShopifyTables } from "@/lib/shopifyMigration";

// Courier report: what was sent by India Post / Delhivery (and any other courier), when, how much and what, with the delivery charge.
// One row per shipment, taken LIVE from the order's dispatch details: a charge filled in later (Dispatch / order) shows here on the next load.
//   - IMS orders: order_logistics (courier, tracking id, dispatch date, status) + orders.freightCharges (the delivery charge)
//   - Shopify orders: shopify_orders (courier, tracking id, freightCharges)
//   - India Post bookings made from IMS (india_post_shipments): weight, booking time and the tariff India Post returned. When an order has no
//     delivery charge yet, that tariff is shown instead (marked "booking tariff"); contract-paper shipments that belong to no order are listed too.
// GET ?startDate=yyyy-mm-dd&endDate=yyyy-mm-dd&courier=main|all|<name>   (default: the last 30 days, India Post + Delhivery)
const money = (n) => Math.round(Number(n || 0) * 100) / 100;
// Older orders saved the courier as just "delivery" (Delhivery typed short): it is Delhivery, so it is counted and named that way.
const cleanName = (n) => (/^\s*(delivery|delhivery|dehlivery|delhiverry)\s*$/i.test(n) ? "Delhivery" : n);
const kindOf = (name) => (/india\s*post|speed\s*post|indiapost/i.test(name) ? "India Post" : /delhivery/i.test(cleanName(name)) ? "Delhivery" : "Other");
const iso = (d) => (d ? new Date(d).toISOString() : null);

export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  authorizeReports(user, "GET");
  await ensureShipmentsTable();

  const sp = new URL(request.url).searchParams;
  const day = (v) => (/^\d{4}-\d{2}-\d{2}/.test(String(v || "")) ? String(v).slice(0, 10) : null);
  const end = day(sp.get("endDate")) || new Date().toISOString().slice(0, 10);
  const start = day(sp.get("startDate")) || new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
  const courierFilter = String(sp.get("courier") || "main");
  const from = `${start} 00:00:00`, to = `${end} 23:59:59`;
  const cg = user.companyId;

  // ---- IMS orders
  const [orders] = await mysqlPool.query(
    `SELECT o.guid, o.orderid, o.platform, o.customerName, o.consigneeName, o.status, o.freightCharges,
            COALESCE(ol.logisticsDispatchDate, o.dispatchDate) AS shipDate, ol.courierPartner, ol.trackingId, ol.logisticsStatus, ol.lastDeliveryDate,
            (SELECT COALESCE(SUM(oi.quantity), 0) FROM order_items oi WHERE oi.orderGuid = o.guid) AS qty,
            (SELECT COALESCE(SUM(oi.sellingPrice * oi.quantity), 0) FROM order_items oi WHERE oi.orderGuid = o.guid) AS value,
            (SELECT GROUP_CONCAT(CONCAT(COALESCE(v.variantName, 'Item'), ' x', oi.quantity) SEPARATOR '; ')
               FROM order_items oi LEFT JOIN inventorystockinserial s ON oi.serialNumberGuid = s.guid
               LEFT JOIN inventoryitemvariant v ON v.itemVariantId = COALESCE(oi.itemVariantId, s.itemVariantId) AND v.companyGuid = o.companyGuid
              WHERE oi.orderGuid = o.guid) AS items,
            ips.weight AS ipWeight, ips.tariff AS ipTariff, ips.createdAt AS ipBookedAt, ips.cancelledAt AS ipCancelledAt
       FROM orders o
       JOIN order_logistics ol ON ol.orderGuid = o.guid AND ol.companyGuid = o.companyGuid
       LEFT JOIN india_post_shipments ips ON ips.barcode = ol.trackingId AND ips.companyGuid = o.companyGuid
      WHERE o.companyGuid = ? AND o.isDeleted = 0 AND (COALESCE(ol.courierPartner, '') <> '' OR COALESCE(ol.trackingId, '') <> '')
        AND COALESCE(ol.logisticsDispatchDate, o.dispatchDate) BETWEEN ? AND ?
      ORDER BY shipDate DESC LIMIT 5000`, [cg, from, to]);

  const rows = orders.map((r) => {
    const courier = cleanName(String(r.courierPartner || "").trim()) || "Not set";
    const own = r.freightCharges != null && Number(r.freightCharges) > 0 ? money(r.freightCharges) : null;
    const tariff = r.ipTariff != null ? money(r.ipTariff) : null;
    return {
      source: "Order", key: r.guid, date: iso(r.shipDate), courier, kind: kindOf(courier), trackingId: r.trackingId || "",
      reference: r.orderid || "", customer: r.consigneeName || r.customerName || "", platform: r.platform || "",
      items: r.items || "", qty: Number(r.qty) || 0, value: money(r.value), weight: r.ipWeight != null ? Number(r.ipWeight) : null,
      charge: own ?? tariff, chargeSource: own != null ? "delivery charge" : tariff != null ? "booking tariff" : "",
      status: r.logisticsStatus || r.status || "", deliveredAt: iso(r.lastDeliveryDate), orderStatus: r.status || "", cancelled: !!r.ipCancelledAt,
    };
  });
  const seen = new Set(rows.map((r) => r.trackingId).filter(Boolean));

  // ---- Shopify orders (only where the module is on for this company)
  try {
    await ensureShopifyTables();
    const [shop] = await mysqlPool.query(
      `SELECT so.guid, so.orderNumber, so.shopifyOrderId, so.customerName, so.status, so.totalPrice, so.freightCharges, so.courierPartner, so.trackingId,
              so.shipmentStatus, so.deliveredAt, COALESCE(so.stockedOutAt, so.shopifyCreatedAt, so.receivedAt) AS shipDate, so.items, so.imsLines,
              ips.weight AS ipWeight, ips.tariff AS ipTariff
         FROM shopify_orders so LEFT JOIN india_post_shipments ips ON ips.barcode = so.trackingId AND ips.companyGuid = so.companyGuid
        WHERE so.companyGuid = ? AND COALESCE(so.courierPartner, '') <> '' AND so.status NOT IN ('Rejected', 'Cancelled')
          AND COALESCE(so.stockedOutAt, so.shopifyCreatedAt, so.receivedAt) BETWEEN ? AND ? ORDER BY shipDate DESC LIMIT 5000`, [cg, from, to]);
    for (const r of shop) {
      let list = [];
      for (const col of [r.imsLines, r.items]) { try { const v = typeof col === "string" ? JSON.parse(col) : col; if (Array.isArray(v) && v.length) { list = v; break; } } catch { /* not JSON */ } }
      const lines = list.map((l) => ({ name: [l.itemName, l.variantName].filter(Boolean).join(" - ") || l.title || l.sku || "Item", qty: Number(l.quantity) || 1 }));
      const courier = cleanName(String(r.courierPartner || "").trim());
      const own = r.freightCharges != null && Number(r.freightCharges) > 0 ? money(r.freightCharges) : null;
      const tariff = r.ipTariff != null ? money(r.ipTariff) : null;
      if (r.trackingId) seen.add(r.trackingId);
      rows.push({
        source: "Shopify", key: r.guid, date: iso(r.shipDate), courier, kind: kindOf(courier), trackingId: r.trackingId || "", reference: r.orderNumber || r.shopifyOrderId || "",
        customer: r.customerName || "", platform: "Shopify", items: lines.map((l) => `${l.name} x${l.qty}`).join("; "), qty: lines.reduce((a, l) => a + l.qty, 0),
        value: money(r.totalPrice), weight: r.ipWeight != null ? Number(r.ipWeight) : null, charge: own ?? tariff, chargeSource: own != null ? "delivery charge" : tariff != null ? "booking tariff" : "",
        status: r.shipmentStatus || r.status || "", deliveredAt: iso(r.deliveredAt), orderStatus: r.status || "", cancelled: false,
      });
    }
  } catch { /* Shopify tables not available: the report is just without them */ }

  // ---- India Post bookings that belong to no order above (contract papers, or an order whose courier details were not filled)
  const [extra] = await mysqlPool.query(
    `SELECT barcode, articleType, weight, tariff, createdAt, cancelledAt FROM india_post_shipments WHERE companyGuid = ? AND createdAt BETWEEN ? AND ? ORDER BY createdAt DESC LIMIT 5000`, [cg, from, to]);
  for (const r of extra) {
    if (seen.has(r.barcode)) continue;
    rows.push({
      source: "India Post booking", key: r.barcode, date: iso(r.createdAt), courier: "India Post", kind: "India Post", trackingId: r.barcode, reference: "", customer: "", platform: "",
      items: r.articleType || "", qty: 0, value: 0, weight: Number(r.weight) || null, charge: r.tariff != null ? money(r.tariff) : null, chargeSource: r.tariff != null ? "booking tariff" : "",
      status: r.cancelledAt ? "Cancelled" : "Booked", deliveredAt: null, orderStatus: "", cancelled: !!r.cancelledAt,
    });
  }

  const couriers = [...new Set(rows.map((r) => r.courier).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const keep = (r) => (courierFilter === "all" ? true : courierFilter === "main" ? r.kind !== "Other" : r.courier === courierFilter || r.kind === courierFilter);
  const out = rows.filter(keep).sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")));

  const live = out.filter((r) => !r.cancelled);
  const group = (key) => {
    const m = new Map();
    for (const r of live) {
      const k = key(r) || "-";
      const e = m.get(k) || { name: k, shipments: 0, qty: 0, weight: 0, charge: 0, withoutCharge: 0, delivered: 0 };
      e.shipments += 1; e.qty += r.qty; e.weight += r.weight || 0; e.charge = money(e.charge + (r.charge || 0));
      if (r.charge == null) e.withoutCharge += 1;
      if (r.deliveredAt || /deliver/i.test(r.status) && !/undeliver|not deliver/i.test(r.status)) e.delivered += 1;
      m.set(k, e);
    }
    return [...m.values()].sort((a, b) => b.charge - a.charge);
  };
  const byMonth = group((r) => (r.date ? r.date.slice(0, 7) : "")).sort((a, b) => a.name.localeCompare(b.name));
  const summary = {
    shipments: live.length, qty: live.reduce((a, r) => a + r.qty, 0), weight: live.reduce((a, r) => a + (r.weight || 0), 0),
    charge: money(live.reduce((a, r) => a + (r.charge || 0), 0)), withoutCharge: live.filter((r) => r.charge == null).length,
    cancelled: out.length - live.length,
  };
  return NextResponse.json({ start, end, courier: courierFilter, couriers, rows: out, summary, byCourier: group((r) => r.courier), byMonth });
});
