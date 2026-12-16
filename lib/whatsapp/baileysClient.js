import fs from "fs";
import path from "path";
import { EventEmitter } from "events";

// A WhatsApp Web client that needs NO Chrome: it talks to WhatsApp over a plain WebSocket (Baileys), so it also runs on hosts where
// a browser cannot be installed. It offers the small part of the whatsapp-web.js client that lib/whatsapp/service.js uses
// (events qr / authenticated / ready / disconnected / message, sendMessage, getNumberId, getProfilePicUrl, getContactLidAndPhone,
// logout, destroy), so the rest of the bot does not know which one is running.
//
// Chat ids are kept in the whatsapp-web.js style ("9198...@c.us") so chats saved earlier keep matching; they are turned back into
// WhatsApp's "@s.whatsapp.net" form only when talking to WhatsApp.
const toWeb = (jid) => String(jid || "").replace(/@s\.whatsapp\.net$/, "@c.us");
const toWa = (id) => String(id || "").replace(/@c\.us$/, "@s.whatsapp.net");
const digits = (s) => String(s || "").replace(/\D/g, "");

// the plain text / kind of one incoming WhatsApp message
function describe(message) {
  let m = message || {};
  if (m.ephemeralMessage?.message) m = m.ephemeralMessage.message;
  if (m.viewOnceMessage?.message) m = m.viewOnceMessage.message;
  if (m.viewOnceMessageV2?.message) m = m.viewOnceMessageV2.message;
  if (m.documentWithCaptionMessage?.message) m = m.documentWithCaptionMessage.message;
  if (m.conversation != null) return { type: "chat", body: m.conversation };
  if (m.extendedTextMessage) return { type: "chat", body: m.extendedTextMessage.text || "" };
  if (m.imageMessage) return { type: "image", body: m.imageMessage.caption || "", mime: m.imageMessage.mimetype };
  if (m.videoMessage) return { type: "video", body: m.videoMessage.caption || "", mime: m.videoMessage.mimetype };
  if (m.audioMessage) return { type: m.audioMessage.ptt ? "ptt" : "audio", body: "", mime: m.audioMessage.mimetype };
  if (m.documentMessage) return { type: "document", body: m.documentMessage.caption || m.documentMessage.fileName || "", mime: m.documentMessage.mimetype, fileName: m.documentMessage.fileName };
  if (m.stickerMessage) return { type: "sticker", body: "", mime: m.stickerMessage.mimetype };
  if (m.locationMessage || m.liveLocationMessage) return { type: "location", body: "" };
  if (m.contactMessage) return { type: "vcard", body: m.contactMessage.displayName || "" };
  if (m.contactsArrayMessage) return { type: "multi_vcard", body: "" };
  return { type: "unknown", body: "" };
}

