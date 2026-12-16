import nodemailer from "nodemailer";
import sanitizeHtml from "sanitize-html";
import { REMINDER_PURPOSE } from "@/lib/reminderTemplates";
import { bodyAsHtml, limitUnsizedImages } from "@/lib/emailHtml";
import { mysqlPool } from "./db";
import { ensureEmailTemplatesAccountColumn } from "./emailAccountsMigration";
import { forCompanySql, forCompanyParams, companiesOfTemplates } from "./emailTemplateCompanies";
import { readUploadedFileBuffer } from "./upload";

// Lazily add emailAccountGuid to email_sent_log the first time it's needed,
// same self-migrating pattern as lib/aiParse.js — avoids a separate manual
// migration step per environment. Without this column, Sent could only be
// attributed to a "purpose", and two accounts sharing the same purpose (a
// real case — nothing stops it) meant one account's Sent tab silently
// showed the other's mail too.
let sentLogMigrated = false;
// Who else a received mail was sent to (To / Cc) and its References chain, so Reply All can include the other
// people and a reply can be threaded under it. Only mail received after this was added has them.
let messageAddressColumnsReady = false;
export async function ensureMessageAddressColumns() {
  if (messageAddressColumnsReady) return;
  for (const col of ["toAddresses", "ccAddresses", "referencesHeader"]) {
    try {
      await mysqlPool.query(`ALTER TABLE email_messages ADD COLUMN ${col} TEXT NULL`);
    } catch (err) {
      if (err.code !== "ER_DUP_FIELDNAME") throw err;
    }
  }
  messageAddressColumnsReady = true;
}

export async function ensureSentLogColumn() {
  if (sentLogMigrated) return;
  // Everyone who was on Cc, so a reminder can go to the same people as the mail it follows up.
  try {
    await mysqlPool.query("ALTER TABLE email_sent_log ADD COLUMN ccAddress TEXT NULL");
  } catch (err) {
    if (err.code !== "ER_DUP_FIELDNAME") throw err;
  }
  try {
    await mysqlPool.query("ALTER TABLE email_sent_log ADD COLUMN emailAccountGuid CHAR(36) NULL");
  } catch (err) {
    if (err.code !== "ER_DUP_FIELDNAME") throw err;
  }
  // Lets an order's full email history (sent + replies) be looked up by
  // orderGuid — see app/api/orders/[orderGuid]/email-history/route.js.
  // Before this, a sent email had no link back to the order it was about at
  // all (toAddress is just a free-text string, and it can't be trusted:
  // multiple orders can share a buyer/consignee email, and an order's email
  // fields can be edited after the fact).
  try {
    await mysqlPool.query("ALTER TABLE email_sent_log ADD COLUMN orderGuid CHAR(36) NULL");
  } catch (err) {
    if (err.code !== "ER_DUP_FIELDNAME") throw err;
  }
  // The mail as it was written (paragraphs, lists, tables), so Sent Emails can show it the way it went out.
  try {
    await mysqlPool.query("ALTER TABLE email_sent_log ADD COLUMN bodyHtml LONGTEXT NULL");
  } catch (err) {
    if (err.code !== "ER_DUP_FIELDNAME") throw err;
  }
  sentLogMigrated = true;
}

