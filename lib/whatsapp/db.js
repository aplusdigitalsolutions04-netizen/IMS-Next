import { mysqlPool } from "@/lib/db";
import { columnInfo } from "@/lib/dbColumns";
import { SEED_FAQ } from "./faqSeed";
import { SEED_EN, SEED_HI, EXTRA_KW } from "./faqSeedLang";
import { MENU_LABELS } from "./i18n";

let ensured = null;
export function ensureWhatsappTables() {
  if (ensured) return ensured;
  ensured = (async () => {
    const create = (sql) => mysqlPool.query(`${sql} ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
    await create(`
      CREATE TABLE IF NOT EXISTS whatsapp_faq (
        id INT AUTO_INCREMENT PRIMARY KEY,
        menuNo TINYINT NULL,
        category VARCHAR(60) NOT NULL DEFAULT 'General',
        question VARCHAR(300) NOT NULL,
        keywords TEXT NOT NULL,
        answerType VARCHAR(30) NOT NULL DEFAULT 'static',
        answer TEXT NULL,
        answerEn TEXT NULL,
        answerHi TEXT NULL,
        isActive TINYINT(1) NOT NULL DEFAULT 1,
        createdAt DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE KEY uq_wa_faq_question (question)
      )`);
    await create(`
      CREATE TABLE IF NOT EXISTS whatsapp_chats (
        chatId VARCHAR(80) NOT NULL PRIMARY KEY,
        phone VARCHAR(20) NOT NULL DEFAULT '',
        name VARCHAR(150) NOT NULL DEFAULT '',
        lastBody VARCHAR(300) NOT NULL DEFAULT '',
        lastAt DATETIME DEFAULT CURRENT_TIMESTAMP,
        unread INT NOT NULL DEFAULT 0,
        needsAgent TINYINT(1) NOT NULL DEFAULT 0,
        INDEX idx_wa_chats_last (lastAt)
      )`);
    await create(`
      CREATE TABLE IF NOT EXISTS whatsapp_messages (
        id BIGINT AUTO_INCREMENT PRIMARY KEY,
        chatId VARCHAR(80) NOT NULL,
        direction ENUM('in','out') NOT NULL,
        body TEXT NOT NULL,
        isBot TINYINT(1) NOT NULL DEFAULT 0,
        sentBy VARCHAR(128) NULL,
        orderGuid CHAR(36) NULL,
        matchedBy VARCHAR(20) NULL,
        faqId INT NULL,
        unanswered TINYINT(1) NOT NULL DEFAULT 0,
        createdAt DATETIME DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_wa_msg_chat (chatId, id),
        INDEX idx_wa_msg_unanswered (unanswered, id)
      )`);
    await create(`
      CREATE TABLE IF NOT EXISTS whatsapp_settings (
        k VARCHAR(50) NOT NULL PRIMARY KEY,
        v TEXT NOT NULL
      )`);

    // Edited message texts can be long: older tables had a 500-character value column
    const vinfo = await columnInfo("whatsapp_settings", "v"); const vcol = vinfo.exists ? { t: String(vinfo.type).split("(")[0].toLowerCase() } : null;
    if (vcol && vcol.t !== "text") await mysqlPool.query("ALTER TABLE whatsapp_settings MODIFY v TEXT NOT NULL");

    // Tables made before the English / Hindi answers existed
    for (const col of ["answerEn", "answerHi"]) {
      const c = { n: (await columnInfo("whatsapp_faq", col)).exists ? 1 : 0 };
      if (!c.n) await mysqlPool.query(`ALTER TABLE whatsapp_faq ADD COLUMN ${col} TEXT NULL AFTER answer`);
    }

    // Profile photo of each chat (a small data URL, refreshed about weekly), added after the first version
    for (const [col, def] of [["avatar", "MEDIUMTEXT NULL"], ["avatarAt", "DATETIME NULL"]]) {
      const c = { n: (await columnInfo("whatsapp_chats", col)).exists ? 1 : 0 };
      if (!c.n) await mysqlPool.query(`ALTER TABLE whatsapp_chats ADD COLUMN ${col} ${def}`);
    }

    // The order a customer last asked about (so "2", "3" ... in the menu keep answering for that order), and whether the number is saved in the phone
    for (const [col, def] of [["lastOrderGuid", "CHAR(36) NULL"], ["lastOrderAt", "DATETIME NULL"], ["isSaved", "TINYINT(1) NOT NULL DEFAULT 0"]]) {
      const c = { n: (await columnInfo("whatsapp_chats", col)).exists ? 1 : 0 };
      if (!c.n) await mysqlPool.query(`ALTER TABLE whatsapp_chats ADD COLUMN ${col} ${def}`);
    }
    // Nothing the customer reads may say it is an assistant / bot: reword the saved answers that still carry the old sentences
    // (an answer an admin rewrote does not contain them, so it is left alone)
    const WORDING = [["🤖 Main Jazz hoon, humari company ka automatic assistant. Order, tracking, warranty aur payment ki jankari de sakta hoon.", "🙂 Main Jazz hoon, humari support team se. Order, tracking, warranty aur payment ki jankari de sakta hoon."], [" Koi agent jaldi aapse yahin baat karega. Tab tak bot jawab nahi dega.", " Humari team ka koi member jaldi aapse yahin baat karega."], ["Bot 24x7 order jankari de sakta hai", "Hum 24x7 order jankari de sakte hain"], ["Theek hai, hum aapko automatic messages nahi bhejenge.", "Theek hai, hum aapko aur messages nahi bhejenge."], ["🤖 I'm Jazz, the company's automatic assistant. I can share order, tracking, warranty and payment details.", "🙂 I'm Jazz from our support team. I can share order, tracking, warranty and payment details."], [" An agent will talk to you here shortly. The bot will stay quiet until then.", " Someone from our team will talk to you here shortly."], ["The bot can share order details 24x7", "We can share order details 24x7"], ["Okay, we won't send you automatic messages.", "Okay, we won't send you any more messages."], [" कोई एजेंट जल्द ही यहीं आपसे बात करेगा। तब तक बॉट जवाब नहीं देगा।", " हमारी टीम का कोई सदस्य जल्द ही यहीं आपसे बात करेगा।"], ["🤖 मैं कंपनी का ऑटोमैटिक असिस्टेंट हूँ।", "🙂 मैं Jazz हूँ, हमारी सपोर्ट टीम से।"], ["I'm Jazz, the company's automatic assistant.", "I'm Jazz from our support team."], ["Main Jazz hoon, humari company ka automatic assistant.", "Main Jazz hoon, humari support team se."]];
    for (const col of ["answer", "answerEn", "answerHi"]) {
      for (const [from, to] of WORDING) {
        await mysqlPool.query(`UPDATE whatsapp_faq SET ${col} = REPLACE(${col}, ?, ?) WHERE ${col} LIKE CONCAT('%', ?, '%')`, [from, to, from]);
      }
    }
    // The menu line of each entry, per language, so it can be edited on the WhatsApp page (filled once from the starting texts)
    for (const col of ["labelEn", "labelHl", "labelHi"]) {
      const c = { n: (await columnInfo("whatsapp_faq", col)).exists ? 1 : 0 };
      if (!c.n) await mysqlPool.query(`ALTER TABLE whatsapp_faq ADD COLUMN ${col} VARCHAR(200) NULL`);
    }
    for (const [no, label] of Object.entries(MENU_LABELS.en)) {
      await mysqlPool.query("UPDATE whatsapp_faq SET labelEn = ?, labelHl = ?, labelHi = ? WHERE menuNo = ? AND labelEn IS NULL AND labelHl IS NULL AND labelHi IS NULL", [label, MENU_LABELS.hl[no], MENU_LABELS.hi[no], Number(no)]);
    }
    // Photos / videos / documents customers send: saved as a file, shown in the chat
    for (const [col, def] of [["mediaFile", "VARCHAR(255) NULL"], ["mediaType", "VARCHAR(20) NULL"], ["mediaMime", "VARCHAR(100) NULL"]]) {
      const c = { n: (await columnInfo("whatsapp_messages", col)).exists ? 1 : 0 };
      if (!c.n) await mysqlPool.query(`ALTER TABLE whatsapp_messages ADD COLUMN ${col} ${def}`);
    }
    // Private notes about a customer, written by the team on the chat screen
    await create(`
      CREATE TABLE IF NOT EXISTS whatsapp_notes (
        id BIGINT AUTO_INCREMENT PRIMARY KEY,
        chatId VARCHAR(80) NOT NULL,
        note TEXT NOT NULL,
        createdBy VARCHAR(128) NULL,
        createdAt DATETIME DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_wa_notes_chat (chatId, id)
      )`);
    // One row per dispatch message sent (or tried) to a number, so the same dispatch is never sent twice
    await create(`
      CREATE TABLE IF NOT EXISTS whatsapp_dispatch_notices (
        id BIGINT AUTO_INCREMENT PRIMARY KEY,
        orderGuid CHAR(36) NOT NULL,
        trackingId VARCHAR(100) NOT NULL DEFAULT '',
        phone VARCHAR(15) NOT NULL,
        status VARCHAR(20) NOT NULL DEFAULT 'sending',
        error VARCHAR(300) NULL,
        createdAt DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE KEY uq_wa_dispatch (orderGuid, trackingId, phone)
      )`);

    // Seed once; re-running never overwrites edits (UNIQUE question + INSERT IGNORE).
    const [[{ n }]] = await mysqlPool.query("SELECT COUNT(*) AS n FROM whatsapp_faq");
    if (!n) {
      for (const f of SEED_FAQ) {
        await mysqlPool.query(
          "INSERT IGNORE INTO whatsapp_faq (menuNo, category, question, keywords, answerType, answer) VALUES (?,?,?,?,?,?)",
          [f.menuNo || null, f.category, f.question, f.keywords, f.answerType, f.answer || ""]
        );
      }
    }
    // Fill in the starter English / Hindi answers and Hindi keywords where still empty (never touches text an admin wrote).
    for (const [q, en] of Object.entries(SEED_EN)) await mysqlPool.query("UPDATE whatsapp_faq SET answerEn = ? WHERE question = ? AND (answerEn IS NULL OR answerEn = '')", [en, q]);
    for (const [q, hi] of Object.entries(SEED_HI)) await mysqlPool.query("UPDATE whatsapp_faq SET answerHi = ? WHERE question = ? AND (answerHi IS NULL OR answerHi = '')", [hi, q]);
    for (const [q, kws] of Object.entries(EXTRA_KW)) {
      for (const kw of kws.split(",")) {
        await mysqlPool.query("UPDATE whatsapp_faq SET keywords = CONCAT(keywords, ',', ?) WHERE question = ? AND CONCAT(',', keywords, ',') NOT LIKE CONCAT('%,', ?, ',%')", [kw, q, kw]);
      }
    }
  })().catch((e) => { ensured = null; throw e; });
  return ensured;
}

export async function getSetting(key, fallback = "") {
  await ensureWhatsappTables();
  const [[row]] = await mysqlPool.query("SELECT v FROM whatsapp_settings WHERE k = ?", [key]);
  return row ? row.v : fallback;
}

export async function setSetting(key, value) {
  await ensureWhatsappTables();
  await mysqlPool.query("INSERT INTO whatsapp_settings (k, v) VALUES (?, ?) ON DUPLICATE KEY UPDATE v = VALUES(v)", [key, String(value)]);
}

export async function logMessage({ chatId, direction, body, isBot = 0, sentBy = null, orderGuid = null, matchedBy = null, faqId = null, unanswered = 0, mediaFile = null, mediaType = null, mediaMime = null }) {
  await mysqlPool.query(
    "INSERT INTO whatsapp_messages (chatId, direction, body, isBot, sentBy, orderGuid, matchedBy, faqId, unanswered, mediaFile, mediaType, mediaMime) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
    [chatId, direction, body, isBot ? 1 : 0, sentBy, orderGuid, matchedBy, faqId, unanswered ? 1 : 0, mediaFile, mediaType, mediaMime]
  );
}

export async function touchChat({ chatId, phone, name, lastBody, incoming }) {
  await mysqlPool.query(
    `INSERT INTO whatsapp_chats (chatId, phone, name, lastBody, lastAt, unread) VALUES (?,?,?,?,NOW(),?)
     ON DUPLICATE KEY UPDATE phone = IF(VALUES(phone) <> '', VALUES(phone), phone), name = IF(VALUES(name) <> '', VALUES(name), name),
       lastBody = VALUES(lastBody), lastAt = NOW(), unread = unread + ?`,
    [chatId, phone || "", name || "", String(lastBody || "").slice(0, 300), incoming ? 1 : 0, incoming ? 1 : 0]
  );
}
