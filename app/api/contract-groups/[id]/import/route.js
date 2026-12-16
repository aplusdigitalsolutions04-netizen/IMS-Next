import { NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, ApiError } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { authorizeGroups, loadGroupOrThrow, requireGroupFlag, loadCompanyNames, autoLandingForItems } from "@/lib/contractGroupsHelpers";
import { readSheetRows, cellOf, parseNumberCell, parseDateCell, ROW_COLUMNS } from "@/lib/contractGroupsExcel";

// Fills this group from an Excel file (the group's Template, or its Export).
//   - a line whose Contract No + Item is already in the group updates that row (a blank cell means "leave as is");
//   - any other line is a NEW line of the group: it needs a Contract No, and the contract does NOT have to be on the portal.
//   (An older file that still has a "Row ID" column is matched by that Row ID.)
// Landing Price: what the Excel file says is kept as it is. Only when the cell is empty (and the row has none yet) the price is found from the
// item name in Item Master (average landing of its stock, then purchase rate, then purchase price).
export const POST = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  await authorizeGroups(user);
  requireGroupFlag(user, "allow_group_create", "import into a group");
  const { id } = await params;
  const group = await loadGroupOrThrow(id, user);

  const formData = await request.formData();
  const file = formData.get("file");
  if (!file || typeof file.arrayBuffer !== "function") throw new ApiError(400, "No file uploaded");

  const { map, data, headers } = readSheetRows(Buffer.from(await file.arrayBuffer()), ROW_COLUMNS, 2);
  if (!map || (map.rowId === undefined && map.contractNumber === undefined)) {
    throw new ApiError(400, `Could not find the table. The file needs a "Contract No" column - download the Template from this page. Found: ${headers.join(", ") || "(nothing)"}`);
  }
  if (!data.length) throw new ApiError(400, "The file has no data rows.");

  const [existing] = await mysqlPool.query("SELECT guid, contractNumber, item, landingPrice, orderQty, qtyDelivered FROM contract_group_rows WHERE groupGuid = ?", [group.guid]);
  const ownRows = new Map(existing.map((r) => [r.guid, r]));
  const keyOf = (c, i) => `${String(c || "").trim().toLowerCase()}|${String(i || "").trim().toLowerCase()}`;
  // existing rows by Contract No + Item (and by Contract No alone for a line without an item), each used once per file
  const byKey = new Map();
  const byNumber = new Map();
  for (const r of existing) {
    const k = keyOf(r.contractNumber, r.item);
    if (!byKey.has(k)) byKey.set(k, []);
    byKey.get(k).push(r.guid);
    const n = String(r.contractNumber || "").trim().toLowerCase();
    if (!byNumber.has(n)) byNumber.set(n, []);
    byNumber.get(n).push(r.guid);
  }
  const usedRows = new Set();
  const takeRow = (list) => { const g = (list || []).find((x) => !usedRows.has(x)); if (g) usedRows.add(g); return g || null; };
  const [statuses] = await mysqlPool.query("SELECT guid, label FROM contract_group_commission_statuses WHERE isActive = 1");
  const statusByLabel = new Map(statuses.map((s) => [s.label.trim().toLowerCase(), s.guid]));
  const names = await loadCompanyNames();

  const NUM_FIELDS = { orderQty: "Order Qty", landingPrice: "Landing Price", qtyDelivered: "Qty Delivered", orderAmount: "Order Amount", commission: "Commission", gstPct: "GST %" };
  const results = { updated: [], added: [], failed: [], landingFilled: 0, totalRows: data.length };

  // 1) read every line
  const updates = []; // { entry, rowId, sets }
  const adds = []; // { entry, sets }
  for (const entry of data) {
    let rowId = String(cellOf(entry, map, "rowId") || "").trim();
    if (rowId && !ownRows.has(rowId)) { results.failed.push({ row: entry.rowNum, reason: "Row ID is not part of this group" }); continue; }

    const sets = {};
    let problem = null;
    for (const [field, label] of Object.entries(NUM_FIELDS)) {
      const v = parseNumberCell(cellOf(entry, map, field));
      if (Number.isNaN(v)) { problem = `${label} is not a number`; break; }
      if (v !== null) sets[field] = v;
    }
    if (!problem && map.rowDate !== undefined) {
      const d = parseDateCell(cellOf(entry, map, "rowDate"));
      if (d === undefined) problem = "Date is not valid (use yyyy-mm-dd or dd-mm-yyyy)"; else if (d) sets.rowDate = d;
    }
    for (const field of ["firm", "contractNumber", "item", "commLabel"]) {
      const v = String(cellOf(entry, map, field) ?? "").trim();
      if (!problem && v) sets[field] = v;
    }
    if (!problem && map.commStatus !== undefined) {
      const label = String(cellOf(entry, map, "commStatus") ?? "").trim();
      if (label) {
        const guid = statusByLabel.get(label.toLowerCase());
        if (!guid) problem = `Commission Status "${label}" is not in the Commission Status list`; else sets.commStatusGuid = guid;
      }
    }
    if (problem) { results.failed.push({ row: entry.rowNum, reason: problem }); continue; }

    if (rowId) usedRows.add(rowId);
    else if (sets.contractNumber) {
      // no Row ID: find the group's line by Contract No + Item (or by Contract No when the file line has no item)
      rowId = (sets.item ? takeRow(byKey.get(keyOf(sets.contractNumber, sets.item))) : takeRow(byNumber.get(sets.contractNumber.toLowerCase()))) || "";
    }
    // Qty Delivered can never be more than Order Qty (the file's value, or what the line already has)
    if (sets.orderQty !== undefined || sets.qtyDelivered !== undefined) {
      const cur = rowId ? ownRows.get(rowId) : null;
      const q = sets.orderQty !== undefined ? sets.orderQty : Number(cur?.orderQty) || 0;
      const d = sets.qtyDelivered !== undefined ? sets.qtyDelivered : Number(cur?.qtyDelivered) || 0;
      if (d > q) { results.failed.push({ row: entry.rowNum, reason: `Qty Delivered (${d}) is more than Order Qty (${q})` }); continue; }
    }
    if (rowId) {
      if (!Object.keys(sets).length) { results.failed.push({ row: entry.rowNum, reason: "No values to update in this row" }); continue; }
      updates.push({ entry, rowId, sets });
    } else {
      if (!sets.contractNumber) { results.failed.push({ row: entry.rowNum, reason: "Contract No is blank (every line needs it)" }); continue; }
      adds.push({ entry, sets });
    }
  }

  // 2) landing price from the item name, only where the file gave none
  const needLanding = [
    ...adds.filter((a) => a.sets.landingPrice === undefined && a.sets.item).map((a) => a.sets.item),
    ...updates.filter((u) => u.sets.landingPrice === undefined && !(Number(ownRows.get(u.rowId).landingPrice) > 0)).map((u) => u.sets.item || ownRows.get(u.rowId).item).filter(Boolean),
  ];
  const auto = needLanding.length ? await autoLandingForItems(needLanding) : new Map();

  // 3) write
  for (const u of updates) {
    if (u.sets.landingPrice === undefined && !(Number(ownRows.get(u.rowId).landingPrice) > 0)) {
      const p = auto.get(String(u.sets.item || ownRows.get(u.rowId).item || "").trim().toLowerCase());
      if (p) { u.sets.landingPrice = p; results.landingFilled += 1; }
    }
    const keys = Object.keys(u.sets);
    await mysqlPool.query(`UPDATE contract_group_rows SET ${keys.map((k) => `${k} = ?`).join(", ")} WHERE guid = ? AND groupGuid = ?`, [...keys.map((k) => u.sets[k]), u.rowId, group.guid]);
    results.updated.push({ row: u.entry.rowNum });
  }
  const [[{ maxOrder }]] = await mysqlPool.query("SELECT COALESCE(MAX(sortOrder), 0) AS maxOrder FROM contract_group_rows WHERE groupGuid = ?", [group.guid]);
  let order = Number(maxOrder);
  for (const a of adds) {
    const s = a.sets;
    if (s.landingPrice === undefined && s.item) {
      const p = auto.get(String(s.item).trim().toLowerCase());
      if (p) { s.landingPrice = p; results.landingFilled += 1; }
    }
    order += 1;
    await mysqlPool.query(
      `INSERT INTO contract_group_rows
         (guid, groupGuid, sourceType, sourceGuid, productKey, sourceCompanyGuid, rowDate, firm, contractNumber, item,
          orderQty, landingPrice, qtyDelivered, orderAmount, gstPct, commLabel, commission, commStatusGuid, sourceStatus, sortOrder)
       VALUES (?, ?, 'manual', ?, '0', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Not on portal', ?)`,
      [randomUUID(), group.guid, randomUUID(), user.companyId, s.rowDate || null, s.firm || names.get(user.companyId) || "", s.contractNumber, s.item || "",
        s.orderQty ?? 0, s.landingPrice ?? null, s.qtyDelivered ?? 0, s.orderAmount ?? 0, s.gstPct ?? 18, s.commLabel || "QT-10% OV", s.commission ?? 0, s.commStatusGuid || null, order]
    );
    results.added.push({ row: a.entry.rowNum });
  }

  return NextResponse.json({
    message: `Import completed. Added: ${results.added.length}, Updated: ${results.updated.length}, Failed: ${results.failed.length}${results.landingFilled ? `, landing price found from Item Master for ${results.landingFilled}` : ""}`,
    results,
  });
});