const CSS_SAFE = /^[\w\s#.,%()\-"']+$/;
const STYLE_PROPS = ["text-align", "font-weight", "font-style", "font-size", "font-family", "color", "background-color", "background", "border", "border-collapse", "border-top", "border-bottom", "border-left", "border-right", "padding", "margin", "text-decoration", "width", "line-height"];

/** The mail's HTML as it is kept in the sent log: formatting stays (paragraphs, lists, tables, links, colours), nothing that can run script, no inline (cid) images. */
export function sentLogHtml(html) {
  const h = String(html || "").split("{{COMPANY_LOGO}}").join("");
  if (!h.trim()) return null;
  return sanitizeHtml(h, {
    allowedTags: [...sanitizeHtml.defaults.allowedTags, "img", "span", "u", "s", "font", "h1", "h2", "h3", "div", "table", "thead", "tbody", "tr", "td", "th"],
    allowedAttributes: { a: ["href", "target", "rel"], img: ["src", "alt", "width", "height"], td: ["colspan", "rowspan"], th: ["colspan", "rowspan"], "*": ["style"] },
    allowedStyles: { "*": Object.fromEntries(STYLE_PROPS.map((p) => [p, [CSS_SAFE]])) },
    allowedSchemes: ["http", "https", "mailto", "tel"],
    allowedSchemesByTag: { img: ["http", "https"] },
  }) || null;
}

// Multiple SMTP "accounts" can be configured (Settings > Email Accounts) —
// one per purpose (warranty/dispatch/payment/general), optionally scoped to
// a specific company. Resolution order for a given (companyGuid, purpose):
//   1. exact match: this company + this purpose
//   2. this company + purpose "general"
//   3. global default (companyGuid NULL) for this purpose
//   4. global default (companyGuid NULL) + purpose "general"
//   5. fall back to the single SMTP_* env-var account (legacy behavior)
export async function resolveEmailAccount(companyGuid, purpose) {
  const [rows] = await mysqlPool.query(
    `SELECT * FROM email_accounts WHERE isActive = 1 AND (
       (companyGuid = ? AND purpose = ?) OR
       (companyGuid = ? AND purpose = 'general') OR
       (companyGuid IS NULL AND purpose = ?) OR
       (companyGuid IS NULL AND purpose = 'general')
     )
     ORDER BY
       (companyGuid = ? AND purpose = ?) DESC,
       (companyGuid = ? AND purpose = 'general') DESC,
       (companyGuid IS NULL AND purpose = ?) DESC
     LIMIT 1`,
    [companyGuid, purpose, companyGuid, purpose, companyGuid, purpose, companyGuid, purpose]
  );
  return rows[0] || null;
}

// Same resolution order as resolveEmailAccount, for the (optional) saved
// subject/body template of a purpose — lets a feature call renderTemplate()
// to get {subject, body} with placeholders substituted, then hand that
// straight to sendMail(). Returns null if no template is configured (caller
// should fall back to building its own subject/body in that case).
async function resolveTemplate(companyGuid, purpose) {
  await ensureEmailTemplatesAccountColumn();
  const mine = forCompanySql("email_templates"); // the template is for this company (one of possibly several)
  const [rows] = await mysqlPool.query(
    `SELECT * FROM email_templates WHERE isActive = 1 AND (
       (${mine} AND purpose = ?) OR
       (${mine} AND purpose = 'general') OR
       (companyGuid IS NULL AND purpose = ?) OR
       (companyGuid IS NULL AND purpose = 'general')
     )
     ORDER BY
       (${mine} AND purpose = ?) DESC,
       (${mine} AND purpose = 'general') DESC,
       (companyGuid IS NULL AND purpose = ?) DESC
     LIMIT 1`,
    [
      // WHERE: company+purpose, company+general, shared+purpose
      ...forCompanyParams(companyGuid), purpose, ...forCompanyParams(companyGuid), purpose,
      // ORDER BY: company+purpose, company+general, shared+purpose
      ...forCompanyParams(companyGuid), purpose, ...forCompanyParams(companyGuid), purpose,
    ]
  );
  return rows[0] || null;
}

// Substitutes {{PLACEHOLDER}} tokens in the resolved template's subject/body
// with values from `data` (e.g. { CUSTOMER_NAME: "...", ORDER_ID: "..." }).
// Unmatched placeholders are left as-is so a missing value is obvious.
export async function renderTemplate(companyGuid, purpose, data = {}) {
  const template = await resolveTemplate(companyGuid, purpose);
  if (!template) return null;
  // One template can serve several companies: unless the caller gives it, {{COMPANY_NAME}} is the name of the company the mail is for.
  if (data.COMPANY_NAME === undefined && companyGuid) {
    const [[co]] = await mysqlPool.query("SELECT name FROM companies WHERE guid = ?", [companyGuid]);
    if (co?.name) data = { ...data, COMPANY_NAME: co.name };
  }
  const fill = (text) =>
    Object.entries(data).reduce((acc, [key, value]) => acc.split(`{{${key}}}`).join(value ?? ""), text || "");
  return { subject: fill(template.emailSubject), body: fill(template.emailBody) };
}

export async function resolveEmailAccountByGuid(guid) {
  const [rows] = await mysqlPool.query("SELECT * FROM email_accounts WHERE guid = ? AND isActive = 1", [guid]);
  return rows[0] || null;
}

// A mail server that does not answer must fail with a message in seconds, not hang the request.
const SMTP_TIMEOUTS = { connectionTimeout: 20000, greetingTimeout: 20000, socketTimeout: 90000 };

function transporterFor(account) {
  return nodemailer.createTransport({
    host: account.smtpHost,
    port: Number(account.smtpPort),
    secure: !!account.smtpSecure,
    auth: { user: account.smtpUser, pass: account.smtpPass },
    ...SMTP_TIMEOUTS,
  });
}

// Says in plain words why the mail server refused, and what to check (the raw SMTP text alone, such as "Connection closed unexpectedly",
// does not tell anyone what to do).
function explainSmtpError(err, account) {
  const raw = String(err?.message || err || "");
  const where = account ? ` (account "${account.accountName || account.fromEmail}", ${account.smtpHost}:${account.smtpPort}, SSL ${account.smtpSecure ? "on" : "off"})` : "";
  if (/Connection closed unexpectedly|ECONNRESET|socket hang up|Unexpected socket close/i.test(raw)) {
    return `The mail server closed the connection${where}. Check in Email Accounts: the port and the SSL switch must go together (465 with SSL on, 587 with SSL off), the username and password, and that the host allows this server to send. Very large attachments can also make a server hang up. (${raw})`;
  }
  if (/EAUTH|Invalid login|authentication failed|535/i.test(raw)) return `The mail server refused the username or password${where}. Check them in Email Accounts (a Gmail or Office account needs an app password). (${raw})`;
  if (/ETIMEDOUT|ESOCKET|Greeting never received|Connection timeout/i.test(raw)) return `The mail server did not answer in time${where}. Check the host and port in Email Accounts; some hosts block outgoing mail ports. (${raw})`;
  if (/ECONNREFUSED|ENOTFOUND|EAI_AGAIN/i.test(raw)) return `Could not reach the mail server${where}. Check the host name and port in Email Accounts. (${raw})`;
  if (/size|too large|552|message exceeds/i.test(raw)) return `The mail server refused the mail as too large${where}. Remove some attachments and try again. (${raw})`;
  return raw;
}

function envTransporter() {
  return nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 587),
    secure: process.env.SMTP_SECURE === "true",
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    ...SMTP_TIMEOUTS,
  });
}

