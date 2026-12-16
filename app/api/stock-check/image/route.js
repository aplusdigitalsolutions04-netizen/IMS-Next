import { NextResponse } from "next/server";
import { authenticateRequest, requireCompany, requireRoles, ApiError } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { setImage, removeImage, fetchImageFromUrl } from "@/lib/stockCheck";
import { ensureAiImageColumns } from "@/lib/aiImages";
import { mysqlPool } from "@/lib/db";

// Admin: the picture of a model. Either a file (multipart: itemVariantId + file) or a web address (JSON: itemVariantId + url).
export const POST = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requireRoles(user, ["Admin"], "Only an Admin can change the pictures.");
  try {
    let itemVariantId; let picture;
    if ((request.headers.get("content-type") || "").includes("multipart/form-data")) {
      const fd = await request.formData();
      itemVariantId = String(fd.get("itemVariantId") || "");
      const file = fd.get("file");
      if (!file || typeof file.arrayBuffer !== "function") throw new ApiError(400, "No picture chosen.");
      picture = { buffer: Buffer.from(await file.arrayBuffer()), mime: String(file.type || "").toLowerCase() };
    } else {
      const body = await request.json().catch(() => ({}));
      itemVariantId = String(body.itemVariantId || "");
      if (!body.url) throw new ApiError(400, "Paste the picture link.");
      try { new URL(String(body.url)); } catch { throw new ApiError(400, "That is not a valid link."); }
      picture = await fetchImageFromUrl(body.url);
    }
    if (!itemVariantId) throw new ApiError(400, "Choose the model.");
    await ensureAiImageColumns();
    const filename = await setImage(user.companyId, itemVariantId, picture, user.username || "Admin");
    await mysqlPool.query("UPDATE stock_check_items SET imageBy = NULL, imageNote = NULL WHERE companyGuid = ? AND itemVariantId = ?", [user.companyId, itemVariantId]);
    return NextResponse.json({ image: filename });
  } catch (err) { throw err instanceof ApiError ? err : err.status ? new ApiError(err.status, err.message) : err; }
});

export const DELETE = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requireRoles(user, ["Admin"], "Only an Admin can change the pictures.");
  const id = new URL(request.url).searchParams.get("itemVariantId") || "";
  if (!id) throw new ApiError(400, "Choose the model.");
  await ensureAiImageColumns();
  await removeImage(user.companyId, id);
  // removed on purpose: the AI must not put a picture back on its own
  await mysqlPool.query("UPDATE stock_check_items SET imageBy = NULL, imageTried = DATE_ADD(NOW(), INTERVAL 3650 DAY), imageNote = 'Removed by Admin' WHERE companyGuid = ? AND itemVariantId = ?", [user.companyId, id]);
  return NextResponse.json({ message: "Removed" });
});
