import { NextResponse } from "next/server";
import { authenticateRequest, requireRoles, ApiError } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { getStatus, startWhatsapp, stopWhatsapp, setBotEnabled } from "@/lib/whatsapp/service";
import { getSetting, setSetting } from "@/lib/whatsapp/db";

// The links in the customers' messages need the IMS web address. When it is not set (WHATSAPP_PUBLIC_URL), the address the Admin opens the app on is remembered.
async function rememberPublicUrl(request) {
  try {
    if (process.env.WHATSAPP_PUBLIC_URL || process.env.NEXT_PUBLIC_APP_URL) return;
    const host = request.headers.get("x-forwarded-host") || request.headers.get("host") || "";
    if (!host || /^(localhost|127\.|\[::1\]|0\.0\.0\.0)/i.test(host)) return;
    const proto = request.headers.get("x-forwarded-proto") || "https";
    const url = `${proto}://${host}`;
    if (!(await getSetting("publicBaseUrl", ""))) await setSetting("publicBaseUrl", url); // never overwrites an address set by hand
  } catch { /* not critical */ }
}

const adminOnly = (user) => requireRoles(user, [], "Only an Admin can manage WhatsApp.");

export const GET = withErrorHandling(async (request) => {
  adminOnly(await authenticateRequest(request));
  rememberPublicUrl(request);
  return NextResponse.json({ data: await getStatus() });
});

export const POST = withErrorHandling(async (request) => {
  adminOnly(await authenticateRequest(request));
  const { action } = await parseJsonBody(request);
  if (action === "start") await startWhatsapp();
  else if (action === "stop") await stopWhatsapp();
  else if (action === "logout") await stopWhatsapp({ logout: true });
  else if (action === "bot_on") await setBotEnabled(true);
  else if (action === "bot_off") await setBotEnabled(false);
  else throw new ApiError(400, "Unknown action");
  return NextResponse.json({ data: await getStatus() });
});
