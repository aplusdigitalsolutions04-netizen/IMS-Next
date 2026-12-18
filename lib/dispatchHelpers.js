import { randomUUID, createHash } from "crypto";
import { safeStr, safeDate, toBit, normalizeBusinessStatus, normalizeLogisticsStatus } from "@/lib/helpers";
import { handleOrderUpdates, createNotification } from "@/lib/notifications";
import { recordOrderChanges } from "@/lib/orderEvents";
import { closePodFollowUp } from "@/lib/podFollowUp";
import { createMailTasksForDispatch, createMailTaskForDelivery } from "@/lib/orderMailTasks";
import { sendDispatchNoticeSoon } from "@/lib/whatsapp/dispatchNotice";
import { ensureOrderItemsCarePackColumns } from "@/lib/carePackMigration";
import { ensureDeliveredDateColumn } from "@/lib/orderLogisticsMigration";
import { consumeNonSerializedBatch, releaseNonSerializedBatch } from "@/lib/nonSerializedBatchHelpers";

// MySQL's GET_LOCK() rejects any name over 64 characters — companyGuid alone
// (36 chars) plus a long numeric/GeM Order ID easily blew past that (e.g.
// "dispatch_order:<36-char-guid>:2132435465768"), throwing instead of
// serializing the two concurrent-insert race the lock exists to prevent.
// Hashing keeps the key both short and deterministic (same
// companyGuid+orderId always locks the same key) without needing to trim
// the order ID itself, which could collide two different long order IDs.
function orderLockKey(companyGuid, safeOrderId) {
  return `do:${createHash("sha1").update(`${companyGuid}:${safeOrderId}`).digest("hex")}`;
}