const escapeHtml = (str) =>
  (str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\n/g, "<br>");

// Plain-text fallback part for a rich HTML body — good enough for clients
// that don't render HTML, not meant to be a faithful conversion.
const stripHtml = (html) =>
  (html || "")
    .replace(/<(br|\/p|\/div|\/li)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .trim();

// ── Inline images ───────────────────────────────────────────────────────────
// Gmail / Outlook (and most webmail) do NOT display <img src="data:..."> in a
// received mail, so a logo saved in a signature as a data: URI shows up as a
// broken/blank image for the recipient. Every such image is converted here to a
// proper inline attachment (<img src="cid:...">), which all clients show.
//
// {{COMPANY_LOGO}} in a template / body is replaced with the sending company's
// logo (Company Master) the same way.
export const COMPANY_LOGO_TOKEN = "{{COMPANY_LOGO}}";
const EXT_TYPES = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp" };

async function loadCompanyLogo(companyGuid) {
  if (!companyGuid) return null;
  try {
    const [[row]] = await mysqlPool.query("SELECT logoFilename FROM companies WHERE guid = ?", [companyGuid]);
    if (!row?.logoFilename) return null;
    const content = await readUploadedFileBuffer(row.logoFilename);
    if (!content) return null;
    const ext = String(row.logoFilename).split(".").pop().toLowerCase();
    // trust the file's real bytes over its extension: a mismatched content type
    // is what makes Gmail show a broken inline image
    const sniffed = content.subarray(0, 4).toString("hex");
    const real = sniffed.startsWith("89504e47") ? ["image/png", "png"]
      : sniffed.startsWith("ffd8ff") ? ["image/jpeg", "jpg"]
      : sniffed === "52494646" ? ["image/webp", "webp"]
      : null;
    return { content, contentType: real ? real[0] : EXT_TYPES[ext] || "image/png", ext: real ? real[1] : ext };
  } catch (err) {
    console.error("[mailer] Could not load company logo:", err.message);
    return null;
  }
}

export async function embedInlineImages(html, companyGuid) {
  const extra = [];
  let out = html;

  if (out.includes(COMPANY_LOGO_TOKEN)) {
    const logo = await loadCompanyLogo(companyGuid);
    if (logo) {
      const cid = "company-logo@ims";
      extra.push({ filename: `logo.${logo.ext}`, content: logo.content, contentType: logo.contentType, cid, contentDisposition: "inline", headers: { "X-Attachment-Id": cid } });
      out = out.split(COMPANY_LOGO_TOKEN).join(`<img src="cid:${cid}" alt="Company logo" height="60" style="height:60px;max-width:260px;width:auto;display:block;border:0">`);
    } else {
      out = out.split(COMPANY_LOGO_TOKEN).join(""); // company has no logo uploaded
    }
  }

  let n = 0;
  out = out.replace(/(<img\b[^>]*?\bsrc=)(["'])data:(image\/[a-z0-9.+-]+);base64,([^"']+)\2/gi, (match, pre, quote, type, b64) => {
    n += 1;
    const cid = `inline-${Date.now()}-${n}@ims`;
    extra.push({ filename: `image-${n}.${type.split("/")[1].replace("jpeg", "jpg").replace(/\+.*/, "")}`, content: Buffer.from(b64, "base64"), contentType: type, cid, contentDisposition: "inline" });
    return `${pre}${quote}cid:${cid}${quote}`;
  });

  return { html: out, extra };
}

// Actually hands the message to the resolved SMTP account — no reminder
// bookkeeping here, so both the real sendMail() and reminder resends can
// share it without a reminder resend logging itself as needing its own
// follow-up (which would otherwise loop forever).
async function deliver({ companyGuid, purpose = "general", accountGuid, to, cc, bcc, subject, body, bodyHtml, attachments, inReplyTo, references }) {
  // An explicit accountGuid (user picked a specific webmail account to send
  // from) always wins over the automatic purpose/company resolution.
  const account = accountGuid ? await resolveEmailAccountByGuid(accountGuid) : await resolveEmailAccount(companyGuid, purpose);
  // say WHY nothing can be sent instead of failing deep inside SMTP with an empty host
  if (accountGuid && !account) throw new Error("The email account this mail was sent from is inactive or deleted - activate it in Email Accounts, or send a fresh mail from another account.");
  if (!account && !process.env.SMTP_HOST) throw new Error("No email account is set up for this purpose/company (Settings > Email Accounts), so the mail cannot be sent.");
  const transporter = account ? transporterFor(account) : envTransporter();
  const fromEmail = account?.fromEmail || process.env.SMTP_FROM || process.env.SMTP_USER;
  const fromName = account?.fromName || "A Plus Digital Solutions";

  // `bodyHtml` (from the rich-text Compose modal) is already real HTML —
  // including any inline <img src="cid:..."> tags matched to an attachment
  // by that same cid — so it goes straight into the message instead of
  // through escapeHtml()'s plain-text wrapping. `body` alone (the older,
  // plain-text-only callers) keeps the previous escape-and-wrap behavior.
  const rawHtml = bodyHtml ? `<div style="font-family:Arial,sans-serif;font-size:14px;color:#1e293b;line-height:1.6">${bodyHtml}</div>` : `<div style="font-family:Arial,sans-serif;font-size:14px;color:#1e293b;line-height:1.8">${escapeHtml(body)}</div>`;
  const { html, extra } = await embedInlineImages(rawHtml, companyGuid || account?.companyGuid);
  // A mail server (Hostinger especially) sometimes drops a connection at the very start: while connecting, greeting, or logging in. Nothing has
  // been sent at that point, so it is safe to try once more with a fresh connection. A failure while the message itself is going (DATA) is NOT
  // retried, so the same mail can never go out twice.
  // How big the mail is (attachments and inline images): a mail server hangs up on a mail that is too big, and "Connection closed" does not say so.
  const allAttachments = [...(Array.isArray(attachments) ? attachments : []), ...extra];
  const sizeBytes = allAttachments.reduce((sum, a) => sum + (Buffer.isBuffer(a?.content) ? a.content.length : typeof a?.content === "string" ? Buffer.byteLength(a.content) : 0), 0);
  const sizeMb = Math.round((sizeBytes / 1048576) * 10) / 10;
  if (sizeBytes > 25 * 1048576) throw new Error(`The attachments are ${sizeMb} MB in all, which is too big for a mail (most mail servers stop at about 20-25 MB). Remove some attachments (the order's invoice, e-way bill, POD and contract are attached automatically) and send again.`);
  const sendOnce = (t) => t.sendMail({
    from: `"${fromName}" <${fromEmail}>`,
    to,
    ...(cc ? { cc } : {}),
    ...(bcc ? { bcc } : {}),
    subject,
    // a reminder goes out as a reply in the original mail's conversation
    // (a reply written by a person passes the whole chain of earlier Message-IDs as `references`, so mail clients thread it)
    ...(inReplyTo ? { inReplyTo, references: references || inReplyTo } : {}),
    text: (bodyHtml ? stripHtml(bodyHtml) : (body || "")).split(COMPANY_LOGO_TOKEN).join("").trim(),
    html,
    attachments: allAttachments,
  });
  let info;
  try {
    try {
      info = await sendOnce(transporter);
    } catch (first) {
      const early = /^(CONN|EHLO|HELO|STARTTLS|AUTH|MAIL FROM|RCPT TO)/i.test(String(first?.command || "")) || (!first?.command && /Connection closed unexpectedly|ECONNRESET|Greeting never received|socket hang up/i.test(String(first?.message || "")) && !/DATA/i.test(String(first?.response || "")));
      if (!early) throw first;
      console.warn("[mailer] the mail server dropped the connection at the start, trying once more:", first.message);
      await new Promise((r) => setTimeout(r, 1500));
      info = await sendOnce(account ? transporterFor(account) : envTransporter());
    }
  } catch (err) {
    const base = explainSmtpError(err, account);
    throw new Error(sizeMb >= 3 ? `${base} This mail carries about ${sizeMb} MB of attachments: a big mail is a common reason for the server to hang up, so try again with fewer or smaller attachments.` : base);
  }
  return { info, account };
}

// Sends without writing to email_sent_log — for secrets like login OTPs, which
// must not be stored in plain text in the sent-mail history.
export async function sendMailUnlogged(opts) {
  const { info } = await deliver(opts);
  return info;
}

// Generic sender any feature (warranty, dispatch, payment, ...) can call —
// picks the right SMTP account per the resolution order above. Every send is
// logged to email_sent_log (reminders are entirely manual — see Settings >
// Sent Emails — nothing here auto-resends anything).
export async function sendMail({ companyGuid, purpose = "general", accountGuid, to, cc, bcc, subject, body, bodyHtml, attachments, orderGuid, inReplyTo, references }) {
  // A {{VARIABLE}} the template used that nobody filled in must never reach the customer as raw text.
  const left = [...new Set([...`${subject || ""} ${body || ""} ${bodyHtml || ""}`.matchAll(/\{\{\s*([A-Z0-9_]+)\s*\}\}/g)].map((m) => m[1]))].filter((v) => v !== "COMPANY_LOGO");
  if (left.length) throw new Error(`The mail still has unfilled variables (${left.map((v) => `{{${v}}}`).join(", ")}). Fill them in, or take them out of the template, and send again.`);
  const { info, account } = await deliver({ companyGuid, purpose, accountGuid, to, cc, bcc, subject, body, bodyHtml, attachments, inReplyTo, references });

  await ensureSentLogColumn();
  await mysqlPool.query(
    `INSERT INTO email_sent_log (guid, companyGuid, purpose, toAddress, ccAddress, subject, body, messageId, emailAccountGuid, orderGuid, bodyHtml)
     VALUES (UUID(), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [companyGuid || null, purpose, to, addressList(cc).join(", ") || null, subject || null, body || (bodyHtml ? stripHtml(bodyHtml) : null), info?.messageId || null, account?.guid || null, orderGuid || null, bodyHtml ? sentLogHtml(bodyHtml) : null]
  );

  return info;
}

/** "a@x.com, B <b@x.com>; c@x.com" (or an array) -> ["a@x.com", "B <b@x.com>", "c@x.com"], no empty or repeated entries. */
export function addressList(value) {
  const parts = Array.isArray(value) ? value.flatMap((v) => String(v || "").split(/[,;]/)) : String(value || "").split(/[,;]/);
  const seen = new Set();
  return parts.map((p) => p.trim()).filter((p) => {
    const key = (p.match(/<([^>]+)>/)?.[1] || p).toLowerCase();
    if (!p || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// Cc of a reminder: the original mail's Cc + the reminder template's Cc, without anyone who is already a To recipient.
function reminderCc(row, tpl) {
  const bare = (a) => (a.match(/<([^>]+)>/)?.[1] || a).toLowerCase();
  const to = new Set(addressList(row.toAddress).map(bare));
  return addressList([row.ccAddress, tpl.emailCc]).filter((a) => !to.has(bare(a))).join(", ");
}

// Manually triggered from the Sent Emails page, only ever on an explicit click. The wording comes from the chosen
// "reminder" Email Template (Settings > Email Templates) - NOT from code - and goes out as a reply in the original
// mail's conversation, from the same mailbox. Variables available in such a template: {{ORIGINAL_SUBJECT}},
// {{SENT_DATE}}, {{TO_EMAIL}}, {{COMPANY_NAME}}, {{USER_NAME}} (whoever clicked), {{COMPANY_LOGO}}.
export async function sendManualReminder(sentLogGuid, { templateGuid, sender } = {}) {
  await ensureSentLogColumn();
  const [[row]] = await mysqlPool.query("SELECT * FROM email_sent_log WHERE guid = ?", [sentLogGuid]);
  if (!row) throw new Error("Sent email not found");
  if (!templateGuid) throw new Error("Pick a reminder template.");
  const [[tpl]] = await mysqlPool.query("SELECT * FROM email_templates WHERE guid = ? AND purpose = ? AND isActive = 1", [templateGuid, REMINDER_PURPOSE]);
  if (!tpl) throw new Error("That reminder template is missing or inactive - check Settings > Email Templates.");
  // A template can be for several companies now; "all companies" = none listed.
  const tplCompanies = (await companiesOfTemplates([tpl])).get(tpl.guid) || [];
  if (tplCompanies.length && row.companyGuid && !tplCompanies.includes(row.companyGuid)) throw new Error("That reminder template belongs to another company.");

  const senderName = sender?.fullName || sender?.username || "";
  let companyName = "";
  if (row.companyGuid) {
    const [[co]] = await mysqlPool.query("SELECT name FROM companies WHERE guid = ?", [row.companyGuid]);
    companyName = co?.name || "";
  }
  // a reminder of a reminder: "Reminder - I: X" -> X, so subjects don't pile up
  const origSubject = String(row.subject || "").replace(/^\s*Reminder\s*-\s*(I{1,3}|\d+)\s*:\s*/i, "").trim();
  const sentOn = row.sentAt ? new Date(row.sentAt).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "";
  const vars = {
    "{{ORIGINAL_SUBJECT}}": origSubject, "{{SENT_DATE}}": sentOn, "{{TO_EMAIL}}": row.toAddress || "", "{{COMPANY_NAME}}": companyName,
    "{{USER_NAME}}": senderName, "{{USERNAME}}": senderName, "{{SENDER_NAME}}": senderName,
  };
  const fill = (text, html) => Object.entries(vars).reduce((t, [k, v]) => t.split(k).join(html ? escapeHtml(v) : v), String(text || ""));

  const bodyHtml = limitUnsizedImages(fill(bodyAsHtml(tpl.emailBody), true));
  // Must go out through the SAME mailbox the original left from (see deliver's checks); the template's own account is the fallback.
  await deliver({
    companyGuid: row.companyGuid,
    purpose: row.purpose,
    accountGuid: row.emailAccountGuid || tpl.emailAccountGuid || undefined,
    // Everyone on the original mail gets the reminder: all its To recipients, and its Cc (plus the template's own Cc).
    to: addressList(row.toAddress).join(", "),
    cc: reminderCc(row, tpl) || undefined,
    bcc: tpl.emailBcc || undefined,
    subject: fill(tpl.emailSubject, false).trim() || `Reminder: ${origSubject}`,
    bodyHtml,
    inReplyTo: row.messageId || undefined,
  });
  await mysqlPool.query(
    "UPDATE email_sent_log SET remindersSent = remindersSent + 1, lastReminderAt = NOW() WHERE guid = ?",
    [sentLogGuid]
  );
}

// `purpose` defaults to "warranty" (the original behavior) but the Order
// Tracking email-compose flow now lets the user pick a template from ANY
// purpose — whichever one they pick decides which connected account this
// resolves to, by passing that template's own purpose through here.
export async function sendWarrantyEmail({ companyGuid, purpose = "warranty", accountGuid, to, cc, bcc, subject, body, bodyHtml, attachments, orderGuid, inReplyTo, references }) {
  return sendMail({ companyGuid, purpose, accountGuid, to, cc, bcc, subject, body, bodyHtml, attachments, orderGuid, inReplyTo, references });
}
