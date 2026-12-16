// Helpers for email bodies that are written in the rich-text editor (stored/sent as HTML) but may still be
// plain text in older templates. Safe to import from both the browser and the server.
export const looksLikeHtml = (text) =>
  /<\/?(b|strong|i|em|u|p|br|div|span|ul|ol|li|a|img|h[1-6]|table|tr|td|font)\b[^>]*>/i.test(String(text || ""));

export const escapeHtml = (s) =>
  String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export const plainToHtml = (text) => escapeHtml(text).replace(/\r?\n/g, "<br>");

// Whatever a template/body holds -> HTML the rich-text editor can show.
export const bodyAsHtml = (text) => (looksLikeHtml(text) ? String(text) : plainToHtml(text));

export const htmlToText = (html) =>
  String(html || "")
    .replace(/<(br|\/p|\/div|\/li)\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .trim();

// true when there is nothing visible (no text and no image)
export const htmlIsEmpty = (html) => !/<img\b/i.test(String(html || "")) && htmlToText(html) === "";

// An <img> with no width/height of its own (e.g. a logo pasted into a signature) is shown at its FULL pixel size by
// mail clients - far too big. Give such images a sensible cap; images that already have a size are left alone.
export const limitUnsizedImages = (html, { maxHeight = 60, maxWidth = 260 } = {}) =>
  String(html || "").replace(/<img\b[^>]*>/gi, (tag) => {
    const style = (tag.match(/\bstyle=("([^"]*)"|'([^']*)')/i) || [])[2] ?? (tag.match(/\bstyle=("([^"]*)"|'([^']*)')/i) || [])[3] ?? "";
    const sized = /\b(width|height)\s*=/i.test(tag) || /(^|;|\s)(width|height|max-width|max-height)\s*:/i.test(style);
    if (sized) return tag;
    const cap = `max-height:${maxHeight}px;max-width:${maxWidth}px;width:auto;height:auto;`;
    if (/\bstyle=/i.test(tag)) return tag.replace(/\bstyle=("([^"]*)"|'([^']*)')/i, (m, q, a, b) => `style="${cap}${a ?? b ?? ""}"`);
    return tag.replace(/<img\b/i, `<img style="${cap}"`);
  });

// ---- Email Account signature -------------------------------------------------------------------------------------
// Every compose screen puts the signature of the account the mail goes out from at the bottom of the body, inside a
// <div data-ims-signature="<account guid>">. The marker lets the screen swap it when another account is picked, tell
// whether it is already there, and treat a body that holds only the signature as empty.
const SIG_ATTR = "data-ims-signature";

/** The signature with the sender's name filled in for {{USER_NAME}} / {{USERNAME}} / {{SENDER_NAME}}; "" when there is none. */
export const fillSignature = (signatureHtml, senderName) =>
  !signatureHtml ? "" : ["{{USER_NAME}}", "{{USERNAME}}", "{{SENDER_NAME}}"].reduce((t, k) => t.split(k).join(senderName || ""), limitUnsizedImages(signatureHtml));

export const hasSignature = (html, accountGuid) => String(html || "").includes(`${SIG_ATTR}="${accountGuid}"`);

/** The body without its signature block (nested <div>s inside the signature are followed to the matching close tag). */
export function stripSignature(html) {
  let s = String(html || "");
  for (;;) {
    const start = s.search(new RegExp(`<div\\b[^>]*${SIG_ATTR}=`, "i"));
    if (start < 0) return s;
    const tag = /<\/?div[^>]*>/gi;
    tag.lastIndex = start;
    let depth = 0;
    let end = -1;
    for (let m = tag.exec(s); m; m = tag.exec(s)) {
      depth += m[0][1] === "/" ? -1 : 1;
      if (depth === 0) { end = m.index + m[0].length; break; }
    }
    s = end < 0 ? s.slice(0, start) : s.slice(0, start) + s.slice(end);
    s = s.replace(/(<br\s*\/?>\s*)+$/i, "");
  }
}

/** Just the signature block (for screens that place it themselves, e.g. above a quoted reply). */
export const signatureBlock = (signatureHtml, accountGuid) =>
  signatureHtml ? `<div ${SIG_ATTR}="${accountGuid || "1"}">${signatureHtml}</div>` : "";

/** The body with the account's signature at the bottom (any signature already there is replaced). */
export const withSignature = (bodyHtml, signatureHtml, accountGuid) => {
  const base = stripSignature(bodyHtml);
  if (!signatureHtml) return base;
  return `${base}<br><div ${SIG_ATTR}="${accountGuid || "1"}">${signatureHtml}</div>`;
};
