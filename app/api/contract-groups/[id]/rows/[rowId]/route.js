import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, ApiError } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { cleanReason, recordExclusion, authorizeGroups, loadGroupOrThrow, loadCompanyNames, buildContractRows, buildOrderRows, CONTRACT_COLS, ownRowsFilter, requireGroupFlag, paidAmong, PAID_CONTRACT_MESSAGE } from "@/lib/contractGroupsHelpers";

// A shared group holds rows of several companies; a user without all-companies access can only reach their own company's rows.
const loadRow = async (group, rowId, user) => {
  const own = ownRowsFilter(user);
  const [[row]] = await mysqlPool.query(`SELECT * FROM contract_group_rows WHERE guid = ? AND groupGuid = ? ${own.sql}`, [rowId, group.guid, ...own.params]);
  if (!row) throw new ApiError(404, "Row not found.");
  return row;
};

const EDITABLE = {
  rowDate: (v) => (v ? String(v).slice(0, 10) : null),
  firm: (v) => String(v ?? "").slice(0, 255),
  contractNumber: (v) => String(v ?? "").slice(0, 100),
  item: (v) => String(v ?? ""),
  commLabel: (v) => String(v ?? "").slice(0, 100),
  commission: (v) => Number(v) || 0,
  commStatusGuid: (v) => (v ? String(v).slice(0, 36) : null),
  orderQty: (v) => Number(v) || 0,
  qtyDelivered: (v) => Number(v) || 0,
  orderAmount: (v) => Number(v) || 0,
  gstPct: (v) => Number(v) || 0,
  landingPrice: (v) => (v === "" || v == null ? null : Number(v) || 0),
};

// Inline edit — only touches this group's own copy of the row.
export const PUT = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  await authorizeGroups(user);
  requireGroupFlag(user, "allow_group_edit", "edit this group");
  const { id, rowId } = await params;
  const group = await loadGroupOrThrow(id, user);
  const row = await loadRow(group, rowId, user);
  const body = await parseJsonBody(request);

  // Qty Delivered can never be more than Order Qty (what is stored, or what is being saved now)
  const nextQty = body.orderQty !== undefined ? Number(body.orderQty) || 0 : Number(row.orderQty) || 0;
  const nextDelivered = body.qtyDelivered !== undefined ? Number(body.qtyDelivered) || 0 : Number(row.qtyDelivered) || 0;
  if ((body.orderQty !== undefined || body.qtyDelivered !== undefined) && nextDelivered > nextQty) {
    throw new ApiError(400, `Qty Delivered (${nextDelivered}) cannot be more than Order Qty (${nextQty}).`);
  }
  if (nextQty < 0 || nextDelivered < 0) throw new ApiError(400, "Quantities cannot be negative.");

  const sets = [];
  const values = [];
  for (const [key, clean] of Object.entries(EDITABLE)) {
    if (body[key] !== undefined) { sets.push(`${key} = ?`); values.push(clean(body[key])); }
  }
  // typed-over calculated columns: { column: number } sets one, { column: null } goes back to the calculated value
  if (body.overrides && typeof body.overrides === "object") {
    const OV_KEYS = ["totalLanding", "short", "perUnit", "sortAmt", "delAmt", "sortWT", "delWT", "afterLess", "commPct", "commission", "totalComm"];
    let cur = {};
    try { cur = row.overrides ? JSON.parse(row.overrides) : {}; } catch { cur = {}; }
    for (const [k, v] of Object.entries(body.overrides)) {
      if (!OV_KEYS.includes(k)) continue;
      if (v === null || v === "" || !Number.isFinite(Number(v))) delete cur[k]; else cur[k] = Math.round(Number(v) * 100) / 100;
    }
    sets.push("overrides = ?"); values.push(Object.keys(cur).length ? JSON.stringify(cur) : null);
  }
  if (sets.length > 0) await mysqlPool.query(`UPDATE contract_group_rows SET ${sets.join(", ")} WHERE guid = ?`, [...values, rowId]);
  return NextResponse.json({ message: "Row updated" });
});

