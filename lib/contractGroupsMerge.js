import { mysqlPool } from "./db";
import { ApiError } from "./auth";
import { parseJson, groupKey, loadCompanyNames } from "./contractGroupsHelpers";

// Groups that hold the same buyer (the same combination of fields with the same values) can be merged into one.
// This used to happen when every company kept its own group of that buyer. A merge moves the rows of the
// other groups into the chosen group and hides the emptied groups (soft delete); no contract or order is touched.

/** Sets of two or more groups with the same combination, biggest group first in each set (the suggested target). */
export async function findMergeClusters() {
  const [groups] = await mysqlPool.query("SELECT guid, name, companyGuid, matchFields, matchValues, createdAt FROM contract_groups WHERE isDeleted = 0 ORDER BY createdAt ASC");
  const byKey = new Map();
  for (const g of groups) {
    const key = groupKey(g);
    if (!key) continue;
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key).push(g);
  }
  const sets = [...byKey.values()].filter((list) => list.length > 1);
  if (sets.length === 0) return [];

  const guids = sets.flat().map((g) => g.guid);
  const [counts] = await mysqlPool.query(
    "SELECT groupGuid, COUNT(DISTINCT contractNumber) AS n, COUNT(*) AS lineTotal FROM contract_group_rows WHERE groupGuid IN (?) GROUP BY groupGuid", [guids]
  );
  const countBy = new Map(counts.map((c) => [c.groupGuid, { contracts: Number(c.n), lines: Number(c.lineTotal) }]));
  const names = await loadCompanyNames();

  return sets
    .map((list) => list
      .map((g) => ({
        guid: g.guid, name: g.name, companyName: names.get(g.companyGuid) || "",
        contractCount: countBy.get(g.guid)?.contracts || 0, lineCount: countBy.get(g.guid)?.lines || 0,
        matchFields: parseJson(g.matchFields, []),
      }))
      .sort((a, b) => b.contractCount - a.contractCount))
    .sort((a, b) => b.length - a.length);
}

/** Merge `sourceGuids` into `targetGuid`. Only groups with the same combination as the target can be merged into it. */
export async function mergeGroups({ targetGuid, sourceGuids }) {
  const sources = [...new Set(sourceGuids || [])].filter((g) => g && g !== targetGuid);
  if (!targetGuid || sources.length === 0) throw new ApiError(400, "Choose the group to keep and at least one group to merge into it.");

  const conn = await mysqlPool.getConnection();
  try {
    await conn.beginTransaction();
    const [groups] = await conn.query("SELECT * FROM contract_groups WHERE guid IN (?) AND isDeleted = 0 FOR UPDATE", [[targetGuid, ...sources]]);
    const target = groups.find((g) => g.guid === targetGuid);
    if (!target || groups.length !== sources.length + 1) throw new ApiError(404, "A group to merge was not found.");
    for (const src of groups.filter((g) => g.guid !== targetGuid)) {
      const [[{ n }]] = await conn.query("SELECT COUNT(*) AS n FROM contract_group_rows WHERE groupGuid = ? AND paymentGuid IS NOT NULL", [src.guid]);
      if (Number(n) > 0) throw new ApiError(409, `Group "${src.name}" has ${n} paid contract${Number(n) === 1 ? "" : "s"}, so it cannot be merged into another group (that would delete it).`);
    }
    const key = groupKey(target);
    if (!key || groups.some((g) => groupKey(g) !== key)) throw new ApiError(409, "Only groups of the same buyer (same matching combination) can be merged.");

    let customValues = parseJson(target.customValues, {});
    let clientGuid = target.clientGuid;
    let moved = 0;
    for (const src of groups.filter((g) => g.guid !== targetGuid)) {
      const [[{ maxOrder }]] = await conn.query("SELECT COALESCE(MAX(sortOrder), 0) AS maxOrder FROM contract_group_rows WHERE groupGuid = ?", [targetGuid]);
      // A line the target already holds (same source) stays where it is; the duplicate is dropped.
      const [res] = await conn.query("UPDATE IGNORE contract_group_rows SET groupGuid = ?, sortOrder = sortOrder + ? WHERE groupGuid = ?", [targetGuid, Number(maxOrder), src.guid]);
      moved += res.affectedRows || 0;
      await conn.query("DELETE FROM contract_group_rows WHERE groupGuid = ?", [src.guid]);
      await conn.query("INSERT IGNORE INTO contract_group_removed (groupGuid, sourceGuid) SELECT ?, sourceGuid FROM contract_group_removed WHERE groupGuid = ?", [targetGuid, src.guid]);
      customValues = { ...parseJson(src.customValues, {}), ...customValues }; // the kept group's own values win
      if (!clientGuid && src.clientGuid) clientGuid = src.clientGuid;
      await conn.query("UPDATE contract_groups SET isDeleted = 1 WHERE guid = ?", [src.guid]);
    }
    await conn.query("UPDATE contract_groups SET customValues = ?, clientGuid = ? WHERE guid = ?", [JSON.stringify(customValues), clientGuid || null, targetGuid]);
    await conn.commit();
    return { merged: sources.length, rowsMoved: moved };
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
}
