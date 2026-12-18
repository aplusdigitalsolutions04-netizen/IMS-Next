import { mysqlPool } from "@/lib/db";
import { ensureEcomStockOutTables } from "@/lib/ecomMigration";
import { ensureOrderEventsTable } from "@/lib/orderEvents";
import { ensureDeliveredDateColumn } from "@/lib/orderLogisticsMigration";
import { orderTimeline as ecomOrderTimeline } from "@/lib/ecom/views";

// Order Timeline for every platform (GeM, Flipkart, Other ... and the Amazon label-import orders).
//
// Two kinds of events are shown for an order:
//   exact   - written to order_events from now on (who, when) by the routes that change an order
//   record  - rebuilt from dates already stored on the order (order date, invoice date, courier, delivery,
//             installation, payment, cancellation, returns, emails). These are marked `approx`: a date column
//             has no time of day, and older stage changes (status moves) were never logged.
// An order that has an exact event of a kind does not also show the rebuilt one.

const num = (v) => (v == null ? null : Number(v));
// A DATE column comes back as local midnight, so read the local calendar day (toISOString would give the day before east of UTC).
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const ymd = (v) => {
  const d = new Date(v);
  return `${String(d.getDate()).padStart(2, "0")} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
};
const iso = (v) => (v ? new Date(v) : null);


// ----------------------------------------------------------------------- ordering

// Where a step belongs in an order's life. Rebuilt ("from record") steps often carry only a date, or a time that
// is not trustworthy (a TIMESTAMP column and a DATETIME column on the same order can disagree by hours), so sorting
// them by clock time put "Order entered in IMS" after "Dispatch recorded". Within one calendar day they are
// ordered by this stage instead; exact (logged) steps keep their real time.
const STAGE_RANK = {
  rec_order_date: 0, rec_created: 1, order_created: 1, order_confirmed: 2, sent_to_billing: 2, sent_back: 2, status_changed: 3,
  invoice_updated: 4, order_edited: 3, rec_invoice: 4, eway_added: 4, rec_dispatch: 5, logistics_updated: 6, rec_logistics: 6, pod_uploaded: 7,
  rec_delivered: 8, rec_install_sched: 9, installation_updated: 9, rec_installed: 10, rec_warranty: 11, gem_bill: 12,
  payment_recorded: 13, rec_payment: 13, email: 14, email_reply: 15, returned: 16, rec_return: 16,
  cancelled: 17, rec_cancelled: 17, rec_restored: 18, rec_due: 19,
};
const startOfDay = (v) => { const d = new Date(v); d.setHours(0, 0, 0, 0); return d.getTime(); };

/** Sort steps in the order they happened: by calendar day, then (for rebuilt steps) by stage, then (for exact steps) by time. */
export function sortEvents(events) {
  const key = (e) => {
    const day = startOfDay(e.at);
    if (e.approx) return day + (STAGE_RANK[e.kind] ?? 30) * 60000; // minutes 0-30 of the day, in stage order
    return Math.max(new Date(e.at).getTime(), day + 40 * 60000); // exact steps land after the rebuilt ones of their day
  };
  const keyed = events.map((e, n) => ({ e, k: key(e), n }));
  keyed.sort((a, b) => a.k - b.k || a.n - b.n);
  keyed.forEach((x, i) => { events[i] = x.e; });
  return events;
}

// ----------------------------------------------------------------------- stages

/**
 * The stages of an IMS order and which are done. `o` carries the order columns plus the logistics / installation
 * columns (logisticsStatus, logisticsDispatchDate, deliveredDate, installationRequired, installationStatus,
 * installationDate); paymentCount = number of payments recorded against its items. Used by the order page and by the
 * progress strip of the list, so both always agree.
 */
export function imsStages(o, paymentCount) {
  const dispatched = !["Draft", "Order Confirmed", "Send for Billing"].includes(o.status) || !!o.logisticsDispatchDate;
  const delivered = o.logisticsStatus === "Delivered" || !!o.deliveredDate || o.status === "Delivered" || o.status === "Completed";
  const installRequired = o.installationRequired === "Yes";
  return [
    { key: "received", label: "Order received", done: true },
    { key: "billing", label: "Invoice", done: !!o.invoiceNumber },
    { key: "dispatch", label: "Dispatched", done: dispatched },
    { key: "delivered", label: "Delivered", done: delivered },
    ...(installRequired ? [{ key: "install", label: "Installation", done: !!o.installationDate || /complete|done|installed/i.test(o.installationStatus || "") }] : []),
    ...(o.platform === "GeM" ? [{ key: "gem", label: "GeM bill uploaded", done: o.gemBillUploaded === "Yes" }] : []),
    { key: "payment", label: "Payment received", done: paymentCount > 0 },
    { key: "complete", label: "Completed", done: o.status === "Completed" },
  ];
}

const DAY_MS = 86400000;
const daysSince = (v) => (v ? Math.max(0, Math.floor((Date.now() - new Date(v).getTime()) / DAY_MS)) : 0);

/** Turn stages into what the list shows: the strip, and where the order is stuck and for how long. */
function progressOf({ stages, cancelled = false, holdReason = null, lastMoveAt }) {
  const next = stages.find((s) => !s.done);
  const days = daysSince(lastMoveAt);
  if (cancelled) return { stages, state: "cancelled", label: "Cancelled", days: 0 };
  if (!next) return { stages, state: "done", label: "Completed", days: 0 };
  if (holdReason) return { stages, state: "hold", label: `On hold at ${next.label}`, days, hold: holdReason };
  return { stages, state: "stuck", label: next.label, days };
}

/** Progress strips for the orders on one page of the list. Returns Map("source:guid" -> progress). */
async function progressForRows(companyGuid, rows) {
  const out = new Map();
  const imsGuids = rows.filter((r) => r.source === "ims").map((r) => r.guid);
  const ecomGuids = rows.filter((r) => r.source === "ecom").map((r) => r.guid);

  if (imsGuids.length) {
    const [list] = await mysqlPool.query(
      `SELECT o.guid, o.status, o.isDeleted, o.invoiceNumber, o.invoiceDate, o.platform, o.gemBillUploaded, o.hold_reason, o.createdAt,
              ol.logisticsStatus, ol.logisticsDispatchDate, ol.deliveredDate,
              ins.installationRequired, ins.installationStatus, ins.installationDate,
              (SELECT COUNT(*) FROM payments p JOIN order_items oi ON oi.guid = p.dispatchGuid WHERE oi.orderGuid = o.guid) AS payCount,
              (SELECT MAX(p.createdAt) FROM payments p JOIN order_items oi ON oi.guid = p.dispatchGuid WHERE oi.orderGuid = o.guid) AS lastPay
       FROM orders o
       LEFT JOIN order_logistics ol ON ol.orderGuid = o.guid AND ol.companyGuid = o.companyGuid
       LEFT JOIN order_installations ins ON ins.orderGuid = o.guid AND ins.companyGuid = o.companyGuid
       WHERE o.guid IN (?) AND o.companyGuid = ?`,
      [imsGuids, companyGuid]
    );
    for (const o of list) {
      const moves = [o.createdAt, o.invoiceDate, o.logisticsDispatchDate, o.deliveredDate, o.installationDate, o.lastPay].filter(Boolean).map((v) => new Date(v).getTime());
      out.set(`ims:${o.guid}`, progressOf({
        stages: imsStages(o, Number(o.payCount)),
        cancelled: !!o.isDeleted || o.status === "Order Cancelled",
        holdReason: o.hold_reason || null,
        lastMoveAt: moves.length ? Math.max(...moves) : o.createdAt,
      }));
    }
  }

  if (ecomGuids.length) {
    const [list] = await mysqlPool.query(
      `SELECT e.guid, e.needsReview, e.stockOutId, e.stockedOutAt, e.createdAt,
              (SELECT COUNT(*) FROM ecom_order_items i WHERE i.orderGuid = e.guid) AS itemCount,
              (SELECT COUNT(*) FROM ecom_order_items i LEFT JOIN ecom_sku_master s ON s.guid = i.skuGuid
                 WHERE i.orderGuid = e.guid AND (s.guid IS NULL OR s.itemVariantId IS NULL)) AS unlinkedCount
       FROM ecom_orders e WHERE e.guid IN (?) AND e.companyGuid = ?`,
      [ecomGuids, companyGuid]
    );
    for (const e of list) {
      const stocked = !!e.stockOutId;
      const review = !stocked && (e.needsReview || !Number(e.itemCount));
      const linked = !stocked && !review && !Number(e.unlinkedCount);
      const stages = [
        { key: "read", label: review ? "Order details (Order ID / AWB / product)" : "Label read", done: !review },
        { key: "sku", label: "SKU linked", done: stocked || linked },
        { key: "stock", label: "Stock Out", done: stocked },
      ];
      out.set(`ecom:${e.guid}`, progressOf({ stages, lastMoveAt: e.stockedOutAt || e.createdAt }));
    }
  }
  return out;
}

// ----------------------------------------------------------------------- list

/** All orders of every platform, newest first. source: "ims" (orders table) or "ecom" (label-import orders). */
// The order's customer: its customer name (the buyer organisation on GeM); for orders that have none saved (the order id or "N/A" was stored
// instead) the consignee name, but never an address that was typed into the consignee field.
function customerLabel(o) {
  const c = String(o.customerName || "").trim();
  if (c && !/^n\/?a$/i.test(c) && c !== String(o.orderid || "").trim()) return c;
  const n = String(o.consigneeName || "").trim();
  return n && n.length <= 60 && !/\d{3,}/.test(n) ? n : "";
}

export async function listTimelineOrders(companyGuid, { q = "", platform = "", source = "", page = 1, pageSize = 25 } = {}) {
  await ensureEcomStockOutTables(); // also makes sure the ecom tables the UNION reads exist
  const base = `
    SELECT 'ims' AS source, o.guid, COALESCE(NULLIF(o.orderid, ''), o.customerName) AS orderRef, o.platform,
           CASE
             WHEN o.customerName IS NOT NULL AND TRIM(o.customerName) <> '' AND UPPER(TRIM(o.customerName)) <> 'N/A' AND o.customerName <> COALESCE(o.orderid, '') THEN o.customerName
             WHEN o.consigneeName IS NOT NULL AND TRIM(o.consigneeName) <> '' AND CHAR_LENGTH(o.consigneeName) <= 60 AND o.consigneeName NOT REGEXP '[0-9]{3,}' THEN o.consigneeName
             ELSE NULL
           END AS customer, o.status AS status, o.isDeleted AS cancelled,
           COALESCE(o.orderDate, DATE(o.createdAt)) AS refDate,
           (SELECT COALESCE(SUM(oi.sellingPrice * oi.quantity), 0) FROM order_items oi WHERE oi.orderGuid = o.guid) AS amount,
           o.invoiceNumber AS invoiceNo, ol.trackingId AS tracking, o.createdAt AS sortAt
    FROM orders o LEFT JOIN order_logistics ol ON ol.orderGuid = o.guid AND ol.companyGuid = o.companyGuid
    WHERE o.companyGuid = ?
    UNION ALL
    SELECT 'ecom' AS source, e.guid, e.orderId AS orderRef, e.platform, e.customerName AS customer,
           CASE WHEN e.stockOutId IS NOT NULL THEN 'Stocked out' WHEN e.needsReview = 1 THEN 'Needs review' ELSE 'Label read' END AS status,
           0 AS cancelled, DATE(e.createdAt) AS refDate, e.invoiceTotal AS amount, NULL AS invoiceNo, e.awb AS tracking, e.createdAt AS sortAt
    FROM ecom_orders e WHERE e.companyGuid = ? AND e.deletedAt IS NULL`;

  const where = [];
  const params = [companyGuid, companyGuid];
  if (platform) { where.push("t.platform = ?"); params.push(platform); }
  if (source) { where.push("t.source = ?"); params.push(source); }
  if (q.trim()) {
    where.push("(t.orderRef LIKE ? OR t.customer LIKE ? OR t.invoiceNo LIKE ? OR t.tracking LIKE ?)");
    const like = `%${q.trim()}%`;
    params.push(like, like, like, like);
  }
  const clause = where.length ? `WHERE ${where.join(" AND ")}` : "";

  const [rows] = await mysqlPool.query(`SELECT t.* FROM (${base}) t ${clause} ORDER BY t.sortAt DESC, t.guid LIMIT ? OFFSET ?`, [...params, pageSize, (page - 1) * pageSize]);
  const [[{ total }]] = await mysqlPool.query(`SELECT COUNT(*) AS total FROM (${base}) t ${clause}`, params);
  const [platforms] = await mysqlPool.query(`SELECT t.platform, COUNT(*) AS n FROM (${base}) t GROUP BY t.platform ORDER BY n DESC`, [companyGuid, companyGuid]);
  const progress = await progressForRows(companyGuid, rows);
  return {
    data: rows.map((r) => ({ ...r, cancelled: !!r.cancelled, amount: num(r.amount), progress: progress.get(`${r.source}:${r.guid}`) || null })), total, page, pageSize, pages: Math.max(1, Math.ceil(total / pageSize)),
    platforms, grandTotal: platforms.reduce((n, p) => n + Number(p.n), 0),
  };
}

// ----------------------------------------------------------------------- detail

const NEXT_STEP = {
  Draft: "Confirm the draft, or send it to Billing for an invoice.",
  "Order Confirmed": "Send the order for billing.",
  "Send for Billing": "Billing: upload the invoice and e-way bill.",
  Billed: "Dispatch: hand it to the courier and add the tracking details.",
  "Ready for Pickup": "Hand the parcel to the courier.",
  Delivered: "Record the payment once it is received.",
  "Payment Pending": "Record the payment once it is received.",
  Completed: "Nothing left to do. The order is complete.",
  Returned: "The order was returned.",
  "Partially Returned": "Some items were returned.",
  "Order Cancelled": "The order was cancelled.",
};

/** One order of the orders table: summary, stage strip and the event list. */
async function imsTimeline(companyGuid, guid) {
  await ensureDeliveredDateColumn();
  await ensureOrderEventsTable();
  const [[o]] = await mysqlPool.query(
    `SELECT o.*, ol.courierPartner, ol.trackingId, ol.logisticsStatus, ol.logisticsDispatchDate, ol.lastDeliveryDate, ol.deliveredDate, ol.podFilename,
            ins.installationRequired, ins.installationStatus, ins.technicianName, ins.scheduledDate, ins.installationDate,
            TIMESTAMPDIFF(DAY, o.createdAt, NOW()) AS ageDays
     FROM orders o LEFT JOIN order_logistics ol ON ol.orderGuid = o.guid AND ol.companyGuid = o.companyGuid
     LEFT JOIN order_installations ins ON ins.orderGuid = o.guid AND ins.companyGuid = o.companyGuid
     WHERE o.guid = ? AND o.companyGuid = ?`,
    [guid, companyGuid]
  );
  if (!o) return null;

  const [items] = await mysqlPool.query(
    `SELECT oi.guid, oi.quantity, oi.sellingPrice, oi.warranty, oi.warrantyStartDate, oi.remarks,
            s.serialNumber AS serial, COALESCE(itv.variantName, '') AS variantName, COALESCE(im.itemName, '') AS itemName
     FROM order_items oi
     LEFT JOIN inventorystockinserial s ON s.guid = oi.serialNumberGuid
     LEFT JOIN inventoryitemvariant itv ON itv.itemVariantId = COALESCE(oi.itemVariantId, s.itemVariantId)
     LEFT JOIN inventoryitemmaster im ON im.itemId = itv.itemId
     WHERE oi.orderGuid = ? AND oi.companyGuid = ? ORDER BY oi.guid`,
    [guid, companyGuid]
  );
  const itemGuids = items.map((i) => i.guid);
  const [payments] = itemGuids.length
    ? await mysqlPool.query("SELECT paymentDate, amount, utrId, paymentType, settlementDeduction, createdAt FROM payments WHERE dispatchGuid IN (?) AND companyGuid = ? ORDER BY createdAt", [itemGuids, companyGuid])
    : [[]];
  const [returns] = itemGuids.length
    ? await mysqlPool.query("SELECT returnDate, `condition` AS itemCondition, reason, returnedBy, serialValue, refundStatus, refundAmount FROM returns WHERE dispatchGuid IN (?) AND companyGuid = ? AND isDeleted = 0 ORDER BY returnDate", [itemGuids, companyGuid])
    : [[]];
  let emails = [];
  try {
    [emails] = await mysqlPool.query("SELECT subject, purpose, toAddress, sentAt, repliedAt FROM email_sent_log WHERE orderGuid = ? AND companyGuid = ? ORDER BY sentAt", [guid, companyGuid]);
  } catch { emails = []; } // the orderGuid column appears with the first order email; none sent yet is fine
  const [live] = await mysqlPool.query("SELECT eventType, title, detail, actor, eventAt FROM order_events WHERE orderGuid = ? AND companyGuid = ? ORDER BY eventAt", [guid, companyGuid]);

  // ---- events
  const events = live.map((e) => ({ at: e.eventAt, kind: e.eventType, title: e.title, detail: e.detail, actor: e.actor, approx: false }));
  const has = (...types) => live.some((e) => types.includes(e.eventType));
  const add = (e) => events.push({ approx: true, actor: null, detail: null, ...e });

  const createdMs = iso(o.createdAt)?.getTime();
  if (!has("order_created", "order_confirmed")) add({ at: o.createdAt, kind: "rec_created", title: "Order entered in IMS", detail: o.platform, actor: o.dispatchedBy });
  if (o.orderDate) add({ at: o.orderDate, dateOnly: true, kind: "rec_order_date", title: "Order dated", detail: o.gemOrderType ? `${o.gemOrderType}${o.bidNumber ? ` · ${o.bidNumber}` : ""}` : null });
  if (o.invoiceNumber && !has("invoice_updated")) add({ at: o.invoiceDate || o.createdAt, dateOnly: !!o.invoiceDate, kind: "rec_invoice", title: "Invoice", detail: `Invoice ${o.invoiceNumber}${o.ewayBillNumber ? ` · e-way bill ${o.ewayBillNumber}` : ""}`, actor: o.invoiceUploader });
  if (o.dispatchDate && createdMs && Math.abs(iso(o.dispatchDate).getTime() - createdMs) > 60000 && !has("status_changed", "order_confirmed")) {
    add({ at: o.dispatchDate, kind: "rec_dispatch", title: "Dispatch recorded", actor: o.dispatchedBy });
  }
  if (o.logisticsDispatchDate && !has("logistics_updated")) add({ at: o.logisticsDispatchDate, kind: "rec_logistics", title: "Handed to courier", detail: [o.courierPartner && `Courier ${o.courierPartner}`, o.trackingId && `Tracking ${o.trackingId}`].filter(Boolean).join(" · ") || null });
  if (o.deliveredDate) add({ at: o.deliveredDate, dateOnly: true, kind: "rec_delivered", title: "Delivered" });
  if (o.lastDeliveryDate) add({ at: o.lastDeliveryDate, dateOnly: true, kind: "rec_due", title: o.deliveredDate ? "Delivery was due by" : "Delivery due by", future: !o.deliveredDate && iso(o.lastDeliveryDate) > new Date() });
  if (o.scheduledDate && !has("installation_updated")) add({ at: o.scheduledDate, kind: "rec_install_sched", title: "Installation scheduled", detail: o.technicianName });
  if (o.installationDate) add({ at: o.installationDate, kind: "rec_installed", title: "Installation done", detail: o.technicianName });
  const warrantyStart = o.warrantyStartDate || items.find((i) => i.warrantyStartDate)?.warrantyStartDate;
  if (warrantyStart) add({ at: warrantyStart, dateOnly: true, kind: "rec_warranty", title: "Warranty started" });
  if (!has("payment_recorded")) {
    for (const p of payments) add({ at: p.createdAt || p.paymentDate, kind: "rec_payment", title: "Payment recorded", detail: `₹${num(p.amount)}${p.utrId ? ` · UTR ${p.utrId}` : ""}${p.paymentDate ? ` · received ${ymd(p.paymentDate)}` : ""}` });
  }
  if (o.cancelledAt && !has("cancelled")) add({ at: o.cancelledAt, kind: "rec_cancelled", title: "Order cancelled", detail: o.cancellationReason, actor: o.cancelledBy });
  if (o.restoredAt) add({ at: o.restoredAt, kind: "rec_restored", title: "Order restored", detail: o.restoreRemarks, actor: o.restoredBy });
  if (!has("returned")) {
    for (const r of returns) add({ at: r.returnDate, kind: "rec_return", title: "Item returned", detail: [r.serialValue && `Serial ${r.serialValue}`, r.itemCondition, r.reason].filter(Boolean).join(" · "), actor: r.returnedBy });
  }
  for (const m of emails) {
    add({ at: m.sentAt, kind: "email", title: `Email sent${m.purpose ? ` (${m.purpose})` : ""}`, detail: `${m.subject || "(no subject)"} → ${m.toAddress}`, approx: false });
    if (m.repliedAt) add({ at: m.repliedAt, kind: "email_reply", title: "Reply received", detail: m.subject, approx: false });
  }
  // India Post: the barcode of the booked parcel and every tracking event India Post reported for it (read from what IMS
  // has already stored; the tracking list is refreshed from the order's India Post tab).
  let postBarcode = null;
  try {
    const [[ship]] = await mysqlPool.query("SELECT barcode, createdAt, articleType FROM india_post_shipments WHERE orderGuid = ? AND companyGuid = ? AND cancelledAt IS NULL ORDER BY createdAt DESC LIMIT 1", [guid, companyGuid]);
    if (ship) {
      postBarcode = ship.barcode;
      if (!has("shipment_created")) add({ at: ship.createdAt, kind: "logistics_post_booked", title: "India Post shipment created", detail: `Barcode ${ship.barcode}${ship.articleType ? ` · ${ship.articleType}` : ""}` });
      const [[trk]] = await mysqlPool.query("SELECT events FROM india_post_tracking WHERE orderGuid = ? AND companyGuid = ?", [guid, companyGuid]);
      let list = [];
      try { list = JSON.parse(trk?.events || "[]"); } catch { list = []; }
      for (const t of list) {
        if (!t?.event || !t?.at) continue;
        const kind = /return|rts/i.test(`${t.event} ${t.rts ? "rts" : ""}`) ? "post_return" : /(^|\s)delivered/i.test(t.event) && !/undeliver|not delivered/i.test(t.event) ? "post_delivered" : "logistics_post";
        add({ at: t.at, kind, title: `India Post: ${t.event}${t.rts ? " (RTS)" : ""}`, detail: [t.office, t.remarks, `Barcode ${ship.barcode}`].filter(Boolean).join(" · "), approx: false });
      }
    }
  } catch { /* India Post tables appear with the first booking; none yet is fine */ }
  sortEvents(events);

  // ---- summary
  const units = items.reduce((n, i) => n + (Number(i.quantity) || 0), 0);
  const total = items.reduce((n, i) => n + (Number(i.sellingPrice) || 0) * (Number(i.quantity) || 0), 0);
  const received = payments.reduce((n, p) => n + (Number(p.amount) || 0), 0);
  const cancelled = !!o.isDeleted || o.status === "Order Cancelled";
  const stages = imsStages(o, payments.length);
  const stats = [
    { label: "Platform", value: o.platform || "-" },
    { label: "Entered / dispatched by", value: o.dispatchedBy || "-" },
    { label: "Last edited by", value: (() => { const e = [...live].reverse().find((x) => x.eventType === "order_edited" && x.actor); return e ? `${e.actor} · ${ymd(e.eventAt)}` : "No edits recorded"; })() },
    { label: "Customer", value: customerLabel(o) },
    { label: "Order dated", value: o.orderDate ? ymd(o.orderDate) : "-" },
    { label: "Age", value: Number(o.ageDays) === 0 ? "Today" : `${Number(o.ageDays)} day${Number(o.ageDays) === 1 ? "" : "s"}` },
    { label: "Items", value: `${items.length} (${units} unit${units === 1 ? "" : "s"})` },
    { label: "Order value", value: total ? `₹${total.toLocaleString("en-IN")}` : "-" },
    { label: "Invoice", value: o.invoiceNumber ? `${o.invoiceNumber}${o.invoiceDate ? ` · ${ymd(o.invoiceDate)}` : ""}` : "Not yet" },
    { label: "Courier / tracking", value: [o.courierPartner, o.trackingId].filter(Boolean).join(" · ") || "-" },
    ...(postBarcode ? [{ label: "India Post barcode", value: postBarcode }] : []),
    { label: "Logistics", value: o.logisticsStatus || "-" },
    { label: "Payment", value: payments.length ? `₹${received.toLocaleString("en-IN")} received${total && total > received ? ` · ₹${(total - received).toLocaleString("en-IN")} pending` : ""}` : "Not received" },
    { label: "Emails sent", value: String(emails.length) },
    { label: "Returns", value: String(returns.length) },
  ];

  return {
    kind: "ims",
    summary: {
      guid: o.guid, source: "ims", title: o.orderid || o.customerName, subtitle: [o.platform, o.gemOrderType, o.bidNumber].filter(Boolean).join(" · "),
      status: cancelled ? "Order Cancelled" : o.status, cancelled, stats, stages,
      nextStep: cancelled ? NEXT_STEP["Order Cancelled"] : NEXT_STEP[o.status] || "See the status above.",
      holdReason: o.hold_reason || null,
    },
    items: items.map((i) => ({
      description: [i.itemName, i.variantName].filter(Boolean).join(" · ") || "Item",
      detail: `Qty ${i.quantity} · ${i.sellingPrice != null ? `₹${num(i.sellingPrice)}` : "-"}${i.serial ? ` · Serial ${i.serial}` : ""}${i.warranty ? ` · Warranty ${i.warranty}` : ""}${i.remarks ? ` · “${i.remarks}”` : ""}`,
    })),
    events,
  };
}

/** The same shape for a label-import order, built from the e-commerce timeline. */
async function ecomTimeline(companyGuid, guid) {
  const t = await ecomOrderTimeline(companyGuid, guid);
  if (!t) return null;
  const s = t.summary;
  const stateText = { review: "Needs review", sku: "SKU needed", ready: "Ready for Stock Out", stocked: "Stocked out" }[s.state] || s.state;
  return {
    kind: "ecom",
    summary: {
      guid: s.guid, source: "ecom", title: s.orderId || "Order ID missing", subtitle: `${s.platform} (label import) · AWB ${s.awb || "-"}`,
      status: stateText, cancelled: false,
      stats: [
        { label: "Platform", value: s.platform },
        { label: "Customer", value: s.customerName || "-" },
        { label: "Read on", value: s.readAt ? ymd(s.readAt) : "-" },
        { label: "Age", value: s.daysSinceRead === 0 ? "Today" : `${s.daysSinceRead} day${s.daysSinceRead === 1 ? "" : "s"}` },
        { label: "Products", value: `${s.itemCount} (${s.unitsOrdered} unit${s.unitsOrdered === 1 ? "" : "s"})` },
        { label: "Invoice total", value: s.invoiceTotal != null ? `₹${Number(s.invoiceTotal).toLocaleString("en-IN")}` : "-" },
        { label: "Sent differently", value: s.changedLines ? `${s.changedLines} line(s)` : "None" },
        { label: "Stocked out", value: s.stockedOutAt ? `${ymd(s.stockedOutAt)} by ${s.stockedOutBy || "-"}` : "Not yet" },
      ],
      stages: [
        { key: "read", label: "Label read", done: true },
        { key: "sku", label: "SKU linked", done: s.state === "ready" || s.state === "stocked" },
        { key: "stock", label: "Stocked out", done: s.state === "stocked" },
      ],
      nextStep: s.nextStep,
    },
    items: t.items.map((i) => ({
      description: i.description,
      detail: `Ordered ${i.quantity} · ${i.sku || "no SKU"}${i.sentVariantId || i.sentQty ? ` · Sent ${i.sentItemName || i.itemName} · ${i.sentVariantName || i.variantName} × ${i.sentQty || i.quantity}${i.reasonName ? ` (${i.reasonName})` : ""}` : ""}`,
    })),
    events: t.events.map((e) => ({ ...e, approx: false })),
  };
}

/** @param source "ims" | "ecom" */
export async function getOrderTimeline(companyGuid, source, guid) {
  return source === "ecom" ? ecomTimeline(companyGuid, guid) : imsTimeline(companyGuid, guid);
}
