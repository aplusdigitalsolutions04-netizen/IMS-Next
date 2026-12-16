import path from "path";
import fs from "fs";
import { execFile } from "child_process";
import { ApiError } from "@/lib/auth";
import { ensureWhatsappTables, getSetting, setSetting, logMessage, touchChat } from "./db";
import { handleIncoming, mediaAck } from "./bot";
import { notifyCustomerCare } from "./notify";
import { saveBufferToDrive } from "@/lib/upload";
import { mysqlPool } from "@/lib/db";
import { createBaileysClient, baileysSessionExists } from "./baileysClient";

// One WhatsApp Web session for the whole server (kept on globalThis so dev hot-reload and route bundles share it).
// status: stopped | starting | qr | authenticated | ready | error
const g = globalThis;
const S = g.__waService || (g.__waService = { client: null, status: "stopped", qr: null, info: null, error: null, manualStop: false, loggedOut: false });

const SESSION_DIR = process.env.WHATSAPP_SESSION_DIR || path.join(process.cwd(), ".wwebjs_auth");
const BAILEYS_DIR = path.join(SESSION_DIR, "baileys");
// WHATSAPP_DRIVER: "chrome" (whatsapp-web.js, needs Chrome), "baileys" (no browser needed) or "auto" (default: Chrome when one is found, else Baileys)
const DRIVER_PREF = (process.env.WHATSAPP_DRIVER || "auto").toLowerCase();
const COUNTRY_CODE = process.env.WHATSAPP_COUNTRY_CODE || "91";

export async function isBotEnabled() {
  return (await getSetting("botEnabled", "1")) === "1";
}
export async function setBotEnabled(on) {
  await setSetting("botEnabled", on ? "1" : "0");
}

const hasSavedLogin = () => fs.existsSync(path.join(SESSION_DIR, "session")) || baileysSessionExists(BAILEYS_DIR);

export async function getStatus() {
  return { status: S.status, qr: S.qr, info: S.info, error: S.error, botEnabled: await isBotEnabled(), driver: S.driver || null, hasSavedSession: hasSavedLogin() };
}

