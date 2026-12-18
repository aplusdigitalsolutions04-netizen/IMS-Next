import { NextResponse } from "next/server";
import { ApiError, getAuthenticatedUser } from "./auth";
import { logApiRequest } from "./apiRequestLog";
import { runWithStorageNotice, getStorageNotice } from "./storageNotice";
import { runWithCourierContext } from "./courierContext";
import { bumpDataVersion } from "./dataVersion";

// Every route handler wraps its body in this — mirrors Backend4's
// `express-async-errors` + final error-handling middleware: any thrown
// ApiError becomes its status/message, anything else becomes a 500. It's
// also the single choke point every API route already passes through, so
// it doubles as the central place to record the API request log (who called
// what, when, and — if it failed — why) without touching every route file.
export function withErrorHandling(handler) {
  return async (request, context) => {
    const startedAt = Date.now();
    const { pathname } = new URL(request.url);
    const ipAddress = request.headers.get("x-forwarded-for") || null;

    // Fire-and-forget — logging must never add latency to the actual
    // response, and must never itself require (or fail) auth. Resolved
    // lazily (not awaited up front) so it doesn't serialize in front of the
    // handler; the 30s in-memory user cache in getAuthenticatedUser means
    // this and the handler's own authenticateRequest() call share one DB hit.
    const record = (statusCode, isError, errorMessage, errorStack) => {
      // the "anything changed?" check runs every few seconds per open tab: it is not worth a log row
      if (pathname === "/api/data-version" && !isError) return;
      getAuthenticatedUser(request)
        .catch(() => null)
        .then((user) =>
          logApiRequest({
            user,
            method: request.method,
            path: pathname,
            statusCode,
            isError,
            errorMessage,
            errorStack,
            durationMs: Date.now() - startedAt,
            ipAddress,
          })
        )
        .catch(() => {});
    };

    try {
      // X-Courier-Account: the courier account (Courier Settings) the page works with; see lib/courierContext.js
      const courierAccount = String(request.headers.get("x-courier-account") || "").slice(0, 64) || null;
      const response = await runWithCourierContext(courierAccount, () => runWithStorageNotice(async () => {
        const res = await handler(request, context);
        // a file of this request was kept on the server's disk (Google Drive not connected): tell the browser
        if (getStorageNotice()?.local) {
          try { res.headers.set("X-Storage-Notice", "local"); } catch { /* an immutable response: no notice */ }
        }
        return res;
      }));
      record(response?.status ?? 200, false, null, null);
      // a successful change of any kind tells every open browser to download its lists again (see lib/dataVersion.js)
      if (!["GET", "HEAD", "OPTIONS"].includes(request.method) && (response?.status ?? 200) < 400 && !pathname.startsWith("/api/auth/")) bumpDataVersion();
      return response;
    } catch (err) {
      if (err instanceof ApiError) {
        // ApiError.message is already the human-readable reason (e.g.
        // "Serial not found") — still capture the stack too, so a report
        // reader can see exactly which line threw it, not just the message.
        record(err.status, true, err.message, err.stack);
        return NextResponse.json({ message: err.message }, { status: err.status });
      }
      // The old Bulk Orders routes (app/api/bulk-orders) belong to a feature whose tables were never created here:
      // say so clearly instead of a 500 with a raw SQL message.
      if (err?.code === "ER_NO_SUCH_TABLE" && /bulkorder/i.test(String(err.message))) {
        record(501, true, "Bulk orders are not available in this version of IMS.", err.stack);
        return NextResponse.json({ message: "Bulk orders are not available in this version of IMS." }, { status: 501 });
      }
      // A bad value sent by the caller (missing field, text too long, wrong type) is the caller's mistake: 400, not 500.
      const badInput = clientInputError(err);
      if (badInput) {
        record(400, true, badInput, err.stack);
        return NextResponse.json({ message: badInput }, { status: 400 });
      }
      console.error("[api] Unhandled error:", err.stack || err);
      record(500, true, err.message || "Internal server error", err.stack);
      return NextResponse.json({ message: err.message || "Internal server error" }, { status: 500 });
    }
  };
}

// MySQL errors that only mean "the request carried a bad / missing value".
function clientInputError(err) {
  const msg = String(err?.message || "");
  if (/Bind parameters must not contain undefined/i.test(msg)) return "A required field is missing.";
  switch (err?.code) {
    case "ER_DATA_TOO_LONG": return "One of the values is too long.";
    case "ER_BAD_NULL_ERROR":
    case "ER_NO_DEFAULT_FOR_FIELD": return "A required field is missing.";
    case "ER_TRUNCATED_WRONG_VALUE":
    case "ER_TRUNCATED_WRONG_VALUE_FOR_FIELD":
    case "ER_WRONG_VALUE_FOR_TYPE":
    case "WARN_DATA_TRUNCATED":
    case "ER_WARN_DATA_OUT_OF_RANGE":
    case "ER_DATA_OUT_OF_RANGE": return "One of the values is not valid.";
    default: return null;
  }
}

// Safe JSON body parse — Backend4 relies on express.json() which tolerates an
// empty body for GET/DELETE; Next's request.json() throws on empty body.
export async function parseJsonBody(request) {
  let text = "";
  try {
    text = await request.text();
  } catch {
    return {};
  }
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    // a body that is there but is not JSON used to be silently treated as {} and then failed later with a 500
    throw new ApiError(400, "The request body is not valid JSON.");
  }
}