// Remove: takes the whole contract/order out of the group and remembers it so
// it isn't suggested or re-added automatically.
export const DELETE = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  await authorizeGroups(user);
  requireGroupFlag(user, "allow_group_exclude", "leave a contract out of the group");
  const { id, rowId } = await params;
  const group = await loadGroupOrThrow(id, user);
  const row = await loadRow(group, rowId, user);
  let body = {};
  try { body = await request.json(); } catch { body = {}; }
  const reason = cleanReason(body.reason);
  if (!reason) throw new ApiError(400, "Give a reason for leaving this contract out of the group.");
  const paid = await paidAmong(group.guid, [row.sourceGuid]);
  if (paid > 0) throw new ApiError(409, PAID_CONTRACT_MESSAGE(paid));
  await mysqlPool.query("DELETE FROM contract_group_rows WHERE groupGuid = ? AND sourceGuid = ?", [group.guid, row.sourceGuid]);
  await recordExclusion(group.guid, row.sourceGuid, { contractNumber: row.contractNumber, firm: row.firm, reason, byName: user.fullName || user.username });
  return NextResponse.json({ message: "Removed from group" });
});

// "Refresh from contract": re-reads the source and overwrites ONLY the
// source-derived fields of this row (the group copy never changes on its own).
export const POST = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  await authorizeGroups(user);
  requireGroupFlag(user, "allow_group_edit", "refresh this row");
  const { id, rowId } = await params;
  const group = await loadGroupOrThrow(id, user);
  const row = await loadRow(group, rowId, user);
  const names = await loadCompanyNames();

  let fresh = [];
  if (row.sourceType === "manual") {
    // typed / imported before the contract was on the portal: if it is there now, the line becomes that contract's line
    const [found] = await mysqlPool.query(`SELECT ${CONTRACT_COLS} FROM contracts WHERE isDeleted = 0 AND companyGuid = ? AND LOWER(TRIM(contractNumber)) = LOWER(TRIM(?))`, [row.sourceCompanyGuid || group.companyGuid, row.contractNumber]);
    if (!found.length) throw new ApiError(404, `Contract ${row.contractNumber} is still not on the portal.`);
    const built = await buildContractRows(found, names);
    const first = built[0];
    if (!first) throw new ApiError(404, "The contract has no items.");
    await mysqlPool.query(
      `UPDATE contract_group_rows SET sourceType = 'contract', sourceGuid = ?, productKey = ?, rowDate = ?, firm = ?, contractNumber = ?, item = ?, orderQty = ?, landingPrice = ?,
              qtyDelivered = ?, orderAmount = ?, sourceStatus = ? WHERE guid = ?`,
      [first.sourceGuid, first.productKey, first.rowDate, first.firm, first.contractNumber, first.item, first.orderQty, first.landingPrice, first.qtyDelivered, first.orderAmount, first.sourceStatus, rowId]
    );
    return NextResponse.json({ message: "Linked to the contract" });
  }
  if (row.sourceType === "contract") {
    const [contracts] = await mysqlPool.query(`SELECT ${CONTRACT_COLS} FROM contracts WHERE guid = ? AND isDeleted = 0`, [row.sourceGuid]);
    fresh = await buildContractRows(contracts, names);
  } else {
    const [orders] = await mysqlPool.query("SELECT guid, orderid, orderDate, companyGuid, status FROM orders WHERE guid = ? AND isDeleted = 0", [row.sourceGuid]);
    fresh = await buildOrderRows(orders, names);
  }
  const match = fresh.find((r) => r.productKey === row.productKey);
  if (!match) throw new ApiError(404, "The source no longer has this item.");
  await mysqlPool.query(
    `UPDATE contract_group_rows SET rowDate = ?, firm = ?, contractNumber = ?, item = ?, orderQty = ?, landingPrice = ?,
            qtyDelivered = ?, orderAmount = ?, sourceStatus = ? WHERE guid = ?`,
    [match.rowDate, match.firm, match.contractNumber, match.item, match.orderQty, match.landingPrice, match.qtyDelivered, match.orderAmount, match.sourceStatus, rowId]
  );
  return NextResponse.json({ message: "Row refreshed" });
});
