import { NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requirePermission, authorizeMasterWrite, ApiError } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { ensureEmailTemplatesAccountColumn } from "@/lib/emailAccountsMigration";
import { serializeTemplateAttachments } from "@/lib/emailTemplateAttachments";
import { companiesOfTemplates, companyGuidsFromBody, saveTemplateCompanies } from "@/lib/emailTemplateCompanies";

async function validatePurpose(purpose) {
  const [[row]] = await mysqlPool.query("SELECT purposeKey FROM email_purposes WHERE purposeKey = ? AND isActive = 1", [purpose]);
  if (!row) throw new ApiError(400, `"${purpose}" is not a valid, active purpose — add it under Email Accounts > Manage Purposes first.`);
}

export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requirePermission(user, "emailTemplates", "Only Admin can view email templates.");
  await ensureEmailTemplatesAccountColumn();

  const [rows] = await mysqlPool.query(`
    SELECT e.*, c.name as companyName, a.accountName as emailAccountName
    FROM email_templates e
    LEFT JOIN companies c ON e.companyGuid = c.guid
    LEFT JOIN email_accounts a ON e.emailAccountGuid = a.guid
    ORDER BY e.purpose ASC, c.name ASC
  `);
  // Every company a template is for (empty = all companies), with names for the list.
  const byTemplate = await companiesOfTemplates(rows);
  const [companies] = await mysqlPool.query("SELECT guid, name FROM companies");
  const nameOf = new Map(companies.map((c) => [c.guid, c.name]));
  const data = rows.map((t) => {
    const guids = byTemplate.get(t.guid) || [];
    return { ...t, companyGuids: guids, companyNames: guids.map((g) => nameOf.get(g) || "(deleted company)") };
  });
  return NextResponse.json({ data });
});

export const POST = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  authorizeMasterWrite(user, "emailTemplates", { isCreate: true, denyMessage: "You do not have permission to add email templates." });
  await ensureEmailTemplatesAccountColumn();

  const body = await parseJsonBody(request);
  const { purpose, templateName, emailSubject, emailBody, isActive, emailCc, emailBcc, emailAccountGuid, attachments } = body;

  await validatePurpose(purpose);
  if (!templateName?.trim()) throw new ApiError(400, "Template name is required");
  if (!emailSubject?.trim()) throw new ApiError(400, "Email subject is required");
  if (!emailBody?.trim()) throw new ApiError(400, "Email body is required");
  if (!emailAccountGuid) throw new ApiError(400, "An email account is required — pick which webmail this template sends from.");

  const guid = randomUUID();
  const companyGuids = companyGuidsFromBody(body);
  await mysqlPool.query(
    `INSERT INTO email_templates (guid, companyGuid, purpose, templateName, emailSubject, emailBody, isActive, emailCc, emailBcc, emailAccountGuid, attachments)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [guid, companyGuids[0] || null, purpose, templateName.trim(), emailSubject.trim(), emailBody, isActive === false ? 0 : 1, emailCc?.trim() || null, emailBcc?.trim() || null, emailAccountGuid || null, serializeTemplateAttachments(attachments)]
  );

  await saveTemplateCompanies(guid, companyGuids);
  return NextResponse.json({ message: "Template created", guid });
});
