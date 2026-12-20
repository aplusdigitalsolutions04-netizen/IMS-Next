import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, hasAllCompaniesAccess, ApiError } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import {
  cleanContact, authorizeGroups, scopeCompanyGuids, loadCompanyNames, loadGroupOrThrow, loadUngroupedContracts, findOrdersForClient,
  fieldValue, parseJson, groupKey, ownRowsFilter,
  requireGroupFlag, paidRowCount, PAID_LOCK_MESSAGE } from "@/lib/contractGroupsHelpers";

async function loadSuggestions(group, rows, user) {
  // Groups are shared across companies, so new matching contracts come from every company the user may see.
  const scope = scopeCompanyGuids(user);
  const names = await loadCompanyNames();
  const [removedRows] = await mysqlPool.query("SELECT sourceGuid FROM contract_group_removed WHERE groupGuid = ?", [group.guid]);
  const removed = new Set(removedRows.map((r) => r.sourceGuid));

  const matchValues = parseJson(group.matchValues, {});
  const fields = Object.keys(matchValues);
  let contracts = [];
  if (fields.length > 0) {
    contracts = (await loadUngroupedContracts(scope))
      .filter((c) => !removed.has(c.guid) && fields.every((f) => fieldValue(c, f) === matchValues[f]))
      .map((c) => ({ guid: c.guid, contractNumber: c.contractNumber, companyName: names.get(c.companyGuid) || "", generatedDate: c.generatedDate, organisation: c.organisation }));
  }

  // Other groups of the same buyer (same combination, usually made per company before groups were shared):
  // offered for merging, to people who can see every company.
  let duplicateGroups = [];
  const key = groupKey(group);
  if (key && hasAllCompaniesAccess(user)) {
    const [others] = await mysqlPool.query("SELECT guid, name, companyGuid, matchValues FROM contract_groups WHERE isDeleted = 0 AND guid <> ?", [group.guid]);
    const same = others.filter((g) => groupKey(g) === key);
    if (same.length > 0) {
      const [counts] = await mysqlPool.query(
        "SELECT groupGuid, COUNT(DISTINCT contractNumber) AS n FROM contract_group_rows WHERE groupGuid IN (?) GROUP BY groupGuid", [same.map((g) => g.guid)]
      );
      const countBy = new Map(counts.map((c) => [c.groupGuid, Number(c.n)]));
      duplicateGroups = same.map((g) => ({ guid: g.guid, name: g.name, companyName: names.get(g.companyGuid) || "", contractCount: countBy.get(g.guid) || 0 }));
    }
  }

  let orders = [];
  if (group.clientGuid) {
    const [[client]] = await mysqlPool.query("SELECT guid, name, gstNumber FROM clients WHERE guid = ?", [group.clientGuid]);
    if (client) {
      const inGroupOrders = rows.filter((r) => r.sourceType === "order").map((r) => r.sourceGuid);
      const contractNumbers = rows.filter((r) => r.sourceType === "contract").map((r) => r.contractNumber);
      orders = (await findOrdersForClient(client, scope, [...inGroupOrders, ...removed], contractNumbers))
        .map((o) => ({ guid: o.guid, orderid: o.orderid, orderDate: o.orderDate, companyName: names.get(o.companyGuid) || "", status: o.status, matchedBy: o.matchedBy }));
    }
  }
  return { contracts, orders, otherCompanies: [], duplicateGroups };
}

