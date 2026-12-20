import { NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, ApiError, hasAllCompaniesAccess, resolveScopedCompanyGuid } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import {
  cleanContact,
  authorizeGroups, scopeCompanyGuids, loadCompanyNames, buildContractRows, insertRows, isValidMatchFields, cleanReason, recordExclusion, recordInclusion,
  parseJson, CONTRACT_COLS, CANCELLED_SOURCE_STATUSES, groupVisibility, ownRowsFilter,
  requireGroupFlag,
} from "@/lib/contractGroupsHelpers";

export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  await authorizeGroups(user);
  // Groups are shared across companies. Default: the groups that include the company you are working in.
  // ?companyGuid=<guid> or =all (only for people with all-companies access) shows another company's groups
  // or every group. People without all-companies access only see their own company's rows in a group.
  const picked = resolveScopedCompanyGuid(user, request);
  const names = await loadCompanyNames();
  const vis = groupVisibility(user, picked);
  const own = ownRowsFilter(user);

  const [groups] = await mysqlPool.query(
    `SELECT g.guid, g.companyGuid, g.name, g.matchFields, g.clientGuid, g.customValues, g.contactName, g.contactNumber, g.altContactNumber, g.department, g.createdAt FROM contract_groups g
      WHERE g.isDeleted = 0 AND ${vis.sql} ORDER BY g.createdAt DESC`,
    vis.params
  );
  const guids = groups.map((g) => g.guid);
  const stats = new Map();
  if (guids.length > 0) {
    const [rows] = await mysqlPool.query(
      `SELECT groupGuid,
              COUNT(DISTINCT contractNumber) AS contractCount, SUM(CASE WHEN paymentGuid IS NOT NULL THEN 1 ELSE 0 END) AS paidRows,
              SUM(CASE WHEN sourceStatus IN (?) THEN 0 ELSE orderAmount END) AS totalOrderValue,
              SUM(CASE WHEN sourceStatus IN (?) THEN 0 ELSE GREATEST(orderQty - qtyDelivered, 0) END) AS pendingDispatch
         FROM contract_group_rows WHERE groupGuid IN (?) ${own.sql} GROUP BY groupGuid`,
      [CANCELLED_SOURCE_STATUSES, CANCELLED_SOURCE_STATUSES, guids, ...own.params]
    );
    for (const r of rows) stats.set(r.groupGuid, r);
  }
  const [columns] = await mysqlPool.query("SELECT guid, label, type, options FROM contract_group_columns WHERE isActive = 1 ORDER BY displayOrder, createdAt");

  return NextResponse.json({
    groups: groups.map((g) => {
      const s = stats.get(g.guid);
      return {
        guid: g.guid, name: g.name, companyGuid: g.companyGuid, companyName: names.get(g.companyGuid) || "",
        clientGuid: g.clientGuid, matchFields: parseJson(g.matchFields, []),
        contactName: g.contactName || "", contactNumber: g.contactNumber || "", altContactNumber: g.altContactNumber || "", department: g.department || "",
        customValues: parseJson(g.customValues, {}),
        contractCount: Number(s?.contractCount || 0), hasPaid: Number(s?.paidRows || 0) > 0, totalOrderValue: Number(s?.totalOrderValue || 0), pendingDispatch: Number(s?.pendingDispatch || 0),
      };
    }),
    columns: columns.map((c) => ({ ...c, options: parseJson(c.options, []) })),
    canViewOtherCompanies: hasAllCompaniesAccess(user),
    activeCompanyGuid: user.companyId,
  });
});

// Writes the contact details (only the ones that were sent) onto a group
async function saveContact(guid, contact) {
  const keys = Object.keys(contact);
  if (!keys.length) return;
  await mysqlPool.query(`UPDATE contract_groups SET ${keys.map((k) => `${k} = ?`).join(", ")} WHERE guid = ?`, [...keys.map((k) => contact[k]), guid]);
}

