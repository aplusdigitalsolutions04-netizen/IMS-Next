import { NextResponse } from "next/server";
import { authenticateRequest, requireCompany, ApiError } from "@/lib/auth";
import { authorizeInstallations } from "@/lib/installationsAuth";
import { saveUploadedFile } from "@/lib/upload";
import { withErrorHandling } from "@/lib/apiResponse";

// POST multipart { file } -> stores an installation report (PDF or photo) and returns its filename; the caller saves
// that filename on the installation with PUT /api/installations/[id] { installationReport }.
export const POST = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  authorizeInstallations(user, "PUT");

  const formData = await request.formData();
  const file = formData.get("file");
  if (!file || typeof file.arrayBuffer !== "function") throw new ApiError(400, "No file uploaded");
  if (file.size > 15 * 1024 * 1024) throw new ApiError(400, "The report must be smaller than 15 MB.");

  const saved = await saveUploadedFile(file, { prefix: "install-report", folder: "installationReport" });
  return NextResponse.json({ message: "Success", filename: saved.filename });
});