// Ported verbatim from Backend4/dispatchRoutes.js's `createDispatchInline` —
// inline replacement for sp_dispatch_create_v2 (avoids stored-procedure collation issues).
export async function createDispatchInline(conn, p) {
  await ensureOrderItemsCarePackColumns();
  const [serialRows] = await conn.query(
    "SELECT serialStatus, serialNumber, itemVariantId FROM inventorystockinserial WHERE guid = ? AND companyGuid = ? FOR UPDATE",
    [p.serialId, p.companyGuid]
  );
  if (!serialRows.length) return { success: false, message: "Serial not found" };
  if (serialRows[0].serialStatus !== "Available") return { success: false, message: "Serial is not available" };

  const serialValue = serialRows[0].serialNumber;
  // inventorystockinserial has no separate modelGuid column — only
  // itemVariantId. order_items keeps both modelGuid and itemVariantId
  // columns (see the INSERT below), but they're always the same value in
  // this codebase's convention (see e.g. the confirm-draft-order route's
  // "the picker's modelGuid is an itemVariantId" note), so double it up here.
  const itemVariantId = serialRows[0].itemVariantId;
  const modelGuid = itemVariantId;

  await conn.query("UPDATE inventorystockinserial SET serialStatus = 'Dispatched' WHERE guid = ? AND companyGuid = ?", [p.serialId, p.companyGuid]);

  const safeCustomer = safeStr(p.customerName, "") || "";
  const safeOrderId = safeCustomer || `TEMP-${Date.now()}`;
  let orderId = null;

  // The dedup check below isn't backed by a DB unique constraint (it OR-matches
  // on either orderid or customerName, which isn't expressible as one) and
  // `SELECT ... FOR UPDATE` can't lock a row that doesn't exist yet — so two
  // concurrent dispatches for the same new customer/order could both see "no
  // existing order" and both INSERT, creating duplicate `orders` rows that
  // corrupt downstream payment/return rollups. A session-scoped named lock
  // keyed on the same identifier serializes concurrent attempts for that
  // specific order without needing a schema migration.
  const lockKey = orderLockKey(p.companyGuid, safeOrderId);
  await conn.query("SELECT GET_LOCK(?, 10)", [lockKey]);
  try {
    const [orderRows] = await conn.query(
      "SELECT guid FROM orders WHERE (orderid = ? OR customerName = ?) AND isDeleted = 0 AND companyGuid = ? LIMIT 1",
      [safeOrderId, safeCustomer, p.companyGuid]
    );
    if (orderRows.length) {
      orderId = orderRows[0].guid;
      // Another item added to an order that already exists: its remark is not lost. It becomes the order's remarks when
      // there are none, or is added on a new line (unless that text is already there).
      const note = String(p.remarks || "").trim();
      if (note) {
        await conn.query(
          `UPDATE orders SET remarks = CASE WHEN remarks IS NULL OR remarks = '' THEN ? WHEN INSTR(remarks, ?) > 0 THEN remarks ELSE CONCAT(remarks, CHAR(10), ?) END WHERE guid = ?`,
          [note, note, note, orderId]
        );
      }
    } else {
      orderId = randomUUID();
      await conn.query(
        `INSERT INTO orders
           (guid,companyGuid,orderid,platform,customerName,consigneeName,buyerEmail,consigneeEmail,
            paymentAuthorityEmail,address,shippingAddress,dispatchedBy,status,gemOrderType,
            bidNumber,orderDate,gstNumber,contactNumber,altContactNumber,orderVerified,
            packagingCost,commission,freightCharges,remarks,dispatchDate,buyerAddress,platformFields)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,NOW(),?,?)`,
        [orderId, p.companyGuid, safeOrderId, p.firmName, safeCustomer, p.consigneeName || null, p.buyerEmail || null,
          p.consigneeEmail || null, p.paymentAuthorityEmail || null, p.address || null, p.shippingAddress || null,
          p.user || "System", normalizeBusinessStatus(p.status || "Pending"), p.gemOrderType || null,
          p.bidNumber || null, safeDate(p.orderDate), p.gstNumber || null, p.contactNumber || null,
          p.altContactNumber || null, p.orderVerified || "No", p.packagingCost || 0, p.commission || 0,
          p.freightCharges || 0, p.remarks || null, p.buyerAddress || null, p.platformFields || null]
      );
      await conn.query(
        `INSERT INTO order_logistics
           (orderGuid,companyGuid,courierPartner,trackingId,logisticsStatus,logisticsDispatchDate,podFilename,lastDeliveryDate)
         VALUES (?,?,?,?,?,?,?,?)`,
        [orderId, p.companyGuid, p.courierPartner || null, p.trackingId || null,
          normalizeLogisticsStatus(p.logisticsStatus), safeDate(p.logisticsDispatchDate),
          p.podFilename || null, safeDate(p.lastDeliveryDate)]
      );
      await conn.query(
        `INSERT INTO order_installations
           (orderGuid,companyGuid,installationRequired,installationStatus,technicianName,technicianContact,
            installationCharges,installationRemarks,scheduledDate)
         VALUES (?,?,?,?,?,?,?,?,?)`,
        [orderId, p.companyGuid, p.installationRequired || "No", p.installationStatus || null,
          p.technicianName || null, p.technicianContact || null,
          p.installationCharges || 0, p.installationRemarks || null, safeDate(p.scheduledDate)]
      );
    }
  } finally {
    await conn.query("SELECT RELEASE_LOCK(?)", [lockKey]);
  }

  const dispatchGuid = randomUUID();
  await conn.query(
    `INSERT INTO order_items
       (guid,companyGuid,orderGuid,serialNumberGuid,modelGuid,itemVariantId,sellingPrice,warranty,contractFilename,carePackUpgrade,carePackUpgradePrice)
     VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    [dispatchGuid, p.companyGuid, orderId, p.serialId, modelGuid, itemVariantId,
      p.sellingPrice || 0, p.warranty || null, p.contractFilename || null,
      p.carePackUpgrade || null, p.carePackUpgradePrice || null]
  );

  await conn.query(
    `INSERT INTO serialmovements
       (guid,companyGuid,serialNumberGuid,serialValue,dispatchGuid,actionType,status,
        platform,orderid,createdBy,notes,createdAt)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,NOW())`,
    [randomUUID(), p.companyGuid, p.serialId, serialValue, dispatchGuid,
      "Dispatched", "Dispatched", p.firmName || null, safeOrderId,
      p.user || "System", `Assigned to order ${safeOrderId}`]
  );

  return { success: true, message: "Success", dispatchGuid, orderId };
}

// Same order-creation shape as createDispatchInline, but for a non-serialized
// item picked from Item Master (inventoryitemvariant / inventoryvariantstock —
// the same catalog Stationery stock-out uses) instead of the printer Models
// catalog: decrements inventoryvariantstock.availablePCS by p.quantity
// (following combo-mapping the same way SaveStockOut does) instead of pinning
// a specific serial, and writes a single order_item carrying that quantity
// (with itemVariantId set directly, plus a human-readable label in `remarks`).
export async function createNonSerializedDispatchInline(conn, p) {
  const [variantRows] = await conn.query(
    "SELECT v.itemVariantId, v.variantName, i.itemName FROM inventoryitemvariant v JOIN inventoryitemmaster i ON v.itemId = i.itemId WHERE v.itemVariantId = ? AND v.isDeleted = 0",
    [p.itemVariantId]
  );
  if (!variantRows.length) return { success: false, message: "Item not found" };
  const quantity = Number(p.quantity) || 1;
  const itemLabel = variantRows[0].itemName === "SYSTEM_COMBOS" ? variantRows[0].variantName : `${variantRows[0].itemName} — ${variantRows[0].variantName}`;

  const [comboComponents] = await conn.query(
    "SELECT childVariantId, quantity FROM inventorycombomapping WHERE parentVariantId = ? AND isDeleted = 0",
    [p.itemVariantId]
  );

  if (comboComponents.length > 0) {
    for (const comp of comboComponents) {
      const totalChildQty = comp.quantity * quantity;
      const [result] = await conn.query(
        "UPDATE inventoryvariantstock SET availablePCS = availablePCS - ? WHERE itemVariantId = ? AND availablePCS >= ?",
        [totalChildQty, comp.childVariantId, totalChildQty]
      );
      if (result.affectedRows === 0) {
        const [[stockRow]] = await conn.query("SELECT availablePCS FROM inventoryvariantstock WHERE itemVariantId = ?", [comp.childVariantId]);
        return { success: false, message: stockRow ? `Not enough stock for combo component — have ${stockRow.availablePCS}, need ${totalChildQty}` : "Stock record not found for combo component" };
      }
      await consumeNonSerializedBatch(conn, comp.childVariantId, totalChildQty);
    }
  } else {
    const [result] = await conn.query(
      "UPDATE inventoryvariantstock SET availablePCS = availablePCS - ? WHERE itemVariantId = ? AND availablePCS >= ?",
      [quantity, p.itemVariantId, quantity]
    );
    if (result.affectedRows === 0) {
      const [[stockRow]] = await conn.query("SELECT availablePCS FROM inventoryvariantstock WHERE itemVariantId = ?", [p.itemVariantId]);
      return { success: false, message: stockRow ? `Not enough stock — only ${stockRow.availablePCS} available` : "Stock record not found for this item" };
    }
    await consumeNonSerializedBatch(conn, p.itemVariantId, quantity);
  }

  const safeCustomer = safeStr(p.customerName, "") || "";
  const safeOrderId = safeCustomer || `TEMP-${Date.now()}`;
  let orderId = null;

  // Same duplicate-order race and same fix as createDispatchInline above —
  // see the comment there for why a named lock instead of FOR UPDATE.
  const lockKey = orderLockKey(p.companyGuid, safeOrderId);
  await conn.query("SELECT GET_LOCK(?, 10)", [lockKey]);
  try {
    const [orderRows] = await conn.query(
      "SELECT guid FROM orders WHERE (orderid = ? OR customerName = ?) AND isDeleted = 0 AND companyGuid = ? LIMIT 1",
      [safeOrderId, safeCustomer, p.companyGuid]
    );
    if (orderRows.length) {
      orderId = orderRows[0].guid;
      // Another item added to an order that already exists: its remark is not lost. It becomes the order's remarks when
      // there are none, or is added on a new line (unless that text is already there).
      const note = String(p.remarks || "").trim();
      if (note) {
        await conn.query(
          `UPDATE orders SET remarks = CASE WHEN remarks IS NULL OR remarks = '' THEN ? WHEN INSTR(remarks, ?) > 0 THEN remarks ELSE CONCAT(remarks, CHAR(10), ?) END WHERE guid = ?`,
          [note, note, note, orderId]
        );
      }
    } else {
      orderId = randomUUID();
      await conn.query(
        `INSERT INTO orders
           (guid,companyGuid,orderid,platform,customerName,consigneeName,buyerEmail,consigneeEmail,
            paymentAuthorityEmail,address,shippingAddress,dispatchedBy,status,gemOrderType,
            bidNumber,orderDate,gstNumber,contactNumber,altContactNumber,orderVerified,
            packagingCost,commission,freightCharges,remarks,dispatchDate,buyerAddress,platformFields)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,NOW(),?,?)`,
        [orderId, p.companyGuid, safeOrderId, p.firmName, safeCustomer, p.consigneeName || null, p.buyerEmail || null,
          p.consigneeEmail || null, p.paymentAuthorityEmail || null, p.address || null, p.shippingAddress || null,
          p.user || "System", normalizeBusinessStatus(p.status || "Pending"), p.gemOrderType || null,
          p.bidNumber || null, safeDate(p.orderDate), p.gstNumber || null, p.contactNumber || null,
          p.altContactNumber || null, p.orderVerified || "No", p.packagingCost || 0, p.commission || 0,
          p.freightCharges || 0, p.remarks || null, p.buyerAddress || null, p.platformFields || null]
      );
      await conn.query(
        `INSERT INTO order_logistics
           (orderGuid,companyGuid,courierPartner,trackingId,logisticsStatus,logisticsDispatchDate,podFilename,lastDeliveryDate)
         VALUES (?,?,?,?,?,?,?,?)`,
        [orderId, p.companyGuid, p.courierPartner || null, p.trackingId || null,
          normalizeLogisticsStatus(p.logisticsStatus), safeDate(p.logisticsDispatchDate),
          p.podFilename || null, safeDate(p.lastDeliveryDate)]
      );
      await conn.query(
        `INSERT INTO order_installations
           (orderGuid,companyGuid,installationRequired,installationStatus,technicianName,technicianContact,
            installationCharges,installationRemarks,scheduledDate)
         VALUES (?,?,?,?,?,?,?,?,?)`,
        [orderId, p.companyGuid, p.installationRequired || "No", p.installationStatus || null,
          p.technicianName || null, p.technicianContact || null,
          p.installationCharges || 0, p.installationRemarks || null, safeDate(p.scheduledDate)]
      );
    }
  } finally {
    await conn.query("SELECT RELEASE_LOCK(?)", [lockKey]);
  }

  const dispatchGuid = randomUUID();
  await conn.query(
    `INSERT INTO order_items
       (guid,companyGuid,orderGuid,itemVariantId,sellingPrice,quantity,warranty,contractFilename,remarks)
     VALUES (?,?,?,?,?,?,?,?,?)`,
    [dispatchGuid, p.companyGuid, orderId, p.itemVariantId,
      p.sellingPrice || 0, quantity, p.warranty || null, p.contractFilename || null, itemLabel]
  );

  return { success: true, message: "Success", dispatchGuid, orderId };
}

// Ported verbatim from Backend4/dispatchRoutes.js's `updateDispatchItem` —
// merges partial `fields` onto the current row, then calls sp_dispatch_update_v2.
export async function updateDispatchItem(pool, itemId, fields, user, companyGuid) {
  await ensureDeliveredDateColumn();
  const [currentRows] = await pool.query(`
    SELECT
        oi.guid as id, oi.serialNumberGuid as serialGuid, oi.modelGuid, oi.itemVariantId, oi.sellingPrice, oi.warranty, oi.quantity, oi.contractFilename, oi.warrantyStartDate as itemWarrantyStartDate,
        oi.carePackUpgrade, oi.carePackUpgradePrice, oi.remarks as itemRemarks,
        o.guid as _orderId, o.orderid, o.platform, o.orderDate, o.dispatchDate, o.dispatchedBy, o.status,
        o.gemOrderType, o.bidNumber, o.customerName as customer, o.consigneeName, o.buyerEmail, o.consigneeEmail,
        o.paymentAuthorityEmail,
        o.shippingAddress, o.address, o.buyerAddress, o.gstNumber, o.contactNumber, o.altContactNumber, o.invoiceNumber,
        o.invoiceDate, o.warrantyStartDate, o.invoiceFilename, o.ewayBillNumber, o.ewayBillFilename, o.gemBillUploaded, o.freightCharges,
        o.packagingCost, o.commission, o.orderVerified, o.remarks, o.cancellationReason as cancelReason,
        o.cancelledBy, o.cancelledAt, o.isDeleted, o.rowColor, o.tags,
        ol.courierPartner, ol.trackingId, ol.logisticsStatus, ol.logisticsDispatchDate, ol.podFilename, ol.lastDeliveryDate, ol.deliveredDate,
        ins.installationRequired, ins.installationStatus, ins.technicianName, ins.technicianContact,
        ins.installationCharges, ins.installationRemarks, ins.scheduledDate, ins.installationDate
    FROM order_items oi
    JOIN orders o ON oi.orderGuid = o.guid
    LEFT JOIN order_logistics ol ON o.guid = ol.orderGuid
    LEFT JOIN order_installations ins ON o.guid = ins.orderGuid
    WHERE oi.guid = ? AND oi.companyGuid = ? AND o.companyGuid = ?
  `, [itemId, companyGuid, companyGuid]);

  if (currentRows.length === 0) {
    throw new Error("Dispatch item not found");
  }

  const current = currentRows[0];

  const merged = {
    serialId: fields.serialId !== undefined ? fields.serialId : (fields.serialGuid !== undefined ? fields.serialGuid : current.serialGuid),
    firmName: fields.firmName || fields.platform || current.platform || current.firmName,
    customerName: fields.customerName || fields.customer || current.customer || current.customerName,
    address: fields.address !== undefined ? fields.address : current.address,
    shippingAddress: fields.shippingAddress !== undefined ? fields.shippingAddress : current.shippingAddress,
    user: user || fields.user || fields.dispatchedBy || current.dispatchedBy || "System",
    sellingPrice: fields.sellingPrice !== undefined ? fields.sellingPrice : current.sellingPrice,
    status: fields.status !== undefined ? fields.status : current.status,
    dispatchDate: fields.dispatchDate !== undefined ? fields.dispatchDate : current.dispatchDate,
    courierPartner: fields.courierPartner !== undefined ? fields.courierPartner : current.courierPartner,
    logisticsDispatchDate: fields.logisticsDispatchDate !== undefined ? fields.logisticsDispatchDate : current.logisticsDispatchDate,
    trackingId: fields.trackingId !== undefined ? fields.trackingId : current.trackingId,
    freightCharges: fields.freightCharges !== undefined ? fields.freightCharges : current.freightCharges,
    logisticsStatus: fields.logisticsStatus !== undefined ? fields.logisticsStatus : current.logisticsStatus,
    podFilename: fields.podFilename !== undefined ? fields.podFilename : current.podFilename,
    invoiceNumber: fields.invoiceNumber !== undefined ? fields.invoiceNumber : current.invoiceNumber,
    ewayBillNumber: fields.ewayBillNumber !== undefined ? fields.ewayBillNumber : current.ewayBillNumber,
    gemBillUploaded: fields.gemBillUploaded !== undefined ? fields.gemBillUploaded : current.gemBillUploaded,
    invoiceFilename: fields.invoiceFilename !== undefined ? fields.invoiceFilename : current.invoiceFilename,
    installationRequired: fields.installationRequired !== undefined ? fields.installationRequired : current.installationRequired,
    installationStatus: fields.installationStatus !== undefined ? fields.installationStatus : current.installationStatus,
    technicianName: fields.technicianName !== undefined ? fields.technicianName : current.technicianName,
    technicianContact: fields.technicianContact !== undefined ? fields.technicianContact : current.technicianContact,
    installationCharges: fields.installationCharges !== undefined ? fields.installationCharges : current.installationCharges,
    installationRemarks: fields.installationRemarks !== undefined ? fields.installationRemarks : current.installationRemarks,
    scheduledDate: fields.scheduledDate !== undefined ? fields.scheduledDate : current.scheduledDate,
    installationDate: fields.installationDate !== undefined ? fields.installationDate : current.installationDate,
    packagingCost: fields.packagingCost !== undefined ? fields.packagingCost : current.packagingCost,
    commission: fields.commission !== undefined ? fields.commission : current.commission,
    ewayBillFilename: fields.ewayBillFilename !== undefined ? fields.ewayBillFilename : current.ewayBillFilename,
    contactNumber: fields.contactNumber !== undefined ? fields.contactNumber : current.contactNumber,
    altContactNumber: fields.altContactNumber !== undefined ? fields.altContactNumber : current.altContactNumber,
    buyerEmail: fields.buyerEmail !== undefined ? fields.buyerEmail : current.buyerEmail,
    consigneeEmail: fields.consigneeEmail !== undefined ? fields.consigneeEmail : current.consigneeEmail,
    consigneeName: fields.consigneeName !== undefined ? fields.consigneeName : current.consigneeName,
    gstNumber: fields.gstNumber !== undefined ? fields.gstNumber : current.gstNumber,
    contractFilename: fields.contractFilename !== undefined ? fields.contractFilename : (fields.contractFile !== undefined ? fields.contractFile : current.contractFilename),
    remarks: fields.remarks !== undefined ? fields.remarks : current.remarks,
    // Per-item note (order_items.remarks) — kept separate from `remarks`
    // above, which is the order-level note (see the block comment on the
    // order_items UPDATE below).
    itemRemarks: fields.itemRemarks !== undefined ? fields.itemRemarks : current.itemRemarks,
    warranty: fields.warranty !== undefined ? fields.warranty : current.warranty,
    lastDeliveryDate: fields.lastDeliveryDate !== undefined ? fields.lastDeliveryDate : current.lastDeliveryDate,
    deliveredDate: fields.deliveredDate !== undefined ? fields.deliveredDate : current.deliveredDate,
    buyerAddress: fields.buyerAddress !== undefined ? fields.buyerAddress : current.buyerAddress,
    carePackUpgrade: fields.carePackUpgrade !== undefined ? fields.carePackUpgrade : current.carePackUpgrade,
    carePackUpgradePrice: fields.carePackUpgradePrice !== undefined ? fields.carePackUpgradePrice : current.carePackUpgradePrice,
    // Only meaningful for a non-serialized order item (current.serialGuid
    // null) — a serialized item always represents exactly one physical
    // unit, so its quantity is never editable from the UI and this just
    // round-trips the existing value for that case.
    quantity: fields.quantity !== undefined ? fields.quantity : current.quantity,
  };

  const finalStatus = normalizeBusinessStatus(merged.status);
  const finalLogisticsStatus = normalizeLogisticsStatus(merged.logisticsStatus);
  const installReqBit = toBit(merged.installationRequired) ? "Yes" : "No";
  const installStatusBit = toBit(merged.installationRequired) ? (merged.installationStatus || "Pending") : null;
  const orderGuid = current._orderId;

  // sp_dispatch_update_v2 was still written against the legacy `serials`
  // table (retired, always empty now — every serial lives in
  // inventorystockinserial) and its serialmovements INSERTs never included
  // companyGuid (NOT NULL, no default) — so any serial reassignment through
  // this path always failed with "Field 'companyGuid' doesn't have a
  // default value". Inlined here instead, same as sp_dispatch_create_v2 was
  // in createDispatchInline above, against the current schema and properly
  // company-scoped throughout.
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    if (merged.serialId && String(merged.serialId) !== String(current.serialGuid)) {
      const [[newSerial]] = await conn.query(
        "SELECT serialNumber, itemVariantId FROM inventorystockinserial WHERE guid = ? AND companyGuid = ? FOR UPDATE",
        [merged.serialId, companyGuid]
      );
      if (!newSerial) throw new Error("Selected serial number not found");

      let oldSerialValue = null;
      if (current.serialGuid) {
        const [[oldSerial]] = await conn.query(
          "SELECT serialNumber FROM inventorystockinserial WHERE guid = ? AND companyGuid = ?",
          [current.serialGuid, companyGuid]
        );
        oldSerialValue = oldSerial?.serialNumber || null;
        await conn.query(
          "UPDATE inventorystockinserial SET serialStatus = 'Available' WHERE guid = ? AND companyGuid = ? AND serialStatus = 'Dispatched'",
          [current.serialGuid, companyGuid]
        );
        await conn.query(
          `INSERT INTO serialmovements (guid, companyGuid, serialNumberGuid, serialValue, dispatchGuid, actionType, status, platform, orderid, createdBy, notes, createdAt)
           VALUES (UUID(), ?, ?, ?, NULL, 'ReassignedOut', 'Available', ?, ?, ?, ?, NOW())`,
          [companyGuid, current.serialGuid, oldSerialValue || "", merged.firmName, merged.customerName, merged.user, `Removed from order ${merged.customerName} during serial reassignment`]
        );
      }

      await conn.query(
        "UPDATE inventorystockinserial SET serialStatus = 'Dispatched' WHERE guid = ? AND companyGuid = ?",
        [merged.serialId, companyGuid]
      );
      await conn.query(
        `INSERT INTO serialmovements (guid, companyGuid, serialNumberGuid, serialValue, dispatchGuid, actionType, status, platform, orderid, createdBy, notes, createdAt)
         VALUES (UUID(), ?, ?, ?, ?, 'ReassignedIn', 'Dispatched', ?, ?, ?, ?, NOW())`,
        [companyGuid, merged.serialId, newSerial.serialNumber, itemId, merged.firmName, merged.customerName, merged.user, `Assigned to order ${merged.customerName} during serial reassignment`]
      );

      await conn.query(
        "UPDATE order_items SET serialNumberGuid = ?, modelGuid = ? WHERE guid = ? AND companyGuid = ?",
        [merged.serialId, newSerial.itemVariantId, itemId, companyGuid]
      );
    }

    // Quantity is only ever sent for a non-serialized item (the edit UI
    // never renders a quantity field for a serialized row — see
    // OrderDetailModal.jsx) — but re-check server-side rather than trust
    // that, since a serialized item's "1 physical unit" quantity must never
    // silently drift. Non-combo and combo items consume/release the same
    // way createNonSerializedDispatchInline does when the order was first
    // created, just in whichever direction the new quantity moves.
    if (!current.serialGuid && current.itemVariantId) {
      const newQty = Math.max(1, Number(merged.quantity) || 1);
      const oldQty = Number(current.quantity) || 0;
      const delta = newQty - oldQty;
      if (delta !== 0) {
        const [comboComponents] = await conn.query(
          "SELECT childVariantId, quantity FROM inventorycombomapping WHERE parentVariantId = ? AND isDeleted = 0",
          [current.itemVariantId]
        );
        const targets = comboComponents.length > 0
          ? comboComponents.map((c) => ({ itemVariantId: c.childVariantId, qty: c.quantity * Math.abs(delta) }))
          : [{ itemVariantId: current.itemVariantId, qty: Math.abs(delta) }];

        for (const t of targets) {
          if (delta > 0) {
            const [result] = await conn.query(
              "UPDATE inventoryvariantstock SET availablePCS = availablePCS - ? WHERE itemVariantId = ? AND availablePCS >= ?",
              [t.qty, t.itemVariantId, t.qty]
            );
            if (result.affectedRows === 0) {
              const [[stockRow]] = await conn.query("SELECT availablePCS FROM inventoryvariantstock WHERE itemVariantId = ?", [t.itemVariantId]);
              throw new Error(stockRow ? `Not enough stock to increase quantity — only ${stockRow.availablePCS} available` : "Stock record not found for this item");
            }
            await consumeNonSerializedBatch(conn, t.itemVariantId, t.qty);
          } else {
            await conn.query(
              "UPDATE inventoryvariantstock SET availablePCS = availablePCS + ? WHERE itemVariantId = ?",
              [t.qty, t.itemVariantId]
            );
            await releaseNonSerializedBatch(conn, t.itemVariantId, t.qty);
          }
        }
      }
      merged.quantity = newQty;
    } else {
      merged.quantity = current.quantity;
    }

    await conn.query(
      "UPDATE order_items SET sellingPrice = ?, warranty = ?, contractFilename = ?, carePackUpgrade = ?, carePackUpgradePrice = ?, quantity = ?, remarks = ? WHERE guid = ? AND companyGuid = ?",
      [merged.sellingPrice ?? current.sellingPrice, merged.warranty ?? current.warranty, merged.contractFilename ?? current.contractFilename, merged.carePackUpgrade || null, merged.carePackUpgradePrice || null, merged.quantity, merged.itemRemarks ?? current.itemRemarks ?? null, itemId, companyGuid]
    );

    let effectiveStatus = finalStatus;
    if (finalLogisticsStatus === "Delivered" && effectiveStatus !== "Completed" && effectiveStatus !== "Order Cancelled") {
      effectiveStatus = "Payment Pending";
    }
    // The edit form's "Order ID" field is bound to customerName, but the list
    // and contract lookups display/match on orders.orderid — so when the user
    // changes it without sending an explicit orderid, carry the change over.
    const editedOrderId = String(fields.customerName || "").trim();
    const orderIdChanged = editedOrderId && editedOrderId !== String(current.customer || current.customerName || "").trim();
    const safeOrderId = fields.orderid || fields.orderId || (orderIdChanged ? editedOrderId : null) || current.orderid || merged.customerName || `TEMP-${orderGuid}`;

    await conn.query(
      `UPDATE orders SET
         orderid = ?, platform = IFNULL(?, platform), customerName = IFNULL(?, customerName), address = IFNULL(?, address),
         shippingAddress = IFNULL(?, shippingAddress), buyerAddress = IFNULL(?, buyerAddress), status = IFNULL(?, status),
         dispatchDate = IFNULL(?, dispatchDate), gstNumber = IFNULL(?, gstNumber), contactNumber = IFNULL(?, contactNumber),
         altContactNumber = IFNULL(?, altContactNumber), buyerEmail = IFNULL(?, buyerEmail), consigneeEmail = IFNULL(?, consigneeEmail),
         paymentAuthorityEmail = IFNULL(?, paymentAuthorityEmail), consigneeName = IFNULL(?, consigneeName),
         invoiceNumber = IFNULL(?, invoiceNumber), invoiceFilename = IFNULL(?, invoiceFilename), ewayBillNumber = IFNULL(?, ewayBillNumber),
         ewayBillFilename = IFNULL(?, ewayBillFilename), gemBillUploaded = IFNULL(?, gemBillUploaded), freightCharges = IFNULL(?, freightCharges),
         packagingCost = IFNULL(?, packagingCost), commission = IFNULL(?, commission), remarks = IFNULL(?, remarks)
       WHERE guid = ? AND companyGuid = ?`,
      [
        safeOrderId, merged.firmName || null, merged.customerName || null, safeStr(merged.address), safeStr(merged.shippingAddress), safeStr(merged.buyerAddress),
        effectiveStatus || null, safeDate(merged.dispatchDate), merged.gstNumber || null, merged.contactNumber || null, merged.altContactNumber || null,
        merged.buyerEmail || null, merged.consigneeEmail || null, merged.paymentAuthorityEmail || null, merged.consigneeName || null,
        merged.invoiceNumber || null, merged.invoiceFilename || null, merged.ewayBillNumber || null, merged.ewayBillFilename || null,
        merged.gemBillUploaded || null, merged.freightCharges ?? null, merged.packagingCost ?? null, merged.commission ?? null, merged.remarks || null,
        orderGuid, companyGuid,
      ]
    );

    await conn.query(
      `INSERT INTO order_logistics (orderGuid, companyGuid, courierPartner, trackingId, logisticsStatus, logisticsDispatchDate, podFilename, lastDeliveryDate, deliveredDate)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         deliveredDate = VALUES(deliveredDate),
         courierPartner = IFNULL(VALUES(courierPartner), courierPartner), trackingId = IFNULL(VALUES(trackingId), trackingId),
         logisticsStatus = IFNULL(VALUES(logisticsStatus), logisticsStatus), logisticsDispatchDate = IFNULL(VALUES(logisticsDispatchDate), logisticsDispatchDate),
         podFilename = IFNULL(VALUES(podFilename), podFilename), lastDeliveryDate = IFNULL(VALUES(lastDeliveryDate), lastDeliveryDate)`,
      [orderGuid, companyGuid, merged.courierPartner || null, merged.trackingId || null, finalLogisticsStatus || null, safeDate(merged.logisticsDispatchDate), merged.podFilename || null, safeDate(merged.lastDeliveryDate), safeDate(merged.deliveredDate)]
    );
    // the POD is in: the "Upload POD" task made when the courier showed Delivered is closed (after this change is saved)
    if (merged.podFilename && String(merged.podFilename).trim()) setTimeout(() => closePodFollowUp(orderGuid), 1500);

    await conn.query(
      `INSERT INTO order_installations (orderGuid, companyGuid, installationRequired, installationStatus, technicianName, technicianContact, installationCharges, installationRemarks, scheduledDate, installationDate)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         installationRequired = IFNULL(VALUES(installationRequired), installationRequired), installationStatus = IFNULL(VALUES(installationStatus), installationStatus),
         technicianName = IFNULL(VALUES(technicianName), technicianName), technicianContact = IFNULL(VALUES(technicianContact), technicianContact),
         installationCharges = IFNULL(VALUES(installationCharges), installationCharges), installationRemarks = IFNULL(VALUES(installationRemarks), installationRemarks),
         scheduledDate = IFNULL(VALUES(scheduledDate), scheduledDate), installationDate = IFNULL(VALUES(installationDate), installationDate)`,
      [orderGuid, companyGuid, installReqBit, installStatusBit, merged.technicianName || null, merged.technicianContact || null, merged.installationCharges || 0, merged.installationRemarks || null, safeDate(merged.scheduledDate), safeDate(merged.installationDate)]
    );

    await conn.commit();
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }

  // The "sent back" note is only for as long as the order waits in Billing: once it has moved on, it goes.
  try { await pool.query("UPDATE orders SET sendBackReason = NULL, sendBackBy = NULL, sendBackAt = NULL WHERE guid = ? AND companyGuid = ? AND sendBackReason IS NOT NULL AND status <> 'Send for Billing'", [orderGuid, companyGuid]); } catch { /* column appears with the first send-back */ }

  let updateQ = "UPDATE orders SET ";
  let updateParams = [];
  if (fields.paymentAuthorityEmail !== undefined) { updateQ += "paymentAuthorityEmail = ?, "; updateParams.push(fields.paymentAuthorityEmail); }
  if (fields.invoiceNumber !== undefined) { updateQ += "invoiceNumber = ?, "; updateParams.push(fields.invoiceNumber); }
  if (fields.invoiceDate !== undefined) { updateQ += "invoiceDate = ?, "; updateParams.push(safeDate(fields.invoiceDate)); }
  // The order's remarks (the note typed in New Dispatch). Set here, not in the IFNULL update above, so it can also be cleared.
  if (fields.remarks !== undefined) { updateQ += "remarks = ?, "; updateParams.push(String(fields.remarks || "").trim().slice(0, 2000) || null); }
  if (fields.warrantyStartDate !== undefined) { updateQ += "warrantyStartDate = ?, "; updateParams.push(safeDate(fields.warrantyStartDate) || null); }
  if (fields.buyerAddress !== undefined) { updateQ += "buyerAddress = ?, "; updateParams.push(fields.buyerAddress); }
  // The main UPDATE above never wrote these order-level fields (and its
  // IFNULL(?, col) form can't clear a value either), so edits to them from
  // Order Processing silently didn't persist.
  if (fields.gemOrderType !== undefined) { updateQ += "gemOrderType = ?, "; updateParams.push(fields.gemOrderType || null); }
  if (fields.bidNumber !== undefined) { updateQ += "bidNumber = ?, "; updateParams.push(fields.bidNumber || null); }
  if (fields.orderDate) { updateQ += "orderDate = ?, "; updateParams.push(safeDate(fields.orderDate)); }
  for (const col of ["contactNumber", "altContactNumber", "buyerEmail", "consigneeEmail", "consigneeName", "gstNumber"]) {
    if (fields[col] !== undefined) { updateQ += `${col} = ?, `; updateParams.push(fields[col] || null); }
  }

  if (updateParams.length > 0) {
    updateQ = updateQ.slice(0, -2) + " WHERE guid = ? AND companyGuid = ?";
    updateParams.push(current._orderId, companyGuid);
    await pool.query(updateQ, updateParams);
  }

  try {
    await handleOrderUpdates(pool, current, merged, itemId, companyGuid);
  } catch (notifErr) {
    console.error("Error sending order updates notifications:", notifErr);
  }
  // Timeline: who changed which stage, and when (fire-and-forget; never affects the update).
  recordOrderChanges({ companyGuid, orderGuid: current._orderId, actor: merged.user, current, merged });
  // Dispatch: once the courier and tracking ID are saved, the client tracking mail and any brand warranty mail become
  // due as "mail tasks" (nothing is sent; someone previews and sends them from the order's Email tab).
  if (merged.trackingId && (current.trackingId !== merged.trackingId || current.courierPartner !== merged.courierPartner)) {
    // awaited: the screen opens the mail preview right after the save, so the tasks must already be there
    try { await createMailTasksForDispatch({ companyGuid, orderGuid: current._orderId, actor: merged.user }); }
    catch (err) { console.error("[mail tasks]", err.message); }
    // the customer gets the dispatch details (courier, tracking id, tracking link) on WhatsApp, on every number of the order
    sendDispatchNoticeSoon(current._orderId);
  }
  // Delivered: the customer's "order delivered" mail becomes due (a preview-then-send task, only for the platforms the Admin switched it on for)
  if (finalLogisticsStatus === "Delivered" && normalizeLogisticsStatus(current.logisticsStatus) !== "Delivered") {
    try { await createMailTaskForDelivery({ companyGuid, orderGuid: current._orderId, actor: merged.user }); }
    catch (err) { console.error("[mail tasks] delivered:", err.message); }
  }
}

// Reminds Admin/creator once a day when a GeM order's bill hasn't been uploaded
// on the GeM portal and its Last Delivery Date is within the next 3 days.
export async function notifyPendingGemUploads(pool) {
  try {
    const [rows] = await pool.query(`
      SELECT o.guid, o.companyGuid, o.orderid, o.dispatchedBy, ol.lastDeliveryDate
      FROM orders o
      JOIN order_logistics ol ON o.guid = ol.orderGuid AND ol.companyGuid = o.companyGuid
      WHERE o.platform = 'GeM'
        AND o.isDeleted = 0
        AND (o.gemBillUploaded IS NULL OR o.gemBillUploaded != 'Yes')
        AND o.status NOT IN ('Order Cancelled', 'Completed')
        AND ol.lastDeliveryDate IS NOT NULL
        AND DATEDIFF(ol.lastDeliveryDate, CURDATE()) BETWEEN 0 AND 3
    `);
    if (rows.length === 0) return;

    const [alreadyNotified] = await pool.query(
      `SELECT link FROM notifications WHERE type = 'gem-upload-reminder' AND DATE(createdAt) = CURDATE()`
    );
    const notifiedOrderGuids = new Set(alreadyNotified.map((n) => n.link));

    for (const row of rows) {
      if (notifiedOrderGuids.has(row.guid)) continue;

      let creatorGuid = null;
      if (row.dispatchedBy) {
        const [creatorRows] = await pool.query("SELECT userid FROM users WHERE username = ?", [row.dispatchedBy]);
        if (creatorRows.length > 0) creatorGuid = String(creatorRows[0].userid);
      }

      const deliveryDateStr = new Date(row.lastDeliveryDate).toLocaleDateString("en-IN");
      await createNotification(pool, {
        targetRole: "Admin",
        targetUserGuid: creatorGuid,
        title: "GeM Bill Upload Pending",
        message: `Order ${row.orderid}'s bill has not been uploaded on GeM yet. Last Delivery Date: ${deliveryDateStr}. Please upload it soon.`,
        type: "gem-upload-reminder",
        priority: "high",
        link: row.guid,
        companyGuid: row.companyGuid,
      });
    }
  } catch (err) {
    console.error("notifyPendingGemUploads failed:", err.message);
  }
}

