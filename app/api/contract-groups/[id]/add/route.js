import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, hasAllCompaniesAccess } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { ApiError } from "@/lib/auth";
import {
  cleanReason, recordInclusion, authorizeGroups, scopeCompanyGuids, loadGroupOrThrow, loadCompanyNames, buildContractRows, buildOrderRows, insertRows, CONTRACT_COLS,
  requireGroupFlag,
} from "@/lib/contractGroupsHelpers";

// Adds selected (suggested) contracts / orders into the group as snapshot rows.
export const POST = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  await authorizeGroups(user);
  const { id } = await params;
  const group = await loadGroupOrThrow(id, user);
  const scope = [group.companyGuid];
  const { contractGuids = [], orderGuids = [], reason } = await parseJsonBody(request);
  // A contract that was left out of this group can only come back with a reason (it is written in the group's history).
  const [wasOut] = [...contractGuids, ...orderGuids].length
    ? await mysqlPool.query("SELECT sourceGuid, contractNumber FROM contract_group_removed WHERE groupGuid = ? AND sourceGuid IN (?)", [group.guid, [...contractGuids, ...orderGuids]])
    : [[]];
  if (wasOut.length && !cleanReason(reason)) throw new ApiError(400, "Give a reason for including this contract in the group again.");
  requireGroupFlag(user, wasOut.length ? "allow_group_exclude" : "allow_group_create", wasOut.length ? "include a contract in the group again" : "add contracts to a group");
  const names = await loadCompanyNames();
  const scopeSql = "AND companyGuid IN (?)";

  let rows = [];
  let skipped = 0;
  if (contractGuids.length > 0) {
    // People who can see every company may pull in the same buyer's contracts from
    // another company (the "other companies" panel); everyone else stays inside this one.
    const crossOk = hasAllCompaniesAccess(user);
    const [found] = await mysqlPool.query(
      `SELECT ${CONTRACT_COLS} FROM contracts WHERE isDeleted = 0 AND guid IN (?) ${crossOk ? "" : scopeSql}`,
      crossOk ? [contractGuids] : [contractGuids, [user.companyId]] // the group is shared; one company adds only its own contracts
    );
    // A contract can only live in one group.
    const [taken] = await mysqlPool.query(
      `SELECT DISTINCT sourceGuid FROM contract_group_rows WHERE sourceType = 'contract' AND sourceGuid IN (?) AND groupGuid <> ?
         AND groupGuid IN (SELECT guid FROM contract_groups WHERE isDeleted = 0)`,
      [found.map((c) => c.guid), group.guid]
    );
    const takenSet = new Set(taken.map((t) => t.sourceGuid));
    const contracts = found.filter((c) => !takenSet.has(c.guid));
    skipped = found.length - contracts.length;
    rows = rows.concat(await buildContractRows(contracts, names));
  }
  if (orderGuids.length > 0) {
    const [orders] = await mysqlPool.query(`SELECT guid, orderid, orderDate, companyGuid, status FROM orders WHERE isDeleted = 0 AND guid IN (?) ${scopeSql}`, [orderGuids, scope]);
    rows = rows.concat(await buildOrderRows(orders, names));
  }
  const added = await insertRows(group.guid, rows);
  const sourceGuids = [...contractGuids, ...orderGuids];
  for (const w of wasOut) await recordInclusion(group.guid, w.sourceGuid, { contractNumber: w.contractNumber, reason: cleanReason(reason), byName: user.fullName || user.username });
  if (sourceGuids.length > 0) await mysqlPool.query("DELETE FROM contract_group_removed WHERE groupGuid = ? AND sourceGuid IN (?)", [group.guid, sourceGuids]);
  return NextResponse.json({ message: skipped ? `Added (${skipped} skipped — already in another group)` : "Added", added, skipped });
});
