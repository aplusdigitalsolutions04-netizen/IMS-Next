import { randomUUID } from "crypto";
import { ImapFlow } from "imapflow";
import { simpleParser } from "mailparser";
import { mysqlPool } from "./db";
import { ensureMessageAddressColumns } from "./mailer";

// Lets a received reply be joined straight to the order it was about, via
// the sent email it replied to (which now carries orderGuid — see
// lib/mailer.js's ensureSentLogColumn) — see
// app/api/orders/[orderGuid]/email-history/route.js. Without this, showing
// "here's the reply text" in an order's email history would mean
// re-deriving the In-Reply-To/References match at read time instead of
// once, here, when it's actually known.
let messagesMigrated = false;
async function ensureMessagesColumn() {
  if (messagesMigrated) return;
  try {
    await mysqlPool.query("ALTER TABLE email_messages ADD COLUMN repliedToSentLogGuid CHAR(36) NULL");
  } catch (err) {
    if (err.code !== "ER_DUP_FIELDNAME") throw err;
  }
  await ensureMessageAddressColumns();
  messagesMigrated = true;
}


// "a@x.com, b@y.com" from a mailparser address field (one object or a list of them): the plain addresses only.
const addressesOf = (field) =>
  (field ? (Array.isArray(field) ? field : [field]) : []).flatMap((t) => t.value || []).map((a) => a.address).filter(Boolean).join(", ");

// Mail sent from this mailbox OUTSIDE the app (Gmail / webmail / phone) is only in the server's Sent folder. Pull that
// folder too, into email_sent_log, so a mailbox's Sent tab is complete. Mail the app itself sent is already logged
// there (matched by Message-ID) and is skipped; so is a copy another account row of the same mailbox already stored.
async function syncSentFolder(client, account) {
  const boxes = await client.list();
  const box =
    boxes.find((b) => b.specialUse === "\\Sent") ||
    boxes.find((b) => /^(inbox[./])?sent( items| mail| messages)?$/i.test(b.path)) ||
    boxes.find((b) => /sent/i.test(b.path) && !/draft|trash|spam/i.test(b.path));
  if (!box) return 0;

  let saved = 0;
  const lock = await client.getMailboxLock(box.path);
  try {
    const since = account.lastPolledAt
      ? new Date(new Date(account.lastPolledAt).getTime() - 2 * 24 * 3600 * 1000)
      : new Date(Date.now() - 30 * 24 * 3600 * 1000);
    let uids = (await client.search({ since }, { uid: true })) || [];
    uids = uids.slice(-300);
    if (!uids.length) return 0;

    const listed = [];
    for await (const m of client.fetch(uids, { envelope: true, uid: true }, { uid: true })) {
      if (m.envelope?.messageId) listed.push({ uid: m.uid, id: m.envelope.messageId });
    }
    if (!listed.length) return 0;
    const [have] = await mysqlPool.query("SELECT messageId FROM email_sent_log WHERE messageId IN (?)", [listed.map((x) => x.id)]);
    const known = new Set(have.map((r) => r.messageId));

    for (const { uid, id } of listed) {
      if (known.has(id)) continue;
      const msg = await client.fetchOne(uid, { source: true }, { uid: true });
      if (!msg?.source) continue;
      const parsed = await simpleParser(msg.source);
      const to = (parsed.to ? (Array.isArray(parsed.to) ? parsed.to : [parsed.to]) : []).flatMap((t) => t.value || []).map((a) => a.address).filter(Boolean).join(", ");
      await mysqlPool.query(
        `INSERT INTO email_sent_log (guid, companyGuid, purpose, toAddress, subject, body, messageId, emailAccountGuid, sentAt)
         VALUES (UUID(), ?, ?, ?, ?, ?, ?, ?, ?)`,
        [account.companyGuid || null, account.purpose || "general", to || "(unknown)", parsed.subject || "(no subject)", parsed.text || null, id, account.guid, parsed.date || new Date()]
      );
      saved += 1;
    }
  } finally {
    lock.release();
  }
  return saved;
}