// Create one group from a chosen set of contracts (snapshot rows are copied
// in; nothing is written to the contracts/orders themselves).
export const POST = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  await authorizeGroups(user);
  requireGroupFlag(user, "allow_group_create", "create groups");
  const scope = scopeCompanyGuids(user);
  const body = await parseJsonBody(request);
  const { name, matchFields, matchValues, contractGuids, excluded, reincluded, empty } = body;
  const contact = cleanContact(body);

  // An empty group made by hand (no combination): only a name. Its lines come later, typed in or imported from Excel into the group.
  if (empty) {
    const groupName = String(name || "").trim().slice(0, 255);
    if (!groupName) throw new ApiError(400, "Give the group a name.");
    const [dup] = await mysqlPool.query("SELECT guid FROM contract_groups WHERE isDeleted = 0 AND companyGuid = ? AND LOWER(TRIM(name)) = LOWER(?)", [user.companyId, groupName]);
    if (dup.length) throw new ApiError(409, "A group with this name already exists.");
    const guid = randomUUID();
    await mysqlPool.query(
      "INSERT INTO contract_groups (guid, companyGuid, name, matchFields, matchValues, createdBy) VALUES (?, ?, ?, ?, ?, ?)",
      [guid, user.companyId, groupName, JSON.stringify([]), JSON.stringify({}), user.username || user.id || null]
    );
    await saveContact(guid, contact);
    // the page's own extra fields (custom columns) typed in the pop-up: only values of existing columns are kept
    if (body.customValues && typeof body.customValues === "object") {
      const [cols] = await mysqlPool.query("SELECT guid FROM contract_group_columns WHERE isActive = 1");
      const ok = new Set(cols.map((c) => c.guid));
      const cv = {};
      for (const [k, val] of Object.entries(body.customValues)) { const t = String(val ?? "").trim().slice(0, 500); if (ok.has(k) && t) cv[k] = t; }
      if (Object.keys(cv).length) await mysqlPool.query("UPDATE contract_groups SET customValues = ? WHERE guid = ?", [JSON.stringify(cv), guid]);
    }
    return NextResponse.json({ message: "Group created", guid }, { status: 201 });
  }

  if (!isValidMatchFields(matchFields)) throw new ApiError(400, "Choose at least one matching field.");
  if (!Array.isArray(contractGuids) || contractGuids.length < 1) throw new ApiError(400, "Choose at least 1 contract for the group.");

  const [contracts] = await mysqlPool.query(
    `SELECT ${CONTRACT_COLS} FROM contracts WHERE isDeleted = 0 AND guid IN (?) ${scope ? "AND companyGuid IN (?)" : ""}`,
    scope ? [contractGuids, scope] : [contractGuids]
  );
  if (contracts.length < 1) throw new ApiError(400, "Selected contracts were not found.");
  const [taken] = await mysqlPool.query(
    `SELECT DISTINCT sourceGuid FROM contract_group_rows WHERE sourceType = 'contract' AND sourceGuid IN (?)
       AND groupGuid IN (SELECT guid FROM contract_groups WHERE isDeleted = 0)`,
    [contracts.map((c) => c.guid)]
  );
  if (taken.length > 0) throw new ApiError(409, "Some of these contracts are already in another group.");

  const first = contracts[0];
  const groupName = String(name || "").trim() || first.organisation || first.department || first.contractNumber || "New Group";
  const guid = randomUUID();
  await mysqlPool.query(
    "INSERT INTO contract_groups (guid, companyGuid, name, matchFields, matchValues, createdBy) VALUES (?, ?, ?, ?, ?, ?)",
    [guid, user.companyId, groupName, JSON.stringify(matchFields), JSON.stringify(matchValues || {}), user.username || user.id || null]
  );
  await saveContact(guid, contact);
  const rows = await buildContractRows(contracts, await loadCompanyNames());
  await insertRows(guid, rows);

  // Contracts the person left out while making the group: remembered with the reason, so they are never suggested for it again.
  // Ones that were left out and then put back before saving are only logged (with the reason for putting them back).
  const byName = user.fullName || user.username || "";
  const wanted = [...(Array.isArray(excluded) ? excluded : []), ...(Array.isArray(reincluded) ? reincluded : [])];
  if (wanted.length) {
    const [info] = await mysqlPool.query("SELECT guid, contractNumber, organisation FROM contracts WHERE guid IN (?)", [wanted.map((x) => String(x?.guid || ""))]);
    const infoBy = new Map(info.map((c) => [c.guid, c]));
    for (const x of Array.isArray(excluded) ? excluded : []) {
      const reason = cleanReason(x?.reason);
      if (!reason || !infoBy.has(x.guid)) continue;
      await recordExclusion(guid, x.guid, { contractNumber: infoBy.get(x.guid).contractNumber, firm: infoBy.get(x.guid).organisation, reason, byName });
    }
    for (const x of Array.isArray(reincluded) ? reincluded : []) {
      const reason = cleanReason(x?.reason);
      if (!reason || !infoBy.has(x.guid)) continue;
      await recordInclusion(guid, x.guid, { contractNumber: infoBy.get(x.guid).contractNumber, reason, byName });
    }
  }

  return NextResponse.json({ message: "Group created", guid }, { status: 201 });
});
