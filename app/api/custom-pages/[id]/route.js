import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireCompany, requireRoles } from "@/lib/auth";
import { logUserActivity } from "@/lib/helpers";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { ensureCustomPageTables, loadPage, cleanPageDesign, uniqueSlug } from "@/lib/customPages";

export const PUT = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requireRoles(user, ["Admin"], "Only an Admin can design custom pages.");
  await ensureCustomPageTables();
  const { id } = await params;
  const before = await loadPage(id);
  const d = cleanPageDesign(await parseJsonBody(request));
  // the web address stays the same unless the name changes, so bookmarks keep working
  const slug = d.name === before.name ? before.slug : await uniqueSlug(d.name, id);
  await mysqlPool.query(
    "UPDATE custom_pages SET name=?, slug=?, description=?, fields=?, menuGroup=? WHERE guid=? AND isDeleted=0",
    [d.name, slug, d.description, d.fields, d.menuGroup, id]
  );
  await logUserActivity(mysqlPool, user, "Custom Page Changed", [{ field: "name", oldValue: before.name, newValue: d.name }], request.headers.get("x-forwarded-for") || null);
  return NextResponse.json({ message: "Saved", slug });
});

// Removes the page from the menu. Its records stay in the database (nothing is erased).
export const DELETE = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requireRoles(user, ["Admin"], "Only an Admin can design custom pages.");
  await ensureCustomPageTables();
  const { id } = await params;
  const page = await loadPage(id);
  await mysqlPool.query("UPDATE custom_pages SET isDeleted = 1, slug = CONCAT(slug, '-deleted-', SUBSTRING(guid, 1, 6)) WHERE guid = ?", [id]);
  await logUserActivity(mysqlPool, user, "Custom Page Deleted", [{ field: "name", oldValue: page.name }], request.headers.get("x-forwarded-for") || null);
  return NextResponse.json({ message: "Deleted" });
});