// Fetches unseen messages from one account's inbox via IMAP, stores them in
// email_messages (deduped by Message-ID), and flags them \Seen on the server
// so the next poll only picks up genuinely new mail — no separate cursor
// bookkeeping needed beyond that.
async function pollAccount(account) {
  await ensureMessagesColumn();
  const client = new ImapFlow({
    host: account.imapHost,
    port: Number(account.imapPort) || 993,
    secure: !!account.imapSecure,
    auth: { user: account.smtpUser, pass: account.smtpPass },
    logger: false,
  });

  let saved = 0;
  await client.connect();
  try {
    const lock = await client.getMailboxLock("INBOX");
    try {
      // Every message in a recent window — NOT just the unread ones: mail already opened in webmail / on a phone
      // is \Seen on the server and used to be skipped forever, so "received mail not showing". Re-listing a
      // message is harmless (deduped by Message-ID below); only the cheap envelope is fetched to check that.
      const since = account.lastPolledAt
        ? new Date(new Date(account.lastPolledAt).getTime() - 2 * 24 * 3600 * 1000)
        : new Date(Date.now() - 30 * 24 * 3600 * 1000);
      let uids = (await client.search({ since }, { uid: true })) || [];
      uids = uids.slice(-300); // newest 300 at most per poll

      const known = new Set();
      if (uids.length) {
        const [have] = await mysqlPool.query("SELECT messageId FROM email_messages WHERE emailAccountGuid = ?", [account.guid]);
        for (const r of have) known.add(r.messageId);
      }
      const fresh = [];
      if (uids.length) {
        for await (const m of client.fetch(uids, { envelope: true, uid: true }, { uid: true })) {
          const id = m.envelope?.messageId || `no-id-${account.guid}-${m.uid}`;
          if (!known.has(id)) fresh.push(m.uid);
        }
      }

      for (const uid of fresh) {
        const msg = await client.fetchOne(uid, { source: true, envelope: true }, { uid: true });
        if (!msg?.source) continue;
        const parsed = await simpleParser(msg.source);
        const messageId = parsed.messageId || `no-id-${account.guid}-${uid}`;

        const [existing] = await mysqlPool.query(
          "SELECT guid FROM email_messages WHERE emailAccountGuid = ? AND messageId = ?",
          [account.guid, messageId]
        );
        if (existing.length === 0) {
          const newMessageGuid = randomUUID();
          await mysqlPool.query(
            `INSERT INTO email_messages
               (guid, emailAccountGuid, companyGuid, purpose, messageId, fromAddress, fromName, subject, bodyText, bodyHtml, receivedAt, isRead,
                toAddresses, ccAddresses, referencesHeader)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`,
            [
              newMessageGuid, account.guid, account.companyGuid, account.purpose, messageId,
              parsed.from?.value?.[0]?.address || null, parsed.from?.value?.[0]?.name || null,
              parsed.subject || "(no subject)", parsed.text || null, parsed.html || null,
              parsed.date || new Date(),
              addressesOf(parsed.to) || null, addressesOf(parsed.cc) || null,
              (Array.isArray(parsed.references) ? parsed.references : parsed.references ? [parsed.references] : []).join(" ") || null,
            ]
          );
          saved += 1;

          // This reply's In-Reply-To/References headers point back at the
          // Message-ID of whatever we originally sent — match against that
          // to cancel the pending reminder for it. Note this isn't scoped to
          // "same address"/"same mailbox" at all — a reply threads by
          // Message-ID regardless of which address or account it actually
          // arrives at, which is exactly what makes an order's email history
          // still pick it up even when the reply doesn't come back from the
          // same address the original was sent to.
          const repliedToIds = [
            parsed.inReplyTo,
            ...(Array.isArray(parsed.references) ? parsed.references : parsed.references ? [parsed.references] : []),
          ].filter(Boolean);
          if (repliedToIds.length > 0) {
            const [matchedSent] = await mysqlPool.query(
              "SELECT guid FROM email_sent_log WHERE messageId IN (?) LIMIT 1",
              [repliedToIds]
            );
            await mysqlPool.query(
              `UPDATE email_sent_log SET repliedAt = NOW() WHERE repliedAt IS NULL AND messageId IN (?)`,
              [repliedToIds]
            );
            if (matchedSent.length > 0) {
              await mysqlPool.query(
                "UPDATE email_messages SET repliedToSentLogGuid = ? WHERE guid = ?",
                [matchedSent[0].guid, newMessageGuid]
              );
            }
          }
        }
      }
    } finally {
      lock.release();
    }
    // a Sent-folder problem must not break the inbox sync
    try { await syncSentFolder(client, account); } catch (err) { console.error(`[imap] Sent folder sync failed for ${account.accountName || account.guid}:`, err.message); }
  } finally {
    await client.logout().catch(() => {});
  }

  await mysqlPool.query("UPDATE email_accounts SET lastPolledAt = NOW() WHERE guid = ?", [account.guid]);
  return saved;
}

