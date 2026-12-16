import { mysqlPool } from "./db";
import { columnInfo } from "./dbColumns";
import { getSetting, putSetting } from "./appSettings";
import { createNotification } from "./notifications";
import { addressList } from "./mailer";
import { sendOrAsk } from "./mailApprovals";
import { logStock } from "./auditTrail";

// Low stock alert. The USER chooses which items to watch and at which quantity: an item with a "low stock level" is watched, an item
// without one is ignored. When the available stock of a watched item falls to its level or below, the people who can edit inventory get a
// notification and (if switched on) one summary mail per company goes to the addresses set on the Low Stock Alerts page.
// An item alerts once when it becomes low and is re-armed when its stock goes back above the level; "repeat days" (0 = off) repeats the
// alert while it stays low. A check runs every 30 minutes (instrumentation.js) and from the "Check now" button.

const S = { emails: "low_stock_alert_emails", repeat: "low_stock_repeat_days", mail: "low_stock_mail_enabled" };
export const MAX_LEVEL = 1000000;

let ready = false;
export async function ensureLowStock() {
  if (ready) return;
  if (!(await columnInfo("inventoryitemvariant", "lowStockLevel")).exists) await mysqlPool.query("ALTER TABLE inventoryitemvariant ADD COLUMN lowStockLevel INT NULL");
  await mysqlPool.query(`
    CREATE TABLE IF NOT EXISTS low_stock_alert_state (
      itemVariantId VARCHAR(64) NOT NULL PRIMARY KEY,
      companyGuid CHAR(36) NULL,
      isLow TINYINT(1) NOT NULL DEFAULT 0,
      lastQty INT NULL,
      lastAlertAt DATETIME NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  ready = true;
}

export async function getLowStockSettings() {
  const [emails, repeat, mail] = await Promise.all([getSetting(S.emails, ""), getSetting(S.repeat, "0"), getSetting(S.mail, "true")]);
  return { emails: emails || "", repeatDays: Number.isInteger(Number(repeat)) && Number(repeat) >= 0 ? Number(repeat) : 0, mailEnabled: mail !== "false" };
}

const bad400 = (message) => Object.assign(new Error(message), { status: 400 });

export async function saveLowStockSettings({ emails, repeatDays, mailEnabled }, by) {
  const list = addressList(emails || "");
  const bad = list.filter((a) => !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(a.match(/<([^>]+)>/)?.[1] || a));
  if (bad.length) throw bad400(`Not a valid email address: ${bad[0]}`);
  const days = Number(repeatDays);
  if (!Number.isInteger(days) || days < 0 || days > 365) throw bad400("Repeat days must be a whole number from 0 to 365 (0 = alert only once, when stock becomes low).");
  await putSetting(S.emails, list.join(", ").slice(0, 250), { label: "Low stock alert emails", by });
  await putSetting(S.repeat, days, { label: "Low stock: repeat alert after (days)", type: "number", by });
  await putSetting(S.mail, mailEnabled === false ? "false" : "true", { label: "Low stock: send mail", type: "boolean", by });
  return getLowStockSettings();
}

/** The items being watched in a company, with their current stock. */
export async function listWatched(companyGuid) {
  await ensureLowStock();
  const [rows] = await mysqlPool.query(
    `SELECT v.itemVariantId, v.variantName, im.itemName, im.isTrackable, v.lowStockLevel, COALESCE(vs.availablePCS, 0) AS qty, st.isLow, st.lastAlertAt
       FROM inventoryitemvariant v
       LEFT JOIN inventoryitemmaster im ON v.itemId = im.itemId
       LEFT JOIN inventoryvariantstock vs ON vs.itemVariantId = v.itemVariantId
       LEFT JOIN low_stock_alert_state st ON st.itemVariantId = v.itemVariantId
      WHERE v.isDeleted = 0 AND v.lowStockLevel IS NOT NULL AND v.companyGuid = ?
      ORDER BY (COALESCE(vs.availablePCS, 0) <= v.lowStockLevel) DESC, im.itemName, v.variantName`, [companyGuid]);
  return rows.map((r) => ({
    itemVariantId: r.itemVariantId, item: [r.itemName, r.variantName].filter(Boolean).join(" - "), serialized: !!r.isTrackable,
    level: Number(r.lowStockLevel), qty: Number(r.qty), low: Number(r.qty) <= Number(r.lowStockLevel), lastAlertAt: r.lastAlertAt,
  }));
}

/** Variants to pick from when adding an item to watch (not yet watched), matching the typed text. */
export async function searchVariants(companyGuid, q) {
  await ensureLowStock();
  const like = `%${String(q || "").replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const [rows] = await mysqlPool.query(
    `SELECT v.itemVariantId, v.variantName, im.itemName, im.isTrackable, COALESCE(vs.availablePCS, 0) AS qty
       FROM inventoryitemvariant v LEFT JOIN inventoryitemmaster im ON v.itemId = im.itemId LEFT JOIN inventoryvariantstock vs ON vs.itemVariantId = v.itemVariantId
      WHERE v.isDeleted = 0 AND v.lowStockLevel IS NULL AND v.companyGuid = ? AND (v.variantName LIKE ? OR im.itemName LIKE ?)
      ORDER BY im.itemName, v.variantName LIMIT 30`, [companyGuid, like, like]);
  return rows.map((r) => ({ itemVariantId: r.itemVariantId, item: [r.itemName, r.variantName].filter(Boolean).join(" - "), serialized: !!r.isTrackable, qty: Number(r.qty) }));
}

/** level: whole number >= 0 to watch the item, or null to stop watching it. */
export async function setLevel(request, user, itemVariantId, level) {
  await ensureLowStock();
  const [[v]] = await mysqlPool.query("SELECT itemVariantId, lowStockLevel FROM inventoryitemvariant WHERE itemVariantId = ? AND companyGuid = ? AND isDeleted = 0", [itemVariantId, user.companyId]);
  if (!v) throw Object.assign(new Error("Item not found."), { status: 404 });
  let next = null;
  if (level !== null && level !== undefined && level !== "") {
    next = Number(level);
    if (!Number.isInteger(next) || next < 0 || next > MAX_LEVEL) throw bad400(`The level must be a whole number from 0 to ${MAX_LEVEL}.`);
  }
  await mysqlPool.query("UPDATE inventoryitemvariant SET lowStockLevel = ? WHERE itemVariantId = ? AND companyGuid = ?", [next, itemVariantId, user.companyId]);
  await mysqlPool.query("DELETE FROM low_stock_alert_state WHERE itemVariantId = ?", [itemVariantId]); // judged afresh at the next check
  await logStock(request, user, {
    action: "Low stock level changed", itemVariantId, summary: next === null ? "Low stock alert switched off" : `Low stock alert at ${next}`,
    changes: [{ field: "low stock level", oldValue: v.lowStockLevel === null ? "" : String(v.lowStockLevel), newValue: next === null ? "" : String(next) }],
  });
  return { itemVariantId, level: next };
}

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/** Looks at every watched item (of one company, or of all when companyGuid is omitted) and sends the alerts that are due. */
export async function runLowStockCheck({ companyGuid } = {}) {
  await ensureLowStock();
  const settings = await getLowStockSettings();
  const [rows] = await mysqlPool.query(
    `SELECT v.itemVariantId, v.companyGuid, v.variantName, im.itemName, v.lowStockLevel, COALESCE(vs.availablePCS, 0) AS qty, st.isLow, st.lastAlertAt
       FROM inventoryitemvariant v
       LEFT JOIN inventoryitemmaster im ON v.itemId = im.itemId
       LEFT JOIN inventoryvariantstock vs ON vs.itemVariantId = v.itemVariantId
       LEFT JOIN low_stock_alert_state st ON st.itemVariantId = v.itemVariantId
      WHERE v.isDeleted = 0 AND v.lowStockLevel IS NOT NULL${companyGuid ? " AND v.companyGuid = ?" : ""}`, companyGuid ? [companyGuid] : []);

  const due = new Map(); // companyGuid -> items to tell about
  let lowNow = 0;
  for (const r of rows) {
    const qty = Number(r.qty);
    const level = Number(r.lowStockLevel);
    const isLow = qty <= level;
    if (isLow) lowNow += 1;
    const lastAlert = r.lastAlertAt ? new Date(r.lastAlertAt).getTime() : 0;
    const repeatDue = settings.repeatDays > 0 && lastAlert && Date.now() - lastAlert >= settings.repeatDays * 86400000;
    if (isLow && (!r.isLow || repeatDue)) {
      if (!due.has(r.companyGuid)) due.set(r.companyGuid, []);
      due.get(r.companyGuid).push({ id: r.itemVariantId, name: [r.itemName, r.variantName].filter(Boolean).join(" - "), qty, level });
      await mysqlPool.query(
        "INSERT INTO low_stock_alert_state (itemVariantId, companyGuid, isLow, lastQty, lastAlertAt) VALUES (?, ?, 1, ?, NOW()) ON DUPLICATE KEY UPDATE isLow = 1, lastQty = VALUES(lastQty), lastAlertAt = NOW(), companyGuid = VALUES(companyGuid)",
        [r.itemVariantId, r.companyGuid, qty]);
    } else if (!isLow && r.isLow) {
      await mysqlPool.query("UPDATE low_stock_alert_state SET isLow = 0, lastQty = ? WHERE itemVariantId = ?", [qty, r.itemVariantId]); // re-armed
    }
  }

  let alerted = 0;
  let mailed = false;
  let queued = false; // set to "ask first" (Mails to approve): the mail waits for a Send / Don't send
  let mailError = null;
  const recipients = addressList(settings.emails);
  for (const [cid, items] of due) {
    alerted += items.length;
    const shown = items.slice(0, 8).map((i) => `${i.name} (${i.qty} left, limit ${i.level})`).join("; ");
    await createNotification(mysqlPool, {
      targetRole: "Admin", targetEditFlag: "allow_edit_inventory", companyGuid: cid,
      title: items.length === 1 ? "Low stock" : `Low stock: ${items.length} items`,
      message: `${shown}${items.length > 8 ? ` and ${items.length - 8} more` : ""}. Open Low Stock Alerts to see them all.`,
      type: "warning", priority: "high", link: "/lowStockAlerts",
    });
    if (settings.mailEnabled && recipients.length) {
      const cell = "padding:4px 10px;border:1px solid #e2e8f0";
      const table = items.map((i) => `<tr><td style="${cell}">${esc(i.name)}</td><td style="${cell};text-align:right">${i.qty}</td><td style="${cell};text-align:right">${i.level}</td></tr>`).join("");
      try {
        const result = await sendOrAsk({
          kind: "low_stock", companyGuid: cid, purpose: "general", to: recipients.join(", "),
          subject: items.length === 1 ? `Low stock: ${items[0].name}` : `Low stock: ${items.length} items need re-ordering`,
          bodyHtml: `<p>These items are at or below their low stock level:</p><table style="border-collapse:collapse;font-size:13px"><tr><th style="${cell};text-align:left">Item</th><th style="${cell}">In stock</th><th style="${cell}">Alert level</th></tr>${table}</table><p style="color:#64748b;font-size:12px">Sent by IMS (Low Stock Alerts).</p>`,
        });
        if (result.queued) queued = true; else mailed = true;
      } catch (err) {
        mailError = err.message;
        console.error("[lowStock] mail failed:", err.message);
      }
    }
  }
  return { watched: rows.length, low: lowNow, alerted, mailed, queued, mailError, mailRecipients: recipients.length };
}
