import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, ApiError } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { authorizeGroups, loadGroupOrThrow, requireGroupFlag, ownRowsFilter, cleanReason, recordExclusion, paidAmong, PAID_CONTRACT_MESSAGE } from "@/lib/contractGroupsHelpers";

// Many rows of a group at once.
//   { action: "status",    rowGuids, statusGuid | "" }   the commission status of all of them
//   { action: "highlight", rowGuids, color | null }      the highlight colour of all of them (null clears it)
//   { action: "exclude",   rowGuids, reason }            leave the contracts of those rows out of the group (one reason for all)
const COLORS = ["amber", "rose", "emerald", "sky", "violet", "slate"];

export const POST = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  await authorizeGroups(user);
  const { id } = await params;
  const group = await loadGroupOrThrow(id, user);
  const body = await parseJsonBody(request);
  const rowGuids = [...new Set((Array.isArray(body.rowGuids) ? body.rowGuids : []).map(String))];
  if (!rowGuids.length) throw new ApiError(400, "Choose at least one row.");
  const own = ownRowsFilter(user);
  const [rows] = await mysqlPool.query(`SELECT * FROM contract_group_rows WHERE groupGuid = ? AND guid IN (?) AND paymentGuid IS NULL ${own.sql}`, [group.guid, rowGuids, ...own.params]);
  if (!rows.length) throw new ApiError(404, "Those rows were not found (or are already paid).");
  const guids = rows.map((r) => r.guid);

  if (body.action === "status") {
    requireGroupFlag(user, "allow_group_edit", "change the commission status");
    let statusGuid = null;
    if (body.statusGuid) {
      const [[st]] = await mysqlPool.query("SELECT guid FROM contract_group_commission_statuses WHERE guid = ?", [String(body.statusGuid)]);
      if (!st) throw new ApiError(400, "That commission status does not exist.");
      statusGuid = st.guid;
    }
    await mysqlPool.query("UPDATE contract_group_rows SET commStatusGuid = ? WHERE guid IN (?)", [statusGuid, guids]);
    return NextResponse.json({ message: `Status set on ${guids.length} row${guids.length === 1 ? "" : "s"}` });
  }

  if (body.action === "highlight") {
    requireGroupFlag(user, "allow_group_edit", "highlight rows");
    const color = body.color ? String(body.color) : null;
    if (color && !COLORS.includes(color)) throw new ApiError(400, "Unknown colour.");
    await mysqlPool.query("UPDATE contract_group_rows SET highlight = ?, revertedAt = NULL WHERE guid IN (?)", [color, guids]);
    return NextResponse.json({ message: "Highlight updated" });
  }

  if (body.action === "exclude") {
    requireGroupFlag(user, "allow_group_exclude", "leave contracts out of the group");
    const reason = cleanReason(body.reason);
    if (!reason) throw new ApiError(400, "Give a reason for leaving these contracts out of the group.");
    const bySource = new Map();
    for (const r of rows) if (!bySource.has(r.sourceGuid)) bySource.set(r.sourceGuid, r);
    const paid = await paidAmong(group.guid, [...bySource.keys()]);
    if (paid > 0) throw new ApiError(409, PAID_CONTRACT_MESSAGE(paid));
    for (const [sourceGuid, r] of bySource) {
      await mysqlPool.query("DELETE FROM contract_group_rows WHERE groupGuid = ? AND sourceGuid = ?", [group.guid, sourceGuid]);
      await recordExclusion(group.guid, sourceGuid, { contractNumber: r.contractNumber, firm: r.firm, reason, byName: user.fullName || user.username });
    }
    return NextResponse.json({ message: `${bySource.size} contract${bySource.size === 1 ? "" : "s"} left out` });
  }

  throw new ApiError(400, "Unknown action.");
});