// Ported from sp_dispatch_restore, inlined for the same reason
// createDispatchInline/updateDispatchItem already were: it was still written
// against the legacy `serials` table (retired, always empty now — every
// serial lives in inventorystockinserial) and its serialmovements INSERT
// never included companyGuid (NOT NULL, no default) — so restoring a
// cancelled order always failed silently ("SQL ERROR OCCURRED" from the
// procedure's own exit handler, with the real cause swallowed). It also had
// no companyGuid scoping anywhere, a cross-tenant risk the same as the other
// two procedures had before they were inlined.
export async function restoreDispatchItem(pool, itemId, companyGuid) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const [[item]] = await conn.query(
      "SELECT orderGuid, serialNumberGuid FROM order_items WHERE guid = ? AND companyGuid = ? FOR UPDATE",
      [itemId, companyGuid]
    );
    if (!item) throw new Error("Dispatch item not found");

    if (item.serialNumberGuid) {
      await conn.query(
        "UPDATE inventorystockinserial SET serialStatus = 'Dispatched' WHERE guid = ? AND companyGuid = ?",
        [item.serialNumberGuid, companyGuid]
      );
    }

    const [[order]] = await conn.query(
      "SELECT status, platform, orderid FROM orders WHERE guid = ? AND companyGuid = ?",
      [item.orderGuid, companyGuid]
    );
    if (!order) throw new Error("Order not found");
    const [[logistics]] = await conn.query(
      "SELECT logisticsStatus FROM order_logistics WHERE orderGuid = ? AND companyGuid = ?",
      [item.orderGuid, companyGuid]
    );

    // Same status-recovery rule the stored procedure used: a cancelled
    // order doesn't just go back to whatever it was before (that's not
    // tracked), it's re-derived from where its shipment actually stands.
    let newStatus = order.status;
    if (order.status === "Order Cancelled") {
      if (logistics?.logisticsStatus === "Delivered") newStatus = "Payment Pending";
      else if (logistics?.logisticsStatus) newStatus = "Billed";
      else newStatus = "Pending";
    }

    await conn.query(
      "UPDATE orders SET isDeleted = 0, status = ?, cancellationReason = NULL, cancelledBy = NULL, cancelledAt = NULL WHERE guid = ? AND companyGuid = ?",
      [newStatus, item.orderGuid, companyGuid]
    );

    let serialValue = "";
    if (item.serialNumberGuid) {
      const [[serialRow]] = await conn.query(
        "SELECT serialNumber FROM inventorystockinserial WHERE guid = ? AND companyGuid = ?",
        [item.serialNumberGuid, companyGuid]
      );
      serialValue = serialRow?.serialNumber || "";
    }

    await conn.query(
      `INSERT INTO serialmovements (guid, companyGuid, serialNumberGuid, serialValue, dispatchGuid, actionType, status, platform, orderid, createdBy, notes, createdAt)
       VALUES (UUID(), ?, ?, ?, ?, 'Restored', 'Dispatched', ?, ?, ?, ?, NOW())`,
      [companyGuid, item.serialNumberGuid || null, serialValue, itemId, order.platform, order.orderid, "System", `Restored order item #${itemId}`]
    );

    await conn.commit();
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}
