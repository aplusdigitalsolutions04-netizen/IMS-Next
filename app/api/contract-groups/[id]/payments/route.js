import { NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, ApiError } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { authorizeGroups, loadGroupOrThrow, requireGroupFlag, ownRowsFilter } from "@/lib/contractGroupsHelpers";

// Commission paid for contracts of a group.
//   POST { rowGuids, paidDate, mode, reference?, amount }   -> one payment for those rows; the rows leave the main table and go to "Paid"
//   DELETE ?rowGuid=... (one row) or ?paymentGuid=... (the whole payment) -> revert: the rows come back, highlighted, with no status
const SLICE = (v, n) => String(v ?? "").trim().slice(0, n);

export const POST = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  await authorizeGroups(user);
  requireGroupFlag(user, "allow_group_payment", "mark commission as paid");
  const { id } = await params;
  const group = await loadGroupOrThrow(id, user);
  const body = await parseJsonBody(request);

  const rowGuids = [...new Set((Array.isArray(body.rowGuids) ? body.rowGuids : []).map(String))];
  if (!rowGuids.length) throw new ApiError(400, "Choose the contracts that were paid.");
  const paidDate = /^\d{4}-\d{2}-\d{2}$/.test(String(body.paidDate || "")) ? body.paidDate : null;
  if (!paidDate) throw new ApiError(400, "Enter the payment date.");
  const mode = SLICE(body.mode, 60);
  if (!mode) throw new ApiError(400, "Choose the payment mode.");
  const amount = Number(body.amount);
  if (!Number.isFinite(amount) || amount < 0) throw new ApiError(400, "Enter the amount paid.");

  const own = ownRowsFilter(user);
  const [rows] = await mysqlPool.query(
    `SELECT guid FROM contract_group_rows WHERE groupGuid = ? AND guid IN (?) AND paymentGuid IS NULL ${own.sql}`, [group.guid, rowGuids, ...own.params]
  );
  if (!rows.length) throw new ApiError(400, "Those rows are not available (already paid, or not in this group).");

  const paymentGuid = randomUUID();
  await mysqlPool.query(
    "INSERT INTO contract_group_payments (guid, groupGuid, paidDate, mode, reference, amount, createdBy) VALUES (?,?,?,?,?,?,?)",
    [paymentGuid, group.guid, paidDate, mode, SLICE(body.reference, 100) || null, Math.round(amount * 100) / 100, user.fullName || user.username || null]
  );
  await mysqlPool.query("UPDATE contract_group_rows SET paymentGuid = ?, highlight = NULL, revertedAt = NULL WHERE guid IN (?)", [paymentGuid, rows.map((r) => r.guid)]);
  return NextResponse.json({ message: `${rows.length} contract${rows.length === 1 ? "" : "s"} marked paid`, paymentGuid });
});

export const DELETE = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  await authorizeGroups(user);
  requireGroupFlag(user, "allow_group_payment", "revert a commission payment");
  const { id } = await params;
  const group = await loadGroupOrThrow(id, user);
  const sp = new URL(request.url).searchParams;
  const rowGuid = sp.get("rowGuid"), paymentGuid = sp.get("paymentGuid");
  if (!rowGuid && !paymentGuid) throw new ApiError(400, "Say which contract or payment to revert.");

  const own = ownRowsFilter(user);
  const [rows] = rowGuid
    ? await mysqlPool.query(`SELECT guid, paymentGuid FROM contract_group_rows WHERE groupGuid = ? AND guid = ? AND paymentGuid IS NOT NULL ${own.sql}`, [group.guid, rowGuid, ...own.params])
    : await mysqlPool.query(`SELECT guid, paymentGuid FROM contract_group_rows WHERE groupGuid = ? AND paymentGuid = ? ${own.sql}`, [group.guid, paymentGuid, ...own.params]);
  if (!rows.length) throw new ApiError(404, "Nothing to revert.");

  // back in the main table: no status (it was "Paid"), and highlighted so it is noticed
  await mysqlPool.query("UPDATE contract_group_rows SET paymentGuid = NULL, commStatusGuid = NULL, highlight = 'amber', revertedAt = NOW() WHERE guid IN (?)", [rows.map((r) => r.guid)]);
  // a payment with nothing left in it is removed
  for (const pg of [...new Set(rows.map((r) => r.paymentGuid))]) {
    const [[{ n }]] = await mysqlPool.query("SELECT COUNT(*) AS n FROM contract_group_rows WHERE paymentGuid = ?", [pg]);
    if (!Number(n)) await mysqlPool.query("DELETE FROM contract_group_payments WHERE guid = ?", [pg]);
  }
  return NextResponse.json({ message: `${rows.length} contract${rows.length === 1 ? "" : "s"} reverted` });
});