// Which Chrome to drive: the one named in PUPPETEER_EXECUTABLE_PATH, else puppeteer's own download, else a Chrome / Chromium
// already installed on the machine (a VPS usually has /usr/bin/google-chrome or chromium).
async function chromePath() {
  const found = (p) => { try { return !!p && fs.existsSync(p); } catch { return false; } };
  if (found(process.env.PUPPETEER_EXECUTABLE_PATH)) return process.env.PUPPETEER_EXECUTABLE_PATH;
  try {
    const puppeteer = (await import("puppeteer")).default;
    const p = await puppeteer.executablePath();
    if (found(p)) return p;
  } catch { /* try the installed browsers below */ }
  const common = process.platform === "win32"
    ? ["C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"]
    : ["/usr/bin/google-chrome-stable", "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser", "/snap/bin/chromium", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"];
  return common.find(found);
}

// Turns the raw failure into something the person at the WhatsApp page can act on.
function explainStartError(e) {
  const m = String(e?.message || e);
  if (/Cannot find (module|package)/i.test(m) && /whatsapp-web|puppeteer|qrcode/i.test(m)) {
    return "The WhatsApp packages (whatsapp-web.js, puppeteer, qrcode) are not installed on this server. Run \"npm install\" in the app folder and restart the app.";
  }
  if (/Could not find Chrome|Failed to launch|no chrome|executable|ENOENT/i.test(m) || !m) {
    return `WhatsApp needs a Chrome browser on the server and none could be started (${m.replace(/\s+/g, " ").slice(0, 140)}). Install Google Chrome / Chromium on the server, or set PUPPETEER_EXECUTABLE_PATH to its file. Set WHATSAPP_DRIVER=baileys to connect without Chrome.`;
  }
  return m;
}

const REAL_MESSAGE_TYPES = new Set(["chat", "image", "video", "audio", "ptt", "document", "location", "vcard", "multi_vcard", "sticker"]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const MEDIA_TYPES = new Set(["image", "video", "audio", "ptt", "document", "sticker"]);
const MEDIA_EXT = { "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp", "image/gif": ".gif", "video/mp4": ".mp4", "video/3gpp": ".3gp", "video/webm": ".webm",
  "audio/ogg": ".ogg", "audio/mpeg": ".mp3", "audio/mp4": ".m4a", "audio/aac": ".aac", "audio/webm": ".webm", "application/pdf": ".pdf" };

/** Downloads a photo / video / voice note / document the customer sent and stores it (Google Drive, or the uploads folder). */
async function saveIncomingMedia(msg) {
  const m = await msg.downloadMedia();
  if (!m?.data) return null;
  const buffer = Buffer.from(m.data, "base64");
  if (!buffer.length || buffer.length > 25 * 1024 * 1024) return null;
  const mime = String(m.mimetype || "application/octet-stream").split(";")[0].trim();
  const ext = MEDIA_EXT[mime] || (m.filename && path.extname(m.filename)) || "";
  const file = `wa-${Date.now()}-${Math.round(Math.random() * 1e9)}${ext}`;
  await saveBufferToDrive(buffer, file, mime, "whatsappMedia");
  return { file, mime };
}

async function onIncoming(msg) {
  if (msg.fromMe || msg.isStatus || msg.from === "status@broadcast" || String(msg.from).endsWith("@g.us")) return;
  // WhatsApp also raises "messages" for its own notices (e2e_notification, notification_template, calls, ...) - only real customer messages count.
  if (!REAL_MESSAGE_TYPES.has(msg.type)) return;
  const chatId = msg.from;
  let phone = String(chatId).replace(/\D/g, "");
  let name = "";
  let savedContact = false; // the number is saved in the phone's contacts (family, friends, staff ...), not a customer
  try {
    const contact = await msg.getContact();
    if (contact?.number) phone = String(contact.number).replace(/\D/g, "");
    name = contact?.pushname || contact?.name || "";
    savedContact = !!contact?.isMyContact;
  } catch { /* the chat id's digits are the fallback */ }
  // New-style "@lid" chat ids are not phone numbers; ask WhatsApp for the real number so orders can be matched by phone.
  if (String(chatId).endsWith("@lid")) {
    try {
      const [r] = (await S.client.getContactLidAndPhone([chatId])) || [];
      if (r?.pn) phone = String(r.pn).replace(/\D/g, "");
    } catch { /* keep the fallback */ }
  }

  const isText = msg.type === "chat";
  const text = isText ? msg.body || "" : `[${msg.type || "media"}]${msg.body ? ` ${msg.body}` : ""}`;
  let media = null;
  if (MEDIA_TYPES.has(msg.type)) media = await saveIncomingMedia(msg).catch((e) => { console.warn("[whatsapp] could not save the customer's file:", e.message); return null; });
  await logMessage({ chatId, direction: "in", body: text, mediaFile: media?.file, mediaType: media ? msg.type : null, mediaMime: media?.mime });
  await touchChat({ chatId, phone, name, lastBody: text, incoming: true });
  // isSaved: 0 = not decided (the phone's address book is used), 1 = saved contact, 2 = a person marked it "customer" on the chat screen
  const [[flag]] = await mysqlPool.query("SELECT isSaved FROM whatsapp_chats WHERE chatId = ?", [chatId]);
  if (flag?.isSaved === 2) savedContact = false;
  else if (flag?.isSaved === 1) savedContact = true;
  else if (savedContact) mysqlPool.query("UPDATE whatsapp_chats SET isSaved = 1 WHERE chatId = ?", [chatId]).catch(() => {});
  refreshAvatar(chatId).catch(() => {}); // the photo is fetched in the background
  if (!(await isBotEnabled())) return;

  // A saved contact is chatted with normally: the bot stays out of it unless the person starts the message with a special
  // character (default: # / ! . * @), e.g. "#menu" or "#order 1234". Customers (not saved) always get the bot.
  let botText = text;
  if (savedContact) {
    const chars = await getSetting("savedContactPrefix", "#/!.*@");
    const first = String(text).trimStart()[0];
    const loneSymbol = /^[!-\/:-@\[-`{-~]{1,3}$/.test(String(text).trim()); // just a symbol ("#", "?", "!!", "$" ...): enough to call the bot, nothing more to write
    if (!isText || !first) return;
    if (loneSymbol) botText = "menu";
    else if (!chars.includes(first)) return;
    else botText = String(text).trimStart().replace(new RegExp(`^[${chars.replace(/[\]\\^-]/g, "\\$&")}]+\\s*`), "") || "menu";
  }

  const [[chat]] = await mysqlPool.query("SELECT needsAgent FROM whatsapp_chats WHERE chatId = ?", [chatId]);
  if (chat?.needsAgent) return; // a person has taken over this chat

  if (!isText) {
    // a photo / file / voice note: a person has to look at it
    const ack = await mediaAck(chatId, msg.body || "");
    await sleep(800 + Math.random() * 1200);
    await S.client.sendMessage(chatId, ack, { sendSeen: false });
    await logMessage({ chatId, direction: "out", body: ack, isBot: 1 });
    await touchChat({ chatId, phone, name, lastBody: ack, incoming: false });
    await mysqlPool.query("UPDATE whatsapp_chats SET needsAgent = 1 WHERE chatId = ?", [chatId]);
    notifyCustomerCare({ chatId, phone, name, kind: "media" });
    return;
  }

  const r = await handleIncoming({ chatKey: chatId, phone, text: botText });
  await sleep(800 + Math.random() * 1200); // do not answer instantly like a machine
  await S.client.sendMessage(chatId, r.reply, { sendSeen: false });
  await logMessage({ chatId, direction: "out", body: r.reply, isBot: 1, orderGuid: r.orderGuid, matchedBy: r.matchedBy, faqId: r.faqId, unanswered: r.unanswered });
  await touchChat({ chatId, phone, name, lastBody: r.reply, incoming: false });
  if (r.handoff) {
    await mysqlPool.query("UPDATE whatsapp_chats SET needsAgent = 1 WHERE chatId = ?", [chatId]);
    notifyCustomerCare({ chatId, phone, name, kind: "agent" }); // the IMS users are told that this customer wants a person
  }
  // an unanswered question is also flagged on the incoming message so it shows up in the "unanswered" list
  if (r.unanswered) await mysqlPool.query("UPDATE whatsapp_messages SET unanswered = 1 WHERE chatId = ? AND direction = 'in' ORDER BY id DESC LIMIT 1", [chatId]);
}

// A Chrome left behind by a server that was stopped hard (Ctrl+C, crash, redeploy) keeps the saved login locked, and the next start then fails with
// "The browser is already running for ...". So before starting: close any Chrome still using our profile folder and clear stale lock files.
async function releaseStaleBrowser() {
  const profile = path.join(SESSION_DIR, "session");
  await new Promise((resolve) => {
    if (process.platform === "win32") {
      const script = `Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" | Where-Object { $_.CommandLine -like '*${profile.replace(/'/g, "''")}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`;
      execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { timeout: 15000, windowsHide: true }, () => resolve());
    } else {
      execFile("pkill", ["-f", profile], () => resolve()); // exits 1 when nothing matched - fine
    }
  });
  await sleep(500);
  for (const f of ["SingletonLock", "SingletonCookie", "SingletonSocket", "lockfile"]) fs.rmSync(path.join(profile, f), { force: true });
}

