import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireCompany, authorizeMasterWrite, authorizeMasterDelete, ApiError } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { ensureMailTaskTables, uniqueEmails } from "@/lib/orderMailTasks";

export const PUT = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  authorizeMasterWrite(user, "emailTemplates", { isCreate: false, denyMessage: "You do not have permission to edit warranty mail rules." });
  await ensureMailTaskTables();
  const { id } = await params;
  const body = await parseJsonBody(request);

  const sets = [];
  const vals = [];
  if (body.toAddress !== undefined) {
    const to = uniqueEmails(body.toAddress);
    if (!to.length) throw new ApiError(400, "Enter at least one valid recipient email address.");
    sets.push("toAddress = ?"); vals.push(to.join(", "));
  }
  if (body.ccAddress !== undefined) { sets.push("ccAddress = ?"); vals.push(uniqueEmails(body.ccAddress).join(", ") || null); }
  if (body.templateGuid !== undefined) { sets.push("templateGuid = ?"); vals.push(body.templateGuid || null); }
  if (body.isActive !== undefined) { sets.push("isActive = ?"); vals.push(body.isActive ? 1 : 0); }
  if (!sets.length) return NextResponse.json({ message: "Nothing to update" });
  const [res] = await mysqlPool.query(`UPDATE warranty_mail_rules SET ${sets.join(", ")} WHERE guid = ? AND companyGuid = ?`, [...vals, id, user.companyId]);
  if (!res.affectedRows) throw new ApiError(404, "Rule not found.");
  return NextResponse.json({ message: "Rule updated" });
});

export const DELETE = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  authorizeMasterDelete(user, "emailTemplates", "You do not have permission to delete warranty mail rules.");
  await ensureMailTaskTables();
  const { id } = await params;
  const [res] = await mysqlPool.query("DELETE FROM warranty_mail_rules WHERE guid = ? AND companyGuid = ?", [id, user.companyId]);
  if (!res.affectedRows) throw new ApiError(404, "Rule not found.");
  return NextResponse.json({ message: "Rule deleted" });
});
