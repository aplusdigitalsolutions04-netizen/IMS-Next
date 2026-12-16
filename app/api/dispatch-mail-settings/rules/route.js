import { NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireCompany, authorizeMasterWrite, ApiError } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { ensureMailTaskTables, uniqueEmails } from "@/lib/orderMailTasks";

// Warranty mail rule of a brand: who gets the mail (To / Cc) and which template writes it.
export const POST = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  authorizeMasterWrite(user, "emailTemplates", { isCreate: true, denyMessage: "You do not have permission to add warranty mail rules." });
  await ensureMailTaskTables();

  const body = await parseJsonBody(request);
  const brand = String(body.brand || "").trim();
  if (!brand) throw new ApiError(400, "Choose the brand.");
  const to = uniqueEmails(body.toAddress);
  if (!to.length) throw new ApiError(400, "Enter at least one valid recipient email address.");
  const cc = uniqueEmails(body.ccAddress);

  const [dup] = await mysqlPool.query("SELECT guid FROM warranty_mail_rules WHERE companyGuid = ? AND LOWER(brand) = LOWER(?)", [user.companyId, brand]);
  if (dup.length) throw new ApiError(400, `A rule for ${brand} already exists. Edit it instead.`);
  const guid = randomUUID();
  await mysqlPool.query(
    "INSERT INTO warranty_mail_rules (guid, companyGuid, brand, toAddress, ccAddress, templateGuid, createdBy) VALUES (?,?,?,?,?,?,?)",
    [guid, user.companyId, brand, to.join(", "), cc.join(", ") || null, body.templateGuid || null, user.username || user.fullName || null]
  );
  return NextResponse.json({ message: "Rule added", guid }, { status: 201 });
});
