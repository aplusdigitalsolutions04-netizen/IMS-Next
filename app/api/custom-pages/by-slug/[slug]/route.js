import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireAuth, requireCompany, ApiError } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { ensureCustomPageTables, publicPage, accessOf } from "@/lib/customPages";

// A page's design and what this person may do on it (the page itself decides what to show from this).
export const GET = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  requireAuth(user);
  requireCompany(user);
  await ensureCustomPageTables();
  const { slug } = await params;
  const [[row]] = await mysqlPool.query("SELECT * FROM custom_pages WHERE slug = ? AND isDeleted = 0", [slug]);
  if (!row) throw new ApiError(404, "This page does not exist.");
  const page = publicPage(row);
  const access = accessOf(page, user);
  if (!access.view) throw new ApiError(403, "You do not have permission to open this page.");
  return NextResponse.json({ page: { guid: page.guid, name: page.name, slug: page.slug, description: page.description, fields: page.fields }, access });
});