export const GET = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  await authorizeGroups(user);
  const { id } = await params;
  const group = await loadGroupOrThrow(id, user);

  const own = ownRowsFilter(user);
  const [rows] = await mysqlPool.query(
    `SELECT * FROM contract_group_rows WHERE groupGuid = ? ${own.sql} ORDER BY rowDate ASC, sortOrder ASC`,
    [group.guid, ...own.params]
  );
  const suggestions = await loadSuggestions(group, rows.filter((r) => !r.paymentGuid), user);
  const [payments] = await mysqlPool.query("SELECT guid, paidDate, mode, reference, amount, createdBy, createdAt FROM contract_group_payments WHERE groupGuid = ? ORDER BY paidDate DESC, createdAt DESC", [group.guid]);
  // No JOIN: contract_group_removed and contracts are in different collations, so the contract details are read separately.
  const [excludedRaw] = await mysqlPool.query(
    "SELECT sourceGuid, contractNumber, firm, reason, removedBy, removedAt FROM contract_group_removed WHERE groupGuid = ? ORDER BY removedAt DESC", [group.guid]);
  const missing = excludedRaw.filter((r) => !r.contractNumber || !r.firm).map((r) => r.sourceGuid);
  const [contractInfo] = missing.length ? await mysqlPool.query("SELECT guid, contractNumber, organisation FROM contracts WHERE guid IN (?)", [missing]) : [[]];
  const infoBy = new Map(contractInfo.map((c) => [c.guid, c]));
  const excludedRows = excludedRaw.map((r) => ({ ...r, contractNumber: r.contractNumber || infoBy.get(r.sourceGuid)?.contractNumber, firm: r.firm || infoBy.get(r.sourceGuid)?.organisation }));
  const [logRows] = await mysqlPool.query(
    "SELECT contractNumber, action, reason, byName, createdAt FROM contract_group_exclusion_log WHERE groupGuid = ? ORDER BY createdAt DESC LIMIT 100", [group.guid]);
  const [statuses] = await mysqlPool.query("SELECT guid, label, color, isActive FROM contract_group_commission_statuses ORDER BY displayOrder, createdAt");

  return NextResponse.json({
    group: { guid: group.guid, settings: { lessPct: Number(group.lessPct ?? 20), commPctA: Number(group.commPctA ?? 20), commPctB: Number(group.commPctB ?? 10) }, name: group.name, contactName: group.contactName || "", contactNumber: group.contactNumber || "", altContactNumber: group.altContactNumber || "", department: group.department || "", clientGuid: group.clientGuid, matchFields: parseJson(group.matchFields, []), companyGuid: group.companyGuid, companyName: (await loadCompanyNames()).get(group.companyGuid) || "" },
    rows: rows.map((r) => ({
      guid: r.guid, sourceType: r.sourceType, sourceGuid: r.sourceGuid, rowDate: r.rowDate ? new Date(r.rowDate).toISOString().slice(0, 10) : "",
      firm: r.firm || "", contractNumber: r.contractNumber || "", item: r.item || "",
      orderQty: Number(r.orderQty), landingPrice: r.landingPrice == null ? "" : Number(r.landingPrice),
      qtyDelivered: Number(r.qtyDelivered), orderAmount: Number(r.orderAmount), gstPct: Number(r.gstPct),
      overrides: parseJson(r.overrides, {}), paymentGuid: r.paymentGuid || null, highlight: r.highlight || "", revertedAt: r.revertedAt || null, commLabel: r.commLabel || "", commStatusGuid: r.commStatusGuid || "", commission: Number(r.commission || 0), sourceStatus: r.sourceStatus,
    })),
    payments: payments.map((p) => ({ guid: p.guid, paidDate: p.paidDate ? new Date(p.paidDate).toISOString().slice(0, 10) : "", mode: p.mode, reference: p.reference || "", amount: Number(p.amount), createdBy: p.createdBy || "", createdAt: p.createdAt })),
    suggestions,
    excluded: excludedRows.map((e) => ({ sourceGuid: e.sourceGuid, contractNumber: e.contractNumber || "", firm: e.firm || "", reason: e.reason || "", removedBy: e.removedBy || "", removedAt: e.removedAt })),
    exclusionLog: logRows,
    commissionStatuses: statuses,
  });
});

export const PUT = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  await authorizeGroups(user);
  requireGroupFlag(user, "allow_group_edit", "edit this group");
  const { id } = await params;
  const group = await loadGroupOrThrow(id, user);
  const body = await parseJsonBody(request);
  const { name, customValues, settings } = body;
  const contact = cleanContact(body);
  for (const k of Object.keys(contact)) await mysqlPool.query(`UPDATE contract_groups SET ${k} = ? WHERE guid = ?`, [contact[k], group.guid]);

  if (name !== undefined && String(name).trim()) {
    await mysqlPool.query("UPDATE contract_groups SET name = ? WHERE guid = ?", [String(name).trim(), group.guid]);
  }
  // the group table's percentages: any of them, each 0 to 100
  if (settings && typeof settings === "object") {
    for (const key of ["lessPct", "commPctA", "commPctB"]) {
      if (settings[key] === undefined) continue;
      const v = Number(settings[key]);
      if (!Number.isFinite(v) || v < 0 || v > 100) throw new ApiError(400, "A percentage must be a number from 0 to 100.");
      await mysqlPool.query(`UPDATE contract_groups SET ${key} = ? WHERE guid = ?`, [Math.round(v * 100) / 100, group.guid]);
    }
  }
  if (customValues && typeof customValues === "object") {
    const merged = { ...parseJson(group.customValues, {}), ...customValues };
    await mysqlPool.query("UPDATE contract_groups SET customValues = ? WHERE guid = ?", [JSON.stringify(merged), group.guid]);
  }
  return NextResponse.json({ message: "Group updated" });
});

export const DELETE = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  await authorizeGroups(user);
  requireGroupFlag(user, "allow_group_delete", "delete this group");
  const { id } = await params;
  const group = await loadGroupOrThrow(id, user);
  const paid = await paidRowCount(group.guid);
  if (paid > 0) throw new ApiError(409, PAID_LOCK_MESSAGE(paid));
  // Soft delete — its contracts become free to be grouped again.
  await mysqlPool.query("UPDATE contract_groups SET isDeleted = 1 WHERE guid = ?", [group.guid]);
  return NextResponse.json({ message: "Group deleted" });
});
