import { setCourierAccount } from "@/lib/courierContext";
import { NextResponse } from "next/server";
import { authenticateRequest, requireCompany, requireRoles, ApiError } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { testIndiaPostLogin } from "@/lib/indiaPost";
import { loginToDelhiveryB2B } from "@/lib/delhiveryB2B";
import { loginToDelhivery, getConfig as getDelhiveryConfig } from "@/lib/delhivery";

// POST { provider } -> tries to log in with the saved details so a wrong password / URL / blocked IP shows up straight away
export const POST = withErrorHandling(async (request) => {
  const body = await parseJsonBody(request);
  const user = await authenticateRequest(request);
  requireCompany(user);
  requireRoles(user, ["Admin"], "Only an Admin can test the courier connection.");
  if (!["indiapost", "delhivery_b2c", "delhivery_b2b"].includes(body.provider)) throw new ApiError(400, "Unknown courier.");
  if (body.accountGuid) setCourierAccount(String(body.accountGuid)); // test one of the company's own accounts instead of the shared settings
  try {
    if (body.provider === "indiapost") await testIndiaPostLogin();
    else if (body.provider === "delhivery_b2b") await loginToDelhiveryB2B({ force: true });
    else {
      // Delhivery B2C normally uses a static API token, which has no login to try.
      if ((await getDelhiveryConfig()).apiToken) {
        return NextResponse.json({ ok: true, message: "An API token is saved, so no login is needed. It is checked the first time a shipment is created or tracked." });
      }
      await loginToDelhivery({ force: true });
    }
    return NextResponse.json({ ok: true, message: "Connected. Login worked." });
  } catch (err) {
    // Node's fetch hides the real network reason (ECONNRESET, ENOTFOUND, timeout...) in err.cause.
    const reason = err.cause ? `${err.message}: ${err.cause.code || ""} ${err.cause.message || ""}`.trim() : err.message;
    return NextResponse.json({ ok: false, message: reason });
  }
});
