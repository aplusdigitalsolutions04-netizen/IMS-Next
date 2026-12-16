import { ApiError } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";

// Catch-all for an address under this folder that has no route of its own (a mistyped or removed endpoint, or a server that
// has not picked a new route up yet). Specific routes always win over this one. It answers with JSON instead of an HTML
// page, and because it runs through withErrorHandling the call also appears in Settings > API Logs.
const notFound = withErrorHandling(async (request) => {
  const { pathname } = new URL(request.url);
  throw new ApiError(404, `This action was not found on the server (${request.method} ${pathname}). Refresh the page and try again; if it keeps happening, tell the admin.`);
});

export const GET = notFound;
export const POST = notFound;
export const PUT = notFound;
export const PATCH = notFound;
export const DELETE = notFound;