function wireClient(client) {
  S.client = client;
  client.on("qr", async (qr) => { const QRCode = (await import("qrcode")).default; S.status = "qr"; S.qr = await QRCode.toDataURL(qr, { width: 280, margin: 1 }); });
  client.on("authenticated", () => { S.status = "authenticated"; S.qr = null; });
  client.on("reconnecting", () => { if (S.status === "ready") S.status = "starting"; }); // the connection dropped; it is being re-opened by itself
  client.on("auth_failure", (m) => { S.status = "error"; S.error = `Login failed: ${m}`; S.loggedOut = true; });
  client.on("ready", () => { S.status = "ready"; S.qr = null; S.error = null; S.info = { number: client.info?.wid?.user || "", name: client.info?.pushname || "" }; });
  client.on("disconnected", (reason) => {
    S.status = "stopped"; S.client = null; S.qr = null; S.info = null; S.error = `Disconnected: ${reason}`;
    Promise.resolve(client.destroy()).catch(() => {});
    // The login is only really over when the phone logged it out (or the person pressed Disconnect). Any other drop reconnects by itself.
    if (/logged out|LOGOUT|replaced|another computer/i.test(String(reason))) S.loggedOut = true;
    else setTimeout(() => { ensureConnected().catch(() => {}); }, 5000);
  });
  client.on("message", (msg) => { onIncoming(msg).catch((e) => console.error("[whatsapp] incoming failed:", e.message)); });
}

export async function startWhatsapp() {
  if (S.client || S.status === "starting") return getStatus();
  S.manualStop = false; S.loggedOut = false;
  setSetting("manualStop", "0").catch(() => {});
  await ensureWhatsappTables();
  S.status = "starting"; S.error = null; S.qr = null;
  try {
    // a saved login decides the driver (a login made with one cannot be used by the other); else the setting / what the server has
    let driver = DRIVER_PREF;
    if (driver === "auto") {
      if (baileysSessionExists(BAILEYS_DIR)) driver = "baileys";
      else if (fs.existsSync(path.join(SESSION_DIR, "session"))) driver = "chrome";
      else driver = (await chromePath()) ? "chrome" : "baileys";
    }
    S.driver = driver;

    if (driver === "baileys") {
      const client = createBaileysClient({ sessionDir: BAILEYS_DIR });
      wireClient(client);
      client.initialize().catch((e) => { S.status = "error"; S.error = explainStartError(e); S.client = null; Promise.resolve(client.destroy()).catch(() => {}); });
      return getStatus();
    }

    await releaseStaleBrowser();
    const { Client, LocalAuth } = (await import("whatsapp-web.js")).default;
    const executablePath = await chromePath();
    if (!executablePath) throw new Error("Could not find Chrome");
    const client = new Client({
      authStrategy: new LocalAuth({ dataPath: SESSION_DIR }),
      puppeteer: {
        headless: true,
        executablePath,
        args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage", "--disable-gpu"],
      },
    });
    wireClient(client);
    // close the browser together with the server so the next start finds the login unlocked
    if (!g.__waExitHook) { g.__waExitHook = true; process.once("exit", () => { try { S.client?.pupBrowser?.process()?.kill(); } catch { /* already gone */ } }); }
    client.initialize().catch((e) => { S.status = "error"; S.error = explainStartError(e); S.client = null; client.destroy().catch(() => {}); });
  } catch (e) {
    S.status = "error"; S.error = explainStartError(e); S.client = null;
  }
  return getStatus();
}

