import { NextResponse } from "next/server";
import { authenticateRequest, requireCompany, requireRoles, requirePermission, ApiError } from "@/lib/auth";
import { logAudit } from "@/lib/auditTrail";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { COURIER_PROVIDERS } from "@/lib/courierFields";
import { getCourierFormValues, saveCourierValues } from "@/lib/courierSettings";

const providerOf = (v) => {
  if (!COURIER_PROVIDERS[v]) throw new ApiError(400, "Unknown courier.");
  return v;
};

// GET ?provider=indiapost -> field values for the form (passwords are never sent back, only whether one is saved)
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requirePermission(user, "deliveryPartnerMaster", "You do not have permission to view the courier settings.");
  const params = new URL(request.url).searchParams;

  // ?status=1 -> which couriers already have their required details filled in (for the badges on the courier cards)
  if (params.get("status")) {
    const status = {};
    for (const [id, def] of Object.entries(COURIER_PROVIDERS)) {
      const v = await getCourierFormValues(id);
      const filled = (f) => (f.secret ? v[f.key]?.isSet : !!v[f.key]?.value);
      let ready = def.fields.filter((f) => f.required).every(filled);
      // Delhivery B2C logs in with either an API token or a username + password.
      if (id === "delhivery_b2c") ready = ready && (v.apiToken?.isSet || (v.username?.value && v.password?.isSet));
      status[id] = !!ready;
    }
    return NextResponse.json({ status });
  }

  const provider = providerOf(params.get("provider"));
  return NextResponse.json({ values: await getCourierFormValues(provider) });
});

// PUT { provider, values: { key: value } } -> save. A blank password keeps the saved one. Admin only: these are account logins.
export const PUT = withErrorHandling(async (request) => {
  const body = await parseJsonBody(request);
  const user = await authenticateRequest(request);
  requireCompany(user);
  requireRoles(user, ["Admin"], "Only an Admin can change the courier settings.");
  const provider = providerOf(body.provider);
  try {
    await saveCourierValues(provider, body.values || {}, user.username);
  } catch (err) {
    if (/CREDENTIALS_ENCRYPTION_KEY/.test(err.message)) throw new ApiError(500, err.message);
    throw new ApiError(400, err.message);
  }
  await logAudit(request, user, { action: "Courier settings saved", entityType: "setting", entityName: "Courier settings", summary: "Courier account settings were saved (no secret values are logged)" });
  return NextResponse.json({ message: "Saved" });
});
