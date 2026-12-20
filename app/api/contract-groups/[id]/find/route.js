import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, hasAllCompaniesAccess } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { authorizeGroups, loadGroupOrThrow, loadCompanyNames } from "@/lib/contractGroupsHelpers";

// Search by contract number for adding a contract to this group by hand. Read-only: it only lists what
// the person could add (same visibility rule as the add route: every company for people who can see all,
// otherwise their own company) and says if a contract already sits in a group.
export const GET = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  await authorizeGroups(user);
  const { id } = await params;
  const group = await loadGroupOrThrow(id, user);
  const q = String(new URL(request.url).searchParams.get("q") || "").trim().slice(0, 100);
  if (q.length < 2) return NextResponse.json({ contracts: [] });

  const like = `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
  const crossOk = hasAllCompaniesAccess(user);
  const [rows] = await mysqlPool.query(
    `SELECT guid, companyGuid, contractNumber, generatedDate, organisation, department
       FROM contracts WHERE isDeleted = 0 AND contractNumber LIKE ? ${crossOk ? "" : "AND companyGuid IN (?)"}
       ORDER BY generatedDate DESC, createdAt DESC LIMIT 20`,
    crossOk ? [like] : [like, [user.companyId]]
  );
  if (!rows.length) return NextResponse.json({ contracts: [] });

  const [inGroups] = await mysqlPool.query(
    `SELECT r.sourceGuid, g.guid AS groupGuid, g.name AS groupName
       FROM contract_group_rows r JOIN contract_groups g ON g.guid = r.groupGuid
      WHERE r.sourceType = 'contract' AND r.sourceGuid IN (?) AND g.isDeleted = 0`,
    [rows.map((c) => c.guid)]
  );
  const groupOf = new Map(inGroups.map((x) => [x.sourceGuid, x]));
  const names = await loadCompanyNames();
  return NextResponse.json({
    contracts: rows.map((c) => {
      const g = groupOf.get(c.guid);
      return {
        guid: c.guid, contractNumber: c.contractNumber, generatedDate: c.generatedDate,
        firm: c.organisation || c.department || "", companyName: names.get(c.companyGuid) || "",
        inThisGroup: !!g && g.groupGuid === group.guid,
        otherGroup: g && g.groupGuid !== group.guid ? g.groupName : "",
      };
    }),
  });
});