export async function stopWhatsapp({ logout = false } = {}) {
  S.manualStop = true; // only a person pressing Disconnect ends the connection; nothing reconnects it after this (also not after a restart)
  await setSetting("manualStop", "1").catch(() => {});
  const c = S.client;
  S.client = null; S.status = "stopped"; S.qr = null; S.info = null;
  if (c) {
    if (logout) await c.logout().catch(() => {});
    await c.destroy().catch(() => {});
  }
  return getStatus();
}

/** Brings WhatsApp back when it dropped by itself (network, server sleep ...). Does nothing after a manual Disconnect or a logout from the phone. */
export async function ensureConnected() {
  if (S.manualStop || S.loggedOut || S.client || S.status === "starting") return;
  if (process.env.WHATSAPP_AUTOSTART === "0" || !hasSavedLogin()) return;
  if ((await getSetting("manualStop", "0")) === "1") { S.manualStop = true; return; }
  await startWhatsapp();
}

// Called from instrumentation.js: reconnect on server start only when a login is already saved (never shows a QR by itself).
export async function autostartIfSaved() {
  if (process.env.WHATSAPP_AUTOSTART === "0") return;
  if (hasSavedLogin() && (await getSetting("manualStop", "0")) !== "1") await startWhatsapp();
}

function toChatId(to) {
  if (String(to).includes("@")) return String(to);
  let n = String(to).replace(/\D/g, "");
  if (n.length === 10) n = COUNTRY_CODE + n;
  return n;
}

export async function sendText(to, text, { sentBy = null, orderGuid = null } = {}) {
  if (S.status !== "ready" || !S.client) throw new ApiError(409, "WhatsApp is not connected. Scan the QR code and connect first.");
  const body = String(text || "").trim();
  if (!body) throw new ApiError(400, "The message is empty");
  let chatId = toChatId(to);
  if (!chatId.includes("@")) {
    const id = await S.client.getNumberId(chatId);
    if (!id) throw new ApiError(400, "This number is not registered on WhatsApp");
    chatId = id._serialized;
  }
  await S.client.sendMessage(chatId, body, { sendSeen: false });
  await logMessage({ chatId, direction: "out", body, sentBy, orderGuid });
  await touchChat({ chatId, phone: chatId.replace(/\D/g, ""), name: "", lastBody: body, incoming: false });
  return chatId;
}

const AVATAR_TTL_DAYS = 7;
const avatarBusy = new Set();

/** The customer's WhatsApp profile photo, saved on the chat as a small data URL. A customer with no (or a private) photo is remembered too, so it is not asked again until the next refresh. */
export async function refreshAvatar(chatId, { force = false } = {}) {
  if (S.status !== "ready" || !S.client || avatarBusy.has(chatId)) return false;
  const [[row]] = await mysqlPool.query("SELECT avatarAt FROM whatsapp_chats WHERE chatId = ?", [chatId]);
  if (!row) return false;
  const [[cur]] = await mysqlPool.query("SELECT avatar FROM whatsapp_chats WHERE chatId = ?", [chatId]);
  // a photo is kept a week; a customer whose photo could not be read is asked again after an hour
  const ttl = cur?.avatar ? AVATAR_TTL_DAYS * 86400000 : 3600000;
  if (!force && row.avatarAt && Date.now() - new Date(row.avatarAt).getTime() < ttl) return false;
  avatarBusy.add(chatId);
  try {
    let dataUrl = null;
    try {
      const url = await S.client.getProfilePicUrl(chatId);
      if (url) {
        const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
        if (res.ok) {
          const buf = Buffer.from(await res.arrayBuffer());
          if (buf.length > 0 && buf.length <= 1500 * 1024) dataUrl = `data:${res.headers.get("content-type") || "image/jpeg"};base64,${buf.toString("base64")}`;
        }
      }
    } catch (e) { console.warn("[whatsapp] profile photo not read:", e.message); /* no photo, a private photo, or WhatsApp refused: show the initial instead */ }
    await mysqlPool.query("UPDATE whatsapp_chats SET avatar = ?, avatarAt = NOW() WHERE chatId = ?", [dataUrl, chatId]);
    return !!dataUrl;
  } finally {
    avatarBusy.delete(chatId);
  }
}