export function createBaileysClient({ sessionDir }) {
  const ev = new EventEmitter();
  const client = Object.assign(ev, { info: null, sock: null });
  let stopped = false;
  let retry = 0;
  let baileys = null;
  const lidToPhone = new Map(); // "@lid" chat id -> phone digits, learned from the messages

  // Numbers saved in the phone's address book (a contact that has a saved name). WhatsApp sends them after linking; they are
  // kept in a file so they are still known after a restart.
  const savedFile = path.join(sessionDir, "saved-contacts.json");
  const saved = new Set();
  try { for (const n of JSON.parse(fs.readFileSync(savedFile, "utf8"))) saved.add(String(n)); } catch { /* none yet */ }
  let saveTimer = null;
  const persistSaved = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { try { fs.mkdirSync(sessionDir, { recursive: true }); fs.writeFileSync(savedFile, JSON.stringify([...saved])); } catch { /* not critical */ } }, 3000);
  };
  const learnContacts = (list) => {
    for (const c of list || []) {
      // a contact is known by its phone number and / or its "@lid" id
      const keys = [];
      for (const x of [c.phoneNumber, c.id, c.lid]) {
        const v = String(x || "");
        if (v.endsWith("@s.whatsapp.net")) keys.push(digits(v.split("@")[0]));
        else if (v.endsWith("@lid")) keys.push(`lid:${digits(v.split("@")[0])}`);
      }
      if (!keys.length) continue;
      if (c.name) keys.forEach((k) => saved.add(k));
      else if ("name" in c) keys.forEach((k) => saved.delete(k));
    }
    persistSaved();
  };

  async function connect() {
    baileys = await import("@whiskeysockets/baileys");
    const makeWASocket = baileys.makeWASocket || baileys.default;
    const { fetchLatestBaileysVersion, DisconnectReason, Browsers } = baileys;
    const loadAuthState = baileys.useMultiFileAuthState; // (not a React hook)
    const pino = (await import("pino")).default;
    fs.mkdirSync(sessionDir, { recursive: true });
    const { state, saveCreds } = await loadAuthState(sessionDir);
    let version;
    try { version = (await fetchLatestBaileysVersion()).version; } catch { /* the library's built-in version is used */ }

    const sock = makeWASocket({
      auth: state,
      ...(version ? { version } : {}),
      logger: pino({ level: "silent" }),
      browser: Browsers.macOS("Desktop"),
      markOnlineOnConnect: false,
      syncFullHistory: false,
    });
    client.sock = sock;
    sock.ev.on("creds.update", saveCreds);
    sock.ev.on("contacts.upsert", learnContacts);
    sock.ev.on("contacts.update", learnContacts);
    sock.ev.on("messaging-history.set", (h) => learnContacts(h?.contacts));

    sock.ev.on("connection.update", (u) => {
      if (u.qr) ev.emit("qr", u.qr);
      if (u.connection === "open") {
        retry = 0;
        // Ask WhatsApp for the phone's address book (names saved in the phone), so saved contacts are known even for a login made earlier
        setTimeout(() => { Promise.resolve(sock.resyncAppState?.(["critical_unblock_low", "regular_high", "regular_low", "regular", "critical_block"], true)).catch(() => {}); }, 8000);
        client.info = { wid: { user: digits(sock.user?.id?.split(":")[0]) }, pushname: sock.user?.name || "" };
        ev.emit("authenticated");
        ev.emit("ready");
      }
      if (u.connection === "close") {
        if (stopped) return;
        const code = u.lastDisconnect?.error?.output?.statusCode;
        if (code === DisconnectReason.loggedOut) {
          fs.rmSync(sessionDir, { recursive: true, force: true }); // the phone removed this device: a fresh QR is needed
          ev.emit("disconnected", "logged out from the phone");
          return;
        }
        if (code === DisconnectReason.connectionReplaced) { ev.emit("disconnected", "this WhatsApp login was opened on another computer / server"); return; }
        // connection lost, or WhatsApp asked for a restart right after the QR was scanned: reconnect by itself, again and again
        // (a connected WhatsApp stays connected until someone disconnects it or logs it out from the phone)
        retry += 1;
        ev.emit("reconnecting");
        setTimeout(() => { if (!stopped) connect().catch(() => { /* the next close event retries */ }); }, Math.min(1500 * retry, 30000));
      }
    });

    sock.ev.on("messages.upsert", ({ messages, type }) => {
      if (type !== "notify") return;
      for (const m of messages || []) {
        const jid = m.key?.remoteJid;
        if (!jid || !m.message) continue;
        const d = describe(m.message);
        const alt = m.key.remoteJidAlt || m.key.participantAlt;
        if (jid.endsWith("@lid") && alt) lidToPhone.set(toWeb(jid), digits(alt.split("@")[0]));
        const from = toWeb(jid);
        const phone = jid.endsWith("@lid") ? lidToPhone.get(from) || "" : digits(jid.split("@")[0]);
        ev.emit("message", {
          from,
          fromMe: !!m.key.fromMe,
          isStatus: jid === "status@broadcast",
          type: d.type,
          body: d.body,
          // the photo / file / voice note itself, in whatsapp-web.js' shape ({ mimetype, data (base64), filename })
          downloadMedia: async () => {
            if (!["image", "video", "audio", "ptt", "document", "sticker"].includes(d.type)) return null;
            const buffer = await baileys.downloadMediaMessage(m, "buffer", {}, { logger: pino({ level: "silent" }), reuploadRequest: sock.updateMediaMessage });
            return { mimetype: d.mime || "application/octet-stream", data: Buffer.from(buffer).toString("base64"), filename: d.fileName || null };
          },
          getContact: async () => ({ number: phone, pushname: m.pushName || "", name: "", isMyContact: (!!phone && saved.has(phone)) || (jid.endsWith("@lid") && saved.has(`lid:${digits(jid.split("@")[0])}`)) }),
        });
      }
    });
  }

  client.initialize = async () => { stopped = false; await connect(); };

  client.sendMessage = async (chatId, text) => {
    if (!client.sock) throw new Error("WhatsApp is not connected");
    return client.sock.sendMessage(toWa(chatId), { text: String(text) });
  };

  client.getNumberId = async (number) => {
    const [r] = (await client.sock.onWhatsApp(`${digits(number)}@s.whatsapp.net`)) || [];
    return r?.exists ? { _serialized: toWeb(r.jid) } : null;
  };

  client.getProfilePicUrl = async (chatId) => {
    // the small picture first (it is all the chat list needs and it is far more often allowed), then the full one; a "@lid" chat
    // is also tried by the phone number learned from its messages
    const jids = [toWa(chatId)];
    const phone = lidToPhone.get(chatId);
    if (chatId.endsWith("@lid") && phone) jids.push(`${phone}@s.whatsapp.net`);
    for (const jid of jids) for (const kind of ["preview", "image"]) {
      try { const url = await client.sock.profilePictureUrl(jid, kind, 10000); if (url) return url; } catch { /* private, none, or not allowed: try the next */ }
    }
    return undefined;
  };

  client.getContactLidAndPhone = async (ids) => ids.map((id) => ({ lid: id, pn: lidToPhone.get(id) || "" }));

  client.destroy = async () => {
    stopped = true;
    try { client.sock?.end(undefined); } catch { /* already closed */ }
    client.sock = null;
  };

  client.logout = async () => {
    try { await client.sock?.logout(); } catch { /* already logged out */ }
    fs.rmSync(sessionDir, { recursive: true, force: true });
  };

  return client;
}

export const baileysSessionExists = (sessionDir) => fs.existsSync(path.join(sessionDir, "creds.json"));
