import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireCompany, hasAllCompaniesAccess, ApiError } from "@/lib/auth";
import { authorizeWarranty } from "@/lib/warrantyAuth";
import { logUserActivity } from "@/lib/helpers";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";

// POST { fromCompanyGuid } -> copies the certificate WORDING and the email subject/text of another company into the working
// company, so a new company does not start from the plain default. The letterhead, the signature/stamp, the recipients and the
// company details are never copied: they are that company's own identity.
const COPY = ["htmlBody", "docxRawText", "docxFileName", "docxBinary", "emailSubject", "emailBody"];

export const POST = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  authorizeWarranty(user, "PUT");
  const { fromCompanyGuid } = await parseJsonBody(request);
  if (!fromCompanyGuid || fromCompanyGuid === user.companyId) throw new ApiError(400, "Choose another company to copy from.");

  if (!hasAllCompaniesAccess(user)) {
    const [link] = await mysqlPool.query("SELECT 1 FROM user_companies WHERE userGuid = ? AND companyGuid = ? LIMIT 1", [user.id, fromCompanyGuid]);
    if (!link.length) throw new ApiError(403, "You do not have access to that company.");
  }
  const [[source]] = await mysqlPool.query(`SELECT ${COPY.join(", ")} FROM warranty_template WHERE companyGuid = ? LIMIT 1`, [fromCompanyGuid]);
  if (!source) throw new ApiError(404, "That company has no certificate set up yet.");

  const [existing] = await mysqlPool.query("SELECT id FROM warranty_template WHERE companyGuid = ? LIMIT 1", [user.companyId]);
  if (!existing.length) await mysqlPool.query("INSERT INTO warranty_template (companyGuid) VALUES (?)", [user.companyId]);
  await mysqlPool.query(`UPDATE warranty_template SET ${COPY.map((c) => `${c} = ?`).join(", ")} WHERE companyGuid = ?`, [...COPY.map((c) => source[c] ?? null), user.companyId]);

  await logUserActivity(mysqlPool, user, "Copy Warranty Template", [{ field: "fromCompany", newValue: fromCompanyGuid }], request.headers.get("x-forwarded-for") || null);
  return NextResponse.json({ message: "Copied", htmlBody: source.htmlBody || "" });
});
