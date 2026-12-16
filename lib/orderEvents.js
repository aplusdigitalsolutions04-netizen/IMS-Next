import { randomUUID } from "crypto";
import { mysqlPool } from "./db";

// A permanent log of what happens to an order and who did it, for the Order Timeline.
// Order status is overwritten in place (orders.status), so without this the exact time and user of a stage
// change would be lost. Older orders are shown from their record dates (see lib/orderTimeline.js).
//
// recordOrderEvent() is fire-and-forget: it uses its own connection (never the caller's transaction) and
// never throws, so a logging problem can never break an order update. Callers do not await it.

let ensured = false;
export async function ensureOrderEventsTable() {
  if (ensured) return;
  await mysqlPool.query(`
    CREATE TABLE IF NOT EXISTS order_events (
      guid CHAR(36) NOT NULL PRIMARY KEY,
      companyGuid CHAR(36) NOT NULL,
      orderGuid CHAR(36) NOT NULL,
      eventType VARCHAR(40) NOT NULL,
      title VARCHAR(200) NOT NULL,
      detail TEXT NULL,
      actor VARCHAR(128) NULL,
      eventAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
      INDEX idx_order_events_order (orderGuid, eventAt),
      INDEX idx_order_events_company (companyGuid, eventAt)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  ensured = true;
}

/** @returns a promise that always resolves (true if written). */
export function recordOrderEvent({ companyGuid, orderGuid, type, title, detail = null, actor = null }) {
  return (async () => {
    try {
      if (!companyGuid || !orderGuid) return false;
      await ensureOrderEventsTable();
      await mysqlPool.query(
        "INSERT INTO order_events (guid, companyGuid, orderGuid, eventType, title, detail, actor) VALUES (?,?,?,?,?,?,?)",
        [randomUUID(), companyGuid, orderGuid, type, String(title).slice(0, 200), detail == null ? null : String(detail).slice(0, 2000), actor ? String(actor).slice(0, 128) : null]
      );
      return true;
    } catch (err) {
      console.error("[orderEvents] could not record event:", err.message);
      return false;
    }
  })();
}

const same = (a, b) => String(a ?? "").trim() === String(b ?? "").trim();
const when = (v) => {
  if (!v) return "";
  const d = new Date(v);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

const sameNumber = (a, b) => {
  const x = a == null || a === "" ? null : Number(a);
  const y = b == null || b === "" ? null : Number(b);
  return x === y || (Number.isNaN(x) && Number.isNaN(y));
};

// [label, key on the current row, key on the merged row, kind]. Stage-like changes (status, invoice, courier, remarks ...)
// have their own events above and are not repeated here.
const EDIT_FIELDS = [
  ["Platform / firm", "platform", "firmName"],
  ["Customer name", "customer", "customerName"],
  ["Consignee name", "consigneeName", "consigneeName"],
  ["Delivery address", "address", "address"],
  ["Shipping address", "shippingAddress", "shippingAddress"],
  ["Buyer address", "buyerAddress", "buyerAddress"],
  ["Contact number", "contactNumber", "contactNumber"],
  ["Alternate contact", "altContactNumber", "altContactNumber"],
  ["Buyer email", "buyerEmail", "buyerEmail"],
  ["Consignee email", "consigneeEmail", "consigneeEmail"],
  ["GST number", "gstNumber", "gstNumber"],
  ["Dispatch date", "dispatchDate", "dispatchDate", "date"],
  ["Courier dispatch date", "logisticsDispatchDate", "logisticsDispatchDate", "date"],
  ["Last delivery date", "lastDeliveryDate", "lastDeliveryDate", "date"],
  ["Delivered date", "deliveredDate", "deliveredDate", "date"],
  ["Freight charges", "freightCharges", "freightCharges", "num"],
  ["Packaging cost", "packagingCost", "packagingCost", "num"],
  ["Commission", "commission", "commission", "num"],
  ["Selling price", "sellingPrice", "sellingPrice", "num"],
  ["Quantity", "quantity", "quantity", "num"],
  ["Warranty", "warranty", "warranty"],
  ["Care pack upgrade", "carePackUpgrade", "carePackUpgrade", "num"],
  ["Care pack price", "carePackUpgradePrice", "carePackUpgradePrice", "num"],
  ["Item note", "itemRemarks", "itemRemarks"],
  ["Technician", "technicianName", "technicianName"],
  ["Technician contact", "technicianContact", "technicianContact"],
  ["Installation charges", "installationCharges", "installationCharges", "num"],
  ["Installation remarks", "installationRemarks", "installationRemarks"],
  ["Installation date", "installationDate", "installationDate", "date"],
];

/**
 * What changed between an order's current values and the values being saved (same field names as
 * updateDispatchItem's `current` / `merged`). Only stage-like changes are returned, not every field edit.
 */
export function diffOrderChanges(current, merged) {
  const out = [];
  if (!same(current.status, merged.status)) {
    out.push({ type: "status_changed", title: "Status changed", detail: `${current.status || "-"} → ${merged.status || "-"}` });
  }
  if (merged.invoiceNumber && !same(current.invoiceNumber, merged.invoiceNumber)) {
    out.push({ type: "invoice_updated", title: "Invoice details added", detail: `Invoice ${merged.invoiceNumber}` });
  } else if (merged.invoiceFilename && !same(current.invoiceFilename, merged.invoiceFilename)) {
    out.push({ type: "invoice_updated", title: "Invoice file uploaded" });
  }
  if (merged.ewayBillNumber && !same(current.ewayBillNumber, merged.ewayBillNumber)) {
    out.push({ type: "eway_added", title: "E-way bill added", detail: String(merged.ewayBillNumber) });
  }
  if (!same(current.gemBillUploaded, merged.gemBillUploaded) && merged.gemBillUploaded) {
    out.push({ type: "gem_bill", title: `GeM bill marked ${merged.gemBillUploaded === "Yes" ? "uploaded" : "not uploaded"}` });
  }
  if (!same(current.courierPartner, merged.courierPartner) || !same(current.trackingId, merged.trackingId) || !same(current.logisticsStatus, merged.logisticsStatus)) {
    const bits = [merged.courierPartner && `Courier ${merged.courierPartner}`, merged.trackingId && `Tracking ${merged.trackingId}`, merged.logisticsStatus && `Status ${merged.logisticsStatus}`].filter(Boolean);
    out.push({ type: "logistics_updated", title: "Logistics updated", detail: bits.join(" · ") || null });
  }
  if (merged.remarks !== undefined && !same(current.remarks, merged.remarks)) {
    out.push({ type: "remarks_updated", title: "Order remarks updated", detail: String(merged.remarks || "(cleared)").slice(0, 200) });
  }
  if (merged.podFilename && !same(current.podFilename, merged.podFilename)) {
    out.push({ type: "pod_uploaded", title: "Proof of delivery uploaded" });
  }
  if (!same(current.installationStatus, merged.installationStatus) && merged.installationStatus) {
    out.push({ type: "installation_updated", title: "Installation status changed", detail: `${current.installationStatus || "-"} → ${merged.installationStatus}` });
  } else if (merged.scheduledDate && when(current.scheduledDate) !== when(merged.scheduledDate)) {
    out.push({ type: "installation_updated", title: "Installation scheduled", detail: when(merged.scheduledDate) });
  }
  // Every other detail of the order / its item: who changed which field, from what to what.
  for (const [label, currentKey, mergedKey, kind] of EDIT_FIELDS) {
    const before = current[currentKey];
    const after = merged[mergedKey];
    if (after === undefined) continue;
    const changed = kind === "date" ? when(before) !== when(after)
      : kind === "num" ? !sameNumber(before, after)
      : !same(before, after);
    if (!changed) continue;
    const show = (v) => (v == null || v === "" ? "(empty)" : kind === "date" ? when(v) : String(v).replace(/\s+/g, " ").trim().slice(0, 160));
    out.push({ type: "order_edited", title: `${label} changed`, detail: `${show(before)} → ${show(after)}` });
  }
  return out;
}

/** Record every stage-like change of one order update. Never throws, never awaited by callers. */
export function recordOrderChanges({ companyGuid, orderGuid, actor, current, merged }) {
  const changes = diffOrderChanges(current, merged);
  return Promise.all(changes.map((c) => recordOrderEvent({ companyGuid, orderGuid, type: c.type, title: c.title, detail: c.detail, actor })));
}
