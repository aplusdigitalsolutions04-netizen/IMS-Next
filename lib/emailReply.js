import { escapeHtml, plainToHtml, htmlToText } from "./emailHtml";

// Builds the pre-filled mail for Reply / Reply All / Forward of a received message.
// Only plain text of the original goes into the quote (never its HTML), so nothing a stranger's mail contains can end
// up running inside the app's editor.

const bare = (a) => String(a || "").replace(/^.*<([^>]+)>.*$/, "$1").trim().toLowerCase();
export const splitAddresses = (v) => String(v || "").split(/[,;]+/).map((s) => s.trim()).filter(Boolean);

/** The addresses of `list` that are not in `excluded`, each once. */
function without(list, excluded) {
  const seen = new Set(excluded.map(bare));
  const out = [];
  for (const a of list) {
    const k = bare(a);
    if (!k || seen.has(k)) continue;
    seen.add(k);
    out.push(a.trim());
  }
  return out;
}

const withPrefix = (subject, kind) => {
  const s = String(subject || "").trim();
  if (kind === "forward") return /^(fwd?)\s*:/i.test(s) ? s : `Fwd: ${s}`.trim();
  return /^re\s*:/i.test(s) ? s : `Re: ${s}`.trim();
};

const whenText = (value) => {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  return `${d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" })}, ${d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", hour12: true }).toLowerCase()}`;
};

const textOf = (m) => String(m.bodyText || (m.bodyHtml ? htmlToText(m.bodyHtml) : "") || "").trim();
const senderText = (m) => (m.fromName ? `${m.fromName} <${m.fromAddress}>` : String(m.fromAddress || ""));
const realMessageId = (id) => (/^<[^<>\s]+>$/.test(String(id || "")) ? String(id) : "");

/** A reply can be threaded only when the original has a real Message-ID, and Reply All needs the stored To/Cc. */
export const canReplyAll = (m) => !!(m && (m.toAddresses || m.ccAddresses));

/**
 * mode: "reply" | "replyAll" | "forward"
 * message: { fromName, fromAddress, subject, bodyText, bodyHtml, receivedAt, toAddresses, ccAddresses, messageId, referencesHeader }
 * myAddresses: the account's own addresses, left out of Reply All.
 * Returns { to, cc, subject, quoteHtml, inReplyTo, references }; the screen adds the signature above `quoteHtml`.
 */
export function buildReplyDraft({ message, mode, myAddresses = [] }) {
  const from = String(message.fromAddress || "").trim();
  if (mode === "forward") {
    const lines = [
      "---------- Forwarded message ---------",
      `From: ${senderText(message)}`,
      `Date: ${whenText(message.receivedAt)}`,
      `Subject: ${message.subject || "(no subject)"}`,
      ...(message.toAddresses ? [`To: ${message.toAddresses}`] : []),
      ...(message.ccAddresses ? [`Cc: ${message.ccAddresses}`] : []),
    ];
    return {
      to: "", cc: "",
      subject: withPrefix(message.subject, "forward"),
      quoteHtml: `<div>${lines.map(escapeHtml).join("<br>")}</div><br>${plainToHtml(textOf(message))}`,
      inReplyTo: "", references: "",
    };
  }
  const cc = mode === "replyAll"
    ? without([...splitAddresses(message.toAddresses), ...splitAddresses(message.ccAddresses)], [...myAddresses, from]).join(", ")
    : "";
  const id = realMessageId(message.messageId);
  const chain = String(message.referencesHeader || "").match(/<[^<>\s]+>/g) || [];
  return {
    to: from,
    cc,
    subject: withPrefix(message.subject, "reply"),
    quoteHtml: `<div>On ${escapeHtml(whenText(message.receivedAt))}, ${escapeHtml(senderText(message))} wrote:</div>` +
      `<blockquote style="margin:6px 0 0 4px;padding-left:10px;border-left:2px solid #cbd5e1;color:#475569">${plainToHtml(textOf(message))}</blockquote>`,
    inReplyTo: id,
    references: id ? [...new Set([...chain, id])].join(" ") : "",
  };
}
