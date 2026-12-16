import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, authorizeMasterWrite, ApiError } from "@/lib/auth";
import { saveUploadedFile, deleteUploadedFile } from "@/lib/upload";
import { withErrorHandling } from "@/lib/apiResponse";
import { ensureChallanSchema } from "@/lib/challanMigration";

const ALLOWED_TYPES = ["image/png", "image/jpeg", "image/webp"];

// The logo printed on this company's CHALLANS (Company Master > Challan details). Separate from the general
// company logo and is used only on challans (no fallback to the general logo).
export const POST = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  authorizeMasterWrite(user, "companyMaster", { isCreate: false, denyMessage: "You do not have permission to edit companies." });
  await ensureChallanSchema();

  const { id } = await params;
  const [existing] = await mysqlPool.query("SELECT guid, challanLogoFilename FROM companies WHERE guid = ?", [id]);
  if (existing.length === 0) throw new ApiError(404, "Company not found.");

  const file = (await request.formData()).get("file");
  if (!file || typeof file.arrayBuffer !== "function") throw new ApiError(400, "No file uploaded");
  if (!ALLOWED_TYPES.includes(file.type)) throw new ApiError(400, "Logo must be a PNG, JPG, or WEBP image.");
  if (file.size > 2 * 1024 * 1024) throw new ApiError(413, "Logo image too large (max 2 MB)");

  const saved = await saveUploadedFile(file, { prefix: `challan-logo-${id}`, folder: "companyLogo" });
  await mysqlPool.query("UPDATE companies SET challanLogoFilename = ? WHERE guid = ?", [saved.filename, id]);
  if (existing[0].challanLogoFilename) deleteUploadedFile(existing[0].challanLogoFilename);

  return NextResponse.json({ message: "Challan logo updated.", challanLogoFilename: saved.filename });
});

export const DELETE = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  authorizeMasterWrite(user, "companyMaster", { isCreate: false, denyMessage: "You do not have permission to edit companies." });
  await ensureChallanSchema();

  const { id } = await params;
  const [existing] = await mysqlPool.query("SELECT challanLogoFilename FROM companies WHERE guid = ?", [id]);
  if (existing.length === 0) throw new ApiError(404, "Company not found.");
  await mysqlPool.query("UPDATE companies SET challanLogoFilename = NULL WHERE guid = ?", [id]);
  if (existing[0].challanLogoFilename) deleteUploadedFile(existing[0].challanLogoFilename);
  return NextResponse.json({ message: "Challan logo removed." });
});
