import { NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireAuth, requireCompany, requireRoles } from "@/lib/auth";
import { logUserActivity } from "@/lib/helpers";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { ensureCustomPageTables, publicPage, accessOf, cleanPageDesign, uniqueSlug, isPageAdmin } from "@/lib/customPages";

// GET: the pages this person may open (the menu). GET ?admin=1 (Admin): every page's full design, plus the role names to pick from.
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireAuth(user);
  requireCompany(user);
  await ensureCustomPageTables();
  const [rows] = await mysqlPool.query("SELECT * FROM custom_pages WHERE isDeleted = 0 ORDER BY name ASC");
  const pages = rows.map(publicPage);
  if (new URL(request.url).searchParams.get("admin") === "1") {
    requireRoles(user, ["Admin"], "Only an Admin can design custom pages.");
    return NextResponse.json({ pages });
  }
  // the role / user permission screens only need names and the sub-menu, to list each page's permissions
  if (new URL(request.url).searchParams.get("forPermissions") === "1") {
    return NextResponse.json({ pages: pages.map((p) => ({ guid: p.guid, name: p.name, menuGroup: p.menuGroup })) });
  }
  const mine = pages.filter((p) => accessOf(p, user).view).map((p) => ({ guid: p.guid, name: p.name, slug: p.slug, menuGroup: p.menuGroup }));
  return NextResponse.json({ pages: mine, isAdmin: isPageAdmin(user) });
});

export const POST = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requireRoles(user, ["Admin"], "Only an Admin can design custom pages.");
  await ensureCustomPageTables();
  const d = cleanPageDesign(await parseJsonBody(request));
  const guid = randomUUID();
  const slug = await uniqueSlug(d.name);
  await mysqlPool.query(
    "INSERT INTO custom_pages (guid, name, slug, description, fields, menuGroup, createdBy) VALUES (?,?,?,?,?,?,?)",
    [guid, d.name, slug, d.description, d.fields, d.menuGroup, user.username || null]
  );
  await logUserActivity(mysqlPool, user, "Custom Page Created", [{ field: "name", newValue: d.name }], request.headers.get("x-forwarded-for") || null);
  return NextResponse.json({ message: "Page created", guid, slug }, { status: 201 });
});
