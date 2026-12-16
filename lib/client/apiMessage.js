// One place that turns a failed request into a message a person can understand.
//
// The server normally answers a failure with JSON { message }, and that message is shown as it is. The cases below are the
// ones that come back WITHOUT a usable message: the request never reached the server (no internet, timeout), the server
// answered with a web page instead of JSON (an unknown address gives an HTML "404"), or an empty answer. Components read
// error.response.data.message (or error.message), so both are filled in here and the screen never shows raw HTML.

const BY_STATUS = {
  400: "The request was not accepted. Please check the details and try again.",
  401: "Your session has expired. Please log in again.",
  403: "You do not have permission to do this.",
  404: "This action was not found on the server (404). Refresh the page and try again; if it keeps happening, tell the admin.",
  405: "This action is not allowed here (405). Refresh the page and try again.",
  408: "The server took too long to answer. Please try again.",
  409: "This could not be done because something has changed. Refresh the page and try again.",
  413: "The file or data you sent is too large.",
  422: "Some of the details are not valid. Please check them and try again.",
  429: "Too many requests. Please wait a minute and try again.",
  502: "The server is not reachable right now. Please try again in a moment.",
  503: "The server is busy or restarting. Please try again in a moment.",
  504: "The server took too long to answer. Please try again.",
};

export function friendlyApiMessage(error) {
  const data = error?.response?.data;
  const own = data && typeof data === "object" && typeof data.message === "string" ? data.message.trim() : "";
  if (own) return own;

  if (!error?.response) {
    if (error?.code === "ECONNABORTED" || /timeout/i.test(String(error?.message || ""))) return "The server took too long to answer. Please try again.";
    return "Cannot reach the server. Check your internet connection and try again.";
  }
  const status = Number(error.response.status);
  if (BY_STATUS[status]) return BY_STATUS[status];
  if (status >= 500) return "Something went wrong on the server. Please try again; if it keeps happening, tell the admin.";
  return `The request failed (${status}). Please try again.`;
}

/** Makes error.message and error.response.data.message readable. Leaves file (blob) answers and real JSON messages alone. */
export function normalizeApiError(error) {
  try {
    if (!error || error.__apiMessageFixed) return error;
    const data = error.response?.data;
    const isBlob = typeof Blob !== "undefined" && data instanceof Blob;
    const hasOwn = data && typeof data === "object" && typeof data.message === "string" && data.message.trim();
    if (!isBlob && !hasOwn) {
      const message = friendlyApiMessage(error);
      if (error.response) error.response.data = { message };
      error.message = message;
    } else if (hasOwn) {
      error.message = data.message.trim();
    }
    error.__apiMessageFixed = true;
  } catch {
    // never let message tidying hide the original error
  }
  return error;
}
