import { NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, ApiError } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { authorizeGroups, loadCompanyNames, buildContractRows, buildManualRow, insertRows, CONTRACT_COLS, requireGroupFlag } from "@/lib/contractGroupsHelpers";
import { readSheetRows, cellOf, GROUP_COLUMNS } from "@/lib/contractGroupsExcel";

// Creates groups from an Excel file of "Group Name | Contract Number" lines, inside the company the
// user is working in. Nothing is written to the contracts themselves (groups hold snapshot copies).
export const POST = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  await authorizeGroups(user);
  requireGroupFlag(user, "allow_group_create", "import groups");

  const formData = await request.formData();
  const file = formData.get("file");
  if (!file || typeof file.arrayBuffer !== "function") throw new ApiError(400, "No file uploaded");

  const { map, data, headers } = readSheetRows(Buffer.from(await file.arrayBuffer()), GROUP_COLUMNS, 2);
  if (!map) {
    throw new ApiError(400, `Could not find the columns. Expected "Group Name" and "Contract Number" (download the Template). Found: ${headers.join(", ") || "(nothing)"}`);
  }
  if (!data.length) throw new ApiError(400, "The file has no data rows.");

  // group name -> [{ number, rowNum }]
  const wanted = new Map();
  for (const entry of data) {
    const name = String(cellOf(entry, map, "groupName") ?? "").trim();
    const number = String(cellOf(entry, map, "contractNumber") ?? "").trim();
    if (!name || !number) continue;
    if (!wanted.has(name)) wanted.set(name, []);
    wanted.get(name).push({ number, rowNum: entry.rowNum });
  }
  if (!wanted.size) throw new ApiError(400, "No lines with both a Group Name and a Contract Number.");

  const allNumbers = [...new Set([...wanted.values()].flat().map((x) => x.number.toLowerCase()))];
  const [contracts] = await mysqlPool.query(
    `SELECT ${CONTRACT_COLS} FROM contracts WHERE isDeleted = 0 AND companyGuid = ? AND LOWER(TRIM(contractNumber)) IN (?)`,
    [user.companyId, allNumbers]
  );
  const byNumber = new Map(contracts.map((c) => [String(c.contractNumber).trim().toLowerCase(), c]));
  const [takenRows] = contracts.length
    ? await mysqlPool.query(
        `SELECT r.sourceGuid, g.guid AS groupGuid, g.name AS groupName FROM contract_group_rows r JOIN contract_groups g ON g.guid = r.groupGuid
          WHERE r.sourceType = 'contract' AND g.isDeleted = 0 AND r.sourceGuid IN (?)`,
        [contracts.map((c) => c.guid)]
      )
    : [[]];
  const taken = new Map(takenRows.map((t) => [t.sourceGuid, t]));
  const [existingGroups] = await mysqlPool.query("SELECT guid, name FROM contract_groups WHERE isDeleted = 0 AND companyGuid = ?", [user.companyId]);
  const existingByName = new Map(existingGroups.map((g) => [g.name.trim().toLowerCase(), g]));
  const names = await loadCompanyNames();

  // Contract numbers that are NOT on the portal are not rejected: they go into the group as lines "Not on portal" (the number only), to be
  // filled in by hand, and are looked up again when the row is refreshed. The same number is not added twice to one group.
  const [manualTaken] = await mysqlPool.query(
    "SELECT r.groupGuid, LOWER(TRIM(r.contractNumber)) AS num FROM contract_group_rows r JOIN contract_groups g ON g.guid = r.groupGuid WHERE r.sourceType = 'manual' AND g.isDeleted = 0 AND g.companyGuid = ?", [user.companyId]);
  const manualIn = new Set(manualTaken.map((m) => `${m.groupGuid}|${m.num}`));
  const results = { created: [], extended: [], notOnPortal: 0, failed: [], totalLines: data.length };
  for (const [name, lines] of wanted) {
    const usable = [];
    const manual = [];
    const seen = new Set();
    const existingForName = existingByName.get(name.toLowerCase());
    for (const { number, rowNum } of lines) {
      const c = byNumber.get(number.toLowerCase());
      if (!c) {
        const key = `${existingForName?.guid || ""}|${number.toLowerCase()}`;
        if (seen.has(`m|${number.toLowerCase()}`) || manualIn.has(key)) { results.failed.push({ row: rowNum, item: number, reason: "Already in this group" }); continue; }
        seen.add(`m|${number.toLowerCase()}`);
        manual.push(buildManualRow(number, user.companyId, names));
        continue;
      }
      if (seen.has(c.guid)) continue;
      seen.add(c.guid);
      const t = taken.get(c.guid);
      if (t) {
        const sameGroup = existingByName.get(name.toLowerCase())?.guid === t.groupGuid;
        results.failed.push({ row: rowNum, item: number, reason: sameGroup ? "Already in this group" : `Already in group "${t.groupName}"` });
        continue;
      }
      usable.push(c);
    }
    if (!usable.length && !manual.length) continue;

    const existing = existingByName.get(name.toLowerCase());
    if (existing) {
      await insertRows(existing.guid, [...(await buildContractRows(usable, names)), ...manual]);
      if (usable.length) await mysqlPool.query("DELETE FROM contract_group_removed WHERE groupGuid = ? AND sourceGuid IN (?)", [existing.guid, usable.map((c) => c.guid)]);
      results.notOnPortal += manual.length;
      results.extended.push({ group: name, contracts: usable.length + manual.length });
      continue;
    }
    if (usable.length + manual.length < 2) {
      for (const c of usable) results.failed.push({ row: lines.find((l) => l.number.toLowerCase() === String(c.contractNumber).trim().toLowerCase())?.rowNum, item: c.contractNumber, reason: `Group "${name}" needs at least 2 contracts` });
      continue;
    }
    const guid = randomUUID();
    await mysqlPool.query(
      "INSERT INTO contract_groups (guid, companyGuid, name, matchFields, matchValues, createdBy) VALUES (?, ?, ?, ?, ?, ?)",
      [guid, user.companyId, name.slice(0, 255), JSON.stringify([]), JSON.stringify({}), user.username || user.id || null]
    );
    await insertRows(guid, [...(await buildContractRows(usable, names)), ...manual]);
    existingByName.set(name.toLowerCase(), { guid, name });
    for (const c of usable) taken.set(c.guid, { sourceGuid: c.guid, groupGuid: guid, groupName: name });
    results.notOnPortal += manual.length;
    results.created.push({ group: name, contracts: usable.length + manual.length });
  }

  return NextResponse.json({
    message: `Import completed. Groups created: ${results.created.length}, groups extended: ${results.extended.length}${results.notOnPortal ? `, ${results.notOnPortal} contract${results.notOnPortal === 1 ? "" : "s"} added as "Not on portal" (fill them in the group)` : ""}, lines skipped: ${results.failed.length}`,
    results,
  });
});
