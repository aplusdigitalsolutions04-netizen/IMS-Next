import { NextResponse } from "next/server";
import { authenticateRequest, requireCompany, requireRoles, ApiError } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { getAiImageSettings, saveAiImageSettings, countNeedingPictures, runForCompany } from "@/lib/aiImages";
import { checkOpenAIKey } from "@/lib/aiParse";

const admin = async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requireRoles(user, ["Admin"], "Only an Admin can manage the AI pictures.");
  return user;
};

// settings + how many models still have no picture
export const GET = withErrorHandling(async (request) => {
  const user = await admin(request);
  return NextResponse.json({ ...(await getAiImageSettings(user.companyId)), pending: await countNeedingPictures(user.companyId), hasKey: await checkOpenAIKey() });
});

export const PUT = withErrorHandling(async (request) => {
  const user = await admin(request);
  const body = await parseJsonBody(request);
  try { return NextResponse.json(await saveAiImageSettings(user.companyId, { autoImages: !!body.autoImages, autoDaily: body.autoDaily }, user.username || "Admin")); }
  catch (err) { throw err.status ? new ApiError(err.status, err.message) : err; }
});

// run now for a number of models (at most 25 per click; each costs a few paise of AI usage)
export const POST = withErrorHandling(async (request) => {
  const user = await admin(request);
  if (!(await checkOpenAIKey())) throw new ApiError(400, "No OpenAI key is set. Add it in Manage AI Settings first.");
  const body = await parseJsonBody(request).catch(() => ({}));
  const n = Math.min(Math.max(parseInt(body.count, 10) || 10, 1), 25);
  const r = await runForCompany(user.companyId, n, user.username || "Admin", body.itemVariantId ? String(body.itemVariantId) : null);
  return NextResponse.json({ ...r, pending: await countNeedingPictures(user.companyId) });
});
