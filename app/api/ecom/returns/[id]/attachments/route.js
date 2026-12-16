import { NextResponse } from "next/server";
import { authenticateRequest, requireCompany, requirePermission, authorizeMasterWrite, ApiError } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { mapEcomErrors } from "@/lib/ecomHelpers";
import { saveAttachment, MAX_ATTACH_BYTES } from "@/lib/ecom/returns";

// Photos / documents of a return (kept permanently). multipart form: files[], optional receiptGuid.
export const POST = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  authorizeMasterWrite(user, "ecomReturns", { isCreate: true, denyMessage: "You do not have permission to attach files to returns." });
  const { id } = await params;
  const form = await request.formData();
  const files = form.getAll("files").filter((f) => f && typeof f === "object" && typeof f.arrayBuffer === "function");
  if (!files.length) throw new ApiError(400, "Choose at least one file.");
  if (files.length > 10) throw new ApiError(400, "Attach at most 10 files at a time.");
  const receiptGuid = form.get("receiptGuid") || null;
  const saved = [];
  for (const f of files) {
    if (f.size > MAX_ATTACH_BYTES) throw new ApiError(400, `${f.name} is larger than 10 MB.`);
    const buffer = Buffer.from(await f.arrayBuffer());
    saved.push(await mapEcomErrors(() => saveAttachment({ companyGuid: user.companyId, returnGuid: id, receiptGuid, file: { buffer, name: f.name, mime: f.type }, actor: user.username || user.fullName || "user" })));
  }
  return NextResponse.json({ message: "Attached", saved }, { status: 201 });
});
