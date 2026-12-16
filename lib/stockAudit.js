import { mysqlPool } from "./db";
import { ensureAuditTable } from "./auditTrail";
import { readableMovementNote, ensureSerialCreatorColumn } from "./serialRules";

// Stock Audit page: who did what to serial numbers and to non-serialized stock, newest first. Nothing is copied: it is read from where each
// change is already recorded (serial movements, activity log, Stock In / Stock Out lines, the audit trail) and merged by date.
// Each source is read with its own filter + LIMIT (offset + page size) and the merged list is cut to the page.

const dayStart = (d) => (/^\d{4}-\d{2}-\d{2}$/.test(String(d || "")) ? `${d} 00:00:00` : null);
const dayEnd = (d) => (/^\d{4}-\d{2}-\d{2}$/.test(String(d || "")) ? `${d} 23:59:59` : null);
const like = (v) => `%${String(v).replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
const parse = (s) => { try { const j = JSON.parse(s); return Array.isArray(j) ? j : []; } catch { return []; } };

/** Small builder: add(sqlFragment, ...params) when value is set. */
function where() {
  const parts = [];
  const params = [];
  return { add: (sql, ...p) => { parts.push(sql); params.push(...p); }, sql: () => (parts.length ? " AND " + parts.join(" AND ") : ""), params };
}

async function pageOf(sources, { page, pageSize }) {
  const need = page * pageSize;
  const results = await Promise.all(sources.map((s) => s(need)));
  const total = results.reduce((a, r) => a + r.total, 0);
  const rows = results.flatMap((r) => r.rows).sort((a, b) => new Date(b.when) - new Date(a.when));
  return { total, rows: rows.slice((page - 1) * pageSize, page * pageSize) };
}

// ------------------------------------------------------------------ serial numbers
export async function serialAudit({ companyGuid, page = 1, pageSize = 25, q, action, user, from, to }) {
  const sources = [];

  // every move of a serial: stocked, dispatched, returned, sold, damaged, deleted, reassigned ...
  sources.push(async (need) => {
    const w = where();
    if (companyGuid) w.add("sm.companyGuid = ?", companyGuid);
    if (dayStart(from)) w.add("sm.createdAt >= ?", dayStart(from));
    if (dayEnd(to)) w.add("sm.createdAt <= ?", dayEnd(to));
    if (q) w.add("(sm.serialValue LIKE ? OR sm.orderid LIKE ? OR sm.invoiceNumber LIKE ?)", like(q), like(q), like(q));
    if (action) w.add("sm.actionType = ?", action === "Stock In" || action === "Re-purchase" || action === "Added" ? "__none__" : action);
    if (user) w.add("sm.createdBy LIKE ?", like(user));
    const [[c]] = await mysqlPool.query(`SELECT COUNT(*) AS n FROM serialmovements sm WHERE 1=1${w.sql()}`, w.params);
    const [rows] = await mysqlPool.query(
      `SELECT sm.guid, sm.createdAt, sm.serialNumberGuid, sm.serialValue, sm.actionType, sm.status, sm.itemCondition, sm.reason, sm.platform, sm.orderid, sm.invoiceNumber, sm.createdBy, sm.notes
         FROM serialmovements sm WHERE 1=1${w.sql()} ORDER BY sm.createdAt DESC LIMIT ?`, [...w.params, need]);
    const guids = [...new Set(rows.map((r) => r.serialNumberGuid).filter(Boolean))];
    const names = {};
    if (guids.length) {
      const [n] = await mysqlPool.query(
        `SELECT s.guid, v.variantName, i.itemName FROM inventorystockinserial s LEFT JOIN inventoryitemvariant v ON s.itemVariantId = v.itemVariantId LEFT JOIN inventoryitemmaster i ON v.itemId = i.itemId WHERE s.guid IN (?)`, [guids]);
      n.forEach((r) => { names[r.guid] = [r.itemName, r.variantName].filter(Boolean).join(" - "); });
    }
    return {
      total: Number(c.n),
      rows: rows.map((r) => ({
        key: `m-${r.guid}`, when: r.createdAt, serialNumber: r.serialValue, item: names[r.serialNumberGuid] || "", action: r.actionType, status: r.status || "",
        ref: [r.orderid && `Order ${r.orderid}`, r.invoiceNumber && `Invoice ${r.invoiceNumber}`, r.platform].filter(Boolean).join(" | "), by: r.createdBy || "",
        notes: [r.itemCondition && `Condition: ${r.itemCondition}`, r.reason, readableMovementNote(r.notes, r.orderid)].filter(Boolean).join(" | "), changes: [],
      })),
    };
  });

  // serials coming IN through a finalized Stock In (the serial movement log only starts at dispatch / return, so the "came in" side lives here).
  // A serial whose number was sold earlier and bought again is shown as "Re-purchase".
  if (!action || action === "Stock In" || action === "Re-purchase") {
    sources.push(async (need) => {
      const w = where();
      if (companyGuid) w.add("s.companyGuid = ?", companyGuid);
      if (dayStart(from)) w.add("COALESCE(si.finalizedOn, s.createdAt) >= ?", dayStart(from));
      if (dayEnd(to)) w.add("COALESCE(si.finalizedOn, s.createdAt) <= ?", dayEnd(to));
      if (q) w.add("(s.serialNumber LIKE ? OR si.invoiceNo LIKE ? OR vd.vendorFirmName LIKE ?)", like(q), like(q), like(q));
      if (user) w.add("COALESCE(d.createdBy, si.createdBy) LIKE ?", like(user));
      const REPURCHASE = `EXISTS (SELECT 1 FROM inventorystockinserial o WHERE o.serialNumber = s.serialNumber AND o.companyGuid = s.companyGuid AND o.guid <> s.guid
                           AND o.isDeleted = 0 AND o.serialStatus IN ('Dispatched','Sold') AND o.createdAt <= s.createdAt)`;
      if (action === "Re-purchase") w.add(REPURCHASE);
      if (action === "Stock In") w.add(`NOT ${REPURCHASE}`);
      const base = `FROM inventorystockinserial s JOIN inventorystockindetail d ON s.stockInDetailId = d.stockInDetailId JOIN inventorystockin si ON d.stockInId = si.stockInId
                    LEFT JOIN inventoryitemvariant v ON s.itemVariantId = v.itemVariantId LEFT JOIN inventoryitemmaster im ON v.itemId = im.itemId LEFT JOIN inventoryvendor vd ON si.vendorId = vd.vendorId
                    WHERE s.isDeleted = 0 AND si.status = 1 AND si.isDeleted = 0${w.sql()}`;
      const [[c]] = await mysqlPool.query(`SELECT COUNT(*) AS n ${base}`, w.params);
      const [rows] = await mysqlPool.query(
        `SELECT s.serialId AS id, s.serialNumber, COALESCE(si.finalizedOn, s.createdAt) AS at, im.itemName, v.variantName, s.landingPrice, si.invoiceNo, vd.vendorFirmName AS vendor,
                COALESCE(d.createdBy, si.createdBy) AS byUser, ${REPURCHASE} AS isRepurchase ${base} ORDER BY at DESC LIMIT ?`, [...w.params, need]);
      return {
        total: Number(c.n),
        rows: rows.map((r) => ({
          key: `in-${r.id}`, when: r.at, serialNumber: r.serialNumber, item: [r.itemName, r.variantName].filter(Boolean).join(" - "),
          action: Number(r.isRepurchase) ? "Re-purchase" : "Stock In", status: "Available", ref: [r.vendor, r.invoiceNo && `Invoice ${r.invoiceNo}`].filter(Boolean).join(" | "),
          by: r.byUser || "", notes: Number(r.landingPrice) ? `Landing price ${Number(r.landingPrice).toLocaleString("en-IN")}` : "", changes: [],
        })),
      };
    });
  }

  // serials added without a Stock In (typed in, uploaded from Excel, imported): the day the serial was created is when it came in.
  // Who added it is taken from the activity log where that recorded it. (With a "done by" filter the activity log's own "Add Serial" rows are used instead.)
  if ((!action || action === "Added" || action === "Add Serial") && !user) {
    sources.push(async (need) => {
      await ensureSerialCreatorColumn();
      const w = where();
      if (companyGuid) w.add("s.companyGuid = ?", companyGuid);
      if (dayStart(from)) w.add("s.createdAt >= ?", dayStart(from));
      if (dayEnd(to)) w.add("s.createdAt <= ?", dayEnd(to));
      if (q) w.add("(s.serialNumber LIKE ? OR vd.vendorFirmName LIKE ?)", like(q), like(q));
      const base = `FROM inventorystockinserial s LEFT JOIN inventoryvendor vd ON s.vendorId = vd.vendorId
                    LEFT JOIN inventoryitemvariant v ON s.itemVariantId = v.itemVariantId LEFT JOIN inventoryitemmaster im ON v.itemId = im.itemId
                    WHERE s.isDeleted = 0 AND (s.stockInDetailId IS NULL OR s.stockInDetailId = '')${w.sql()}`;
      const [[c]] = await mysqlPool.query(`SELECT COUNT(*) AS n ${base}`, w.params);
      const [rows] = await mysqlPool.query(
        `SELECT s.serialId AS id, s.serialNumber, s.createdAt AS at, im.itemName, v.variantName, s.landingPrice, vd.vendorFirmName AS vendor, s.createdBy ${base} ORDER BY s.createdAt DESC LIMIT ?`, [...w.params, need]);
      // who typed them in: the activity log's "Add Serial" rows mention the serial number
      const who = {};
      const numbers = [...new Set(rows.map((r) => r.serialNumber).filter(Boolean))];
      if (numbers.length) {
        const [acts] = await mysqlPool.query(
          `SELECT username, details FROM useractivitylogs WHERE action = 'Add Serial' AND (${numbers.map(() => "details LIKE ?").join(" OR ")})`, numbers.map((n) => like(`"${n}"`)));
        acts.forEach((a) => { const sn = parse(a.details).find((d) => d.field === "serialNumber")?.newValue; if (sn) who[String(sn).toUpperCase()] = a.username; });
      }
      return {
        total: Number(c.n),
        rows: rows.map((r) => ({
          key: `ad-${r.id}`, when: r.at, serialNumber: r.serialNumber, item: [r.itemName, r.variantName].filter(Boolean).join(" - "), action: "Added", status: "Available",
          ref: r.vendor || "", by: r.createdBy || who[String(r.serialNumber || "").toUpperCase()] || "",
          notes: ["Entered directly or imported (not through Stock In)", Number(r.landingPrice) ? `Landing price ${Number(r.landingPrice).toLocaleString("en-IN")}` : ""].filter(Boolean).join(" | "), changes: [],
        })),
      };
    });
  }

  // serials typed in / edited / deleted by hand (the activity log records these)
  sources.push(async (need) => {
    const w = where();
    w.add(user ? "action IN ('Add Serial','Update Serial','Delete Serial')" : "action IN ('Update Serial','Delete Serial')");
    if (companyGuid) w.add("companyGuid = ?", companyGuid);
    if (dayStart(from)) w.add("changedAt >= ?", dayStart(from));
    if (dayEnd(to)) w.add("changedAt <= ?", dayEnd(to));
    if (q) w.add("details LIKE ?", like(q));
    if (action) {
      const target = action === "Update Serial" || action === "Delete Serial" ? action : user && (action === "Add Serial" || action === "Added") ? "Add Serial" : "__none__";
      w.add("action = ?", target);
    }
    if (user) w.add("username LIKE ?", like(user));
    const [[c]] = await mysqlPool.query(`SELECT COUNT(*) AS n FROM useractivitylogs WHERE 1=1${w.sql()}`, w.params);
    const [rows] = await mysqlPool.query(`SELECT guid, changedAt, action, username, details FROM useractivitylogs WHERE 1=1${w.sql()} ORDER BY changedAt DESC LIMIT ?`, [...w.params, need]);
    const deletedIds = [];
    rows.forEach((r) => { if (r.action === "Delete Serial") parse(r.details).forEach((d) => { if (d.field === "id" && d.oldValue) deletedIds.push(d.oldValue); }); });
    const known = {};
    if (deletedIds.length) {
      const [n] = await mysqlPool.query("SELECT guid, serialNumber FROM inventorystockinserial WHERE guid IN (?)", [deletedIds]);
      n.forEach((r) => { known[r.guid] = r.serialNumber; });
    }
    return {
      total: Number(c.n),
      rows: rows.map((r) => {
        const ch = parse(r.details);
        const sn = ch.find((d) => d.field === "serialNumber")?.newValue || known[ch.find((d) => d.field === "id")?.oldValue] || "";
        return { key: `a-${r.guid}`, when: r.changedAt, serialNumber: sn, item: "", action: r.action, status: "", ref: "", by: r.username || "", notes: "", changes: ch.filter((d) => d.field !== "modelId") };
      }),
    };
  });

  return pageOf(sources, { page, pageSize });
}

// ------------------------------------------------------------------ non-serialized items
export async function nonSerialAudit({ companyGuid, page = 1, pageSize = 25, q, action, user, from, to }) {
  const sources = [];
  const wanted = (name) => !action || action === name;

  // stock coming in through Stock In (finalized lines of items that do not track serial numbers)
  if (wanted("Stock In")) {
    sources.push(async (need) => {
      const w = where();
      if (companyGuid) w.add("d.companyGuid = ?", companyGuid);
      if (dayStart(from)) w.add("COALESCE(si.finalizedOn, d.createdAt) >= ?", dayStart(from));
      if (dayEnd(to)) w.add("COALESCE(si.finalizedOn, d.createdAt) <= ?", dayEnd(to));
      if (q) w.add("(v.variantName LIKE ? OR im.itemName LIKE ? OR si.invoiceNo LIKE ? OR vd.vendorFirmName LIKE ?)", like(q), like(q), like(q), like(q));
      if (user) w.add("COALESCE(d.createdBy, si.createdBy) LIKE ?", like(user));
      const base = `FROM inventorystockindetail d JOIN inventorystockin si ON d.stockInId = si.stockInId JOIN inventoryitemvariant v ON d.itemVariantId = v.itemVariantId
                    JOIN inventoryitemmaster im ON v.itemId = im.itemId LEFT JOIN inventoryvendor vd ON si.vendorId = vd.vendorId
                    WHERE d.isDeleted = 0 AND si.status = 1 AND si.isDeleted = 0 AND im.isTrackable = 0${w.sql()}`;
      const [[c]] = await mysqlPool.query(`SELECT COUNT(*) AS n ${base}`, w.params);
      const [rows] = await mysqlPool.query(
        `SELECT d.stockInDetailId AS id, COALESCE(si.finalizedOn, d.createdAt) AS at, im.itemName, v.variantName, (d.stockInQty * d.defaultPcsQty) AS qty, d.purchaseRate AS rate,
                si.invoiceNo, si.invoiceDate, vd.vendorFirmName AS vendor, COALESCE(d.createdBy, si.createdBy) AS byUser ${base} ORDER BY at DESC LIMIT ?`, [...w.params, need]);
      return {
        total: Number(c.n),
        rows: rows.map((r) => ({
          key: `si-${r.id}`, when: r.at, item: [r.itemName, r.variantName].filter(Boolean).join(" - "), action: "Stock In", qty: Number(r.qty), rate: Number(r.rate),
          ref: [r.vendor, r.invoiceNo && `Invoice ${r.invoiceNo}`].filter(Boolean).join(" | "), by: r.byUser || "", notes: "", changes: [],
        })),
      };
    });
  }

  // stock going out through Stock Out
  if (wanted("Stock Out")) {
    sources.push(async (need) => {
      const w = where();
      if (companyGuid) w.add("so.companyGuid = ?", companyGuid);
      if (dayStart(from)) w.add("so.issueDate >= ?", dayStart(from));
      if (dayEnd(to)) w.add("so.issueDate <= ?", dayEnd(to));
      if (q) w.add("(v.variantName LIKE ? OR im.itemName LIKE ? OR so.refNo LIKE ? OR so.orderId LIKE ?)", like(q), like(q), like(q), like(q));
      if (user) w.add("so.issuedBy LIKE ?", like(user));
      const base = `FROM inventorystockoutdetail sd JOIN inventorystockout so ON sd.stockOutId = so.stockOutId JOIN inventoryitemvariant v ON sd.itemVariantId = v.itemVariantId
                    JOIN inventoryitemmaster im ON v.itemId = im.itemId WHERE so.isDeleted = 0 AND im.isTrackable = 0${w.sql()}`;
      const [[c]] = await mysqlPool.query(`SELECT COUNT(*) AS n ${base}`, w.params);
      const [rows] = await mysqlPool.query(
        `SELECT sd.stockOutDetailId AS id, so.issueDate AS at, im.itemName, v.variantName, sd.issueQty AS qty, sd.sellingPrice AS rate, so.refNo, so.orderId, so.issuedBy AS byUser ${base} ORDER BY at DESC LIMIT ?`, [...w.params, need]);
      return {
        total: Number(c.n),
        rows: rows.map((r) => ({
          key: `so-${r.id}`, when: r.at, item: [r.itemName, r.variantName].filter(Boolean).join(" - "), action: "Stock Out", qty: -Number(r.qty), rate: Number(r.rate || 0),
          ref: [r.refNo, r.orderId && `Order ${r.orderId}`].filter(Boolean).join(" | "), by: r.byUser || "", notes: "", changes: [],
        })),
      };
    });
  }

  // everything else that was recorded in the audit trail from now on: quick-added stock, edited batches, rate changes, reverted Stock In, ...
  sources.push(async (need) => {
    await ensureAuditTable();
    const w = where();
    w.add("category = 'stock'");
    if (companyGuid) w.add("(companyGuid = ? OR companyGuid IS NULL)", companyGuid);
    if (dayStart(from)) w.add("createdAt >= ?", dayStart(from));
    if (dayEnd(to)) w.add("createdAt <= ?", dayEnd(to));
    if (q) w.add("(entityName LIKE ? OR summary LIKE ?)", like(q), like(q));
    if (action) w.add("action = ?", action);
    if (user) w.add("actorName LIKE ?", like(user));
    const [[c]] = await mysqlPool.query(`SELECT COUNT(*) AS n FROM audit_trail WHERE 1=1${w.sql()}`, w.params);
    const [rows] = await mysqlPool.query(`SELECT guid, createdAt, action, entityName, summary, details, actorName FROM audit_trail WHERE 1=1${w.sql()} ORDER BY createdAt DESC LIMIT ?`, [...w.params, need]);
    return {
      total: Number(c.n),
      rows: rows.map((r) => ({ key: `at-${r.guid}`, when: r.createdAt, item: r.entityName || "", action: r.action, qty: null, rate: null, ref: "", by: r.actorName || "", notes: r.summary || "", changes: parse(r.details) })),
    };
  });

  // godown transfers (the activity log records them)
  if (wanted("Stock Transfer")) {
    sources.push(async (need) => {
      const w = where();
      w.add("action = 'Stock Transfer'");
      if (companyGuid) w.add("companyGuid = ?", companyGuid);
      if (dayStart(from)) w.add("changedAt >= ?", dayStart(from));
      if (dayEnd(to)) w.add("changedAt <= ?", dayEnd(to));
      if (q) w.add("details LIKE ?", like(q));
      if (user) w.add("username LIKE ?", like(user));
      const [[c]] = await mysqlPool.query(`SELECT COUNT(*) AS n FROM useractivitylogs WHERE 1=1${w.sql()}`, w.params);
      const [rows] = await mysqlPool.query(`SELECT guid, changedAt, username, details FROM useractivitylogs WHERE 1=1${w.sql()} ORDER BY changedAt DESC LIMIT ?`, [...w.params, need]);
      return {
        total: Number(c.n),
        rows: rows.map((r) => {
          const ch = parse(r.details);
          const get = (f) => ch.find((d) => d.field === f)?.newValue ?? "";
          return { key: `gt-${r.guid}`, when: r.changedAt, item: get("model"), action: "Stock Transfer", qty: Number(get("count")) || null, rate: null, ref: [get("from") && `From ${get("from")}`, get("to") && `To ${get("to")}`].filter(Boolean).join(" | "), by: r.username || "", notes: "", changes: [] };
        }),
      };
    });
  }

  return pageOf(sources, { page, pageSize });
}