// The Inbox page (see EmailInbox.jsx) polls on a client-side timer — every
// open tab, for every user who has the page open, independently. With no
// server-side worker there's no natural place to coordinate that, so a
// shared mailbox with two tabs open (or two team members both on the Inbox
// page) fires concurrent IMAP logins to the same account. Most IMAP
// providers (Hostinger included) cap concurrent connections per mailbox and
// rate-limit rapid re-auth — past that, connections start failing, which is
// what shows up as "it worked once, then keeps disconnecting." Throttling
// per-account here (not per ownerId — a shared account can be polled by
// different owners at once too) collapses all of that into one real IMAP
// connection per account per window, cached on globalThis to survive
// Next.js dev hot-reload the same way the auth caches in lib/auth.js do.
const globalForCache = globalThis;
const _pollState = globalForCache.__imsImapPollState || new Map();
if (!globalForCache.__imsImapPollState) globalForCache.__imsImapPollState = _pollState;
const POLL_THROTTLE_MS = 20_000;

async function pollAccountThrottled(account) {
  const state = _pollState.get(account.guid) || { inFlight: null, lastAt: 0, lastResult: null };
  _pollState.set(account.guid, state);

  if (state.inFlight) return state.inFlight;
  if (state.lastResult && Date.now() - state.lastAt < POLL_THROTTLE_MS) return state.lastResult;

  state.inFlight = (async () => {
    let result;
    try {
      const saved = await pollAccount(account);
      result = { ok: true, newMessages: saved };
    } catch (err) {
      result = { ok: false, error: err.message };
    }
    state.lastResult = result;
    state.lastAt = Date.now();
    state.inFlight = null;
    return result;
  })();

  return state.inFlight;
}

// Polls every active, IMAP-enabled account. Returns a per-account summary —
// a failure on one account (bad creds, host unreachable) doesn't stop the
// others from being checked.
// `ownerId` scopes this to one user's own accounts (everyone but Admin) —
// polling (and its "Checked N account(s)" summary) shouldn't surface how
// many accounts *other* people added, matching the same visibility
// /api/email-accounts already enforces.
export async function pollAllInboxes(ownerId = null) {
  const clause = ownerId ? "AND (createdBy = ? OR JSON_CONTAINS(sharedWith, JSON_QUOTE(?)))" : "";
  const params = ownerId ? [ownerId, String(ownerId)] : [];
  const [accounts] = await mysqlPool.query(
    `SELECT * FROM email_accounts WHERE isActive = 1 AND imapEnabled = 1 AND imapHost IS NOT NULL AND imapHost != '' ${clause}`,
    params
  );

  const results = [];
  for (const account of accounts) {
    const result = await pollAccountThrottled(account);
    results.push({ accountName: account.accountName, guid: account.guid, ...result });
  }
  return results;
}
