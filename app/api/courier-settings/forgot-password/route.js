import { NextResponse } from "next/server";
import { authenticateRequest, requireCompany, requireRoles, ApiError } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { getCourierValues } from "@/lib/courierSettings";

// POST { provider: "delhivery_b2b", username? } -> asks Delhivery B2B to send its password-reset mail for that account.
// Delhivery sends the link / OTP to the email registered on the account; the new password is then typed in Courier Settings.
export const POST = withErrorHandling(async (request) => {
  const body = await parseJsonBody(request);
  const user = await authenticateRequest(request);
  requireCompany(user);
  requireRoles(user, ["Admin"], "Only an Admin can reset the courier password.");
  if (body.provider !== "delhivery_b2b") throw new ApiError(400, "Password reset is available for Delhivery B2B only.");

  const v = await getCourierValues("delhivery_b2b");
  const username = String(body.username || v.username || "").trim();
  if (!username) throw new ApiError(400, "Enter the Delhivery B2B username (or save it) first.");

  // same host as the login URL (production by default)
  let origin = "https://ltl-clients-api.delhivery.com";
  try { origin = new URL(v.loginUrl || v.baseUrl || origin).origin; } catch { /* keep the default */ }

  let res;
  try {
    res = await fetch(`${origin}/forgot-password`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ username }),
      signal: AbortSignal.timeout(20000),
    });
  } catch (err) {
    const reason = err.cause ? `${err.message}: ${err.cause.code || ""} ${err.cause.message || ""}`.trim() : err.message;
    return NextResponse.json({ ok: false, message: `Could not reach Delhivery: ${reason}` });
  }
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch { /* not JSON */ }
  const pick = data?.message || data?.error || data?.detail || data?.rmk || data?.errors || text || ""; const said = (typeof pick === "string" ? pick : JSON.stringify(pick)).replace(/\s+/g, " ").slice(0, 400); // objects were shown as [object Object]
  if (!res.ok) return NextResponse.json({ ok: false, message: `Delhivery said (${res.status}): ${said || "no details"}` });
  return NextResponse.json({ ok: true, message: said || "Request sent. Check the email registered on the Delhivery account for the reset link." });
});
