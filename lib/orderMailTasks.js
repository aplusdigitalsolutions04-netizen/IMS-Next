import { randomUUID } from "crypto";
import { mysqlPool } from "@/lib/db";
import { columnInfo } from "@/lib/dbColumns";
import { ensureEmailTemplatesAccountColumn } from "@/lib/emailAccountsMigration";
import { forCompanySql, forCompanyParams } from "@/lib/emailTemplateCompanies";
import { escapeHtml } from "@/lib/emailHtml";
import { createNotification } from "@/lib/notifications";

// Mail tasks: mails that become due when an order is dispatched. NOTHING is sent automatically - a task only
// waits ("Pending") until someone opens its preview in the order's Email tab and presses Send.
//   client_tracking  the customer gets the courier and tracking ID, with the courier's tracking link
//   brand_warranty   a brand's warranty desk (e.g. HP) gets all serial numbers of that brand with the invoice number
export const KIND_CLIENT_TRACKING = "client_tracking";
export const KIND_BRAND_WARRANTY = "brand_warranty";
export const KIND_DELIVERED = "delivered_mail"; // the customer is told the order has been delivered (made when the order is marked Delivered)
export const PURPOSE_FOR_KIND = { [KIND_CLIENT_TRACKING]: "dispatch_tracking", [KIND_BRAND_WARRANTY]: "brand_warranty", [KIND_DELIVERED]: "order_delivered" };
const KIND_LABEL = { [KIND_CLIENT_TRACKING]: "Client tracking mail", [KIND_BRAND_WARRANTY]: "Warranty mail", [KIND_DELIVERED]: "Delivery mail" };

// Which platforms get which mail is decided by an Admin (Settings > Dispatch Mails), per company and per platform, and stored in
// dispatch_mail_platforms. A platform without a row gets no dispatch mail until the Admin switches it on.

let ensured = false;
export async function ensureMailTaskTables() {
  if (ensured) return;
  await ensureEmailTemplatesAccountColumn();
  const create = (sql) => mysqlPool.query(`${sql} ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  await create(`
    CREATE TABLE IF NOT EXISTS order_mail_tasks (
      guid CHAR(36) NOT NULL PRIMARY KEY,
      companyGuid CHAR(36) NOT NULL,
      orderGuid CHAR(36) NOT NULL,
      kind VARCHAR(30) NOT NULL,
      brand VARCHAR(120) NOT NULL DEFAULT '',
      status ENUM('Pending','Sent','Skipped') NOT NULL DEFAULT 'Pending',
      ruleGuid CHAR(36) NULL,
      createdBy VARCHAR(128) NULL,
      createdAt DATETIME DEFAULT CURRENT_TIMESTAMP,
      doneBy VARCHAR(128) NULL,
      doneAt DATETIME NULL,
      toAddress TEXT NULL,
      note VARCHAR(255) NULL,
      UNIQUE KEY uq_omt_order_kind (orderGuid, kind, brand),
      INDEX idx_omt_company_status (companyGuid, status)
    )`);
  await create(`
    CREATE TABLE IF NOT EXISTS warranty_mail_rules (
      guid CHAR(36) NOT NULL PRIMARY KEY,
      companyGuid CHAR(36) NOT NULL,
      brand VARCHAR(120) NOT NULL,
      toAddress TEXT NOT NULL,
      ccAddress TEXT NULL,
      templateGuid CHAR(36) NULL,
      isActive TINYINT(1) NOT NULL DEFAULT 1,
      createdBy VARCHAR(128) NULL,
      createdAt DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_wmr_brand (companyGuid, brand)
    )`);
  await create(`
    CREATE TABLE IF NOT EXISTS delivery_partner_links (
      companyGuid CHAR(36) NOT NULL,
      partnerName VARCHAR(150) NOT NULL,
      linkTemplate VARCHAR(500) NOT NULL,
      PRIMARY KEY (companyGuid, partnerName)
    )`);
  await create(`
    CREATE TABLE IF NOT EXISTS dispatch_mail_platforms (
      companyGuid CHAR(36) NOT NULL,
      platform VARCHAR(100) NOT NULL,
      clientTracking TINYINT(1) NOT NULL DEFAULT 0,
      warrantyMail TINYINT(1) NOT NULL DEFAULT 1,
      PRIMARY KEY (companyGuid, platform)
    )`);
  // older table: the warranty mail used to go for every platform, so existing rows keep that (Admin can switch platforms off)
  if (!(await columnInfo("dispatch_mail_platforms", "warrantyMail")).exists) {
    await mysqlPool.query("ALTER TABLE dispatch_mail_platforms ADD COLUMN warrantyMail TINYINT(1) NOT NULL DEFAULT 1");
  }
  if (!(await columnInfo("dispatch_mail_platforms", "deliveredMail")).exists) {
    await mysqlPool.query("ALTER TABLE dispatch_mail_platforms ADD COLUMN deliveredMail TINYINT(1) NOT NULL DEFAULT 0");
  }
  // One-time start: every platform that has no row yet gets one that keeps what happened until now (client tracking mail on for GeM
  // and direct clients "Other", off for the marketplaces; warranty mail on). From here on it is plain data the Admin edits.
  await mysqlPool.query(
    `INSERT IGNORE INTO dispatch_mail_platforms (companyGuid, platform, clientTracking, warrantyMail)
     SELECT c.guid, p.name, IF(LOWER(p.name) IN ('gem','other'), 1, 0), 1 FROM companies c CROSS JOIN selling_platforms p WHERE p.isActive = 1`);
  ensured = true;
}

// ------------------------------------------------------------------ small helpers

const splitEmails = (raw) => String(raw || "").split(/[,;\s]+/).map((e) => e.trim()).filter((e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e));
export const uniqueEmails = (...raws) => {
  const seen = new Set();
  return raws.flatMap((r) => splitEmails(r)).filter((e) => { const k = e.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });
};
const norm = (v) => String(v || "").trim().toLowerCase();

/** "https://x.com/track?id={TRACKING_ID}" + "123" -> the link; null when the partner has no link set. */
export function buildTrackingLink(template, trackingId) {
  if (!template || !trackingId) return null;
  return String(template).replace(/\{\{?\s*TRACKING_ID\s*\}?\}/gi, encodeURIComponent(String(trackingId).trim()));
}

export async function trackingLinkTemplateFor(companyGuid, courier) {
  if (!courier) return null;
  await ensureMailTaskTables();
  const [[row]] = await mysqlPool.query("SELECT linkTemplate FROM delivery_partner_links WHERE companyGuid = ? AND LOWER(partnerName) = LOWER(?)", [companyGuid, String(courier).trim()]);
  return row?.linkTemplate || null;
}

export async function trackingMailEnabled(companyGuid, platform) {
  await ensureMailTaskTables();
  const [[row]] = await mysqlPool.query("SELECT clientTracking FROM dispatch_mail_platforms WHERE companyGuid = ? AND platform = ?", [companyGuid, platform || ""]);
  return !!row?.clientTracking;
}

export async function warrantyMailEnabled(companyGuid, platform) {
  await ensureMailTaskTables();
  const [[row]] = await mysqlPool.query("SELECT warrantyMail FROM dispatch_mail_platforms WHERE companyGuid = ? AND platform = ?", [companyGuid, platform || ""]);
  return !!row?.warrantyMail;
}

export async function deliveredMailEnabled(companyGuid, platform) {
  await ensureMailTaskTables();
  const [[row]] = await mysqlPool.query("SELECT deliveredMail FROM dispatch_mail_platforms WHERE companyGuid = ? AND platform = ?", [companyGuid, platform || ""]);
  return !!row?.deliveredMail;
}

// ------------------------------------------------------------------ the order, as the mails need it

/** The order, its courier details and every item with its brand and serial number. */
export async function loadMailContext(companyGuid, orderGuid) {
  const [[order]] = await mysqlPool.query(
    `SELECT o.guid, o.orderid AS orderNumber, o.platform, o.status, o.isDeleted, o.customerName, o.consigneeName, o.buyerEmail, o.consigneeEmail,
            o.invoiceNumber, o.invoiceDate, o.dispatchDate, o.dispatchedBy,
            ol.courierPartner, ol.trackingId
     FROM orders o LEFT JOIN order_logistics ol ON ol.orderGuid = o.guid AND ol.companyGuid = o.companyGuid
     WHERE o.guid = ? AND o.companyGuid = ?`,
    [orderGuid, companyGuid]
  );
  if (!order) return null;
  const [items] = await mysqlPool.query(
    `SELECT oi.guid, oi.quantity, s.serialNumber, v.variantName, im.itemName, b.brandName
     FROM order_items oi
     LEFT JOIN inventorystockinserial s ON s.guid = oi.serialNumberGuid AND s.companyGuid = oi.companyGuid
     LEFT JOIN inventoryitemvariant v ON v.itemVariantId = COALESCE(s.itemVariantId, oi.itemVariantId) AND v.companyGuid = oi.companyGuid
     LEFT JOIN inventoryitemmaster im ON im.itemId = v.itemId AND im.companyGuid = oi.companyGuid
     LEFT JOIN inventorybrandmaster b ON b.brandId = im.brandId AND b.companyGuid = oi.companyGuid
     WHERE oi.orderGuid = ? AND oi.companyGuid = ? ORDER BY oi.guid`,
    [orderGuid, companyGuid]
  );
  return { order, items: items.map((i) => ({ ...i, model: [i.itemName === "SYSTEM_COMBOS" ? null : i.itemName, i.variantName].filter(Boolean).join(" · ") || "Item" })) };
}

/** Values and ready-made HTML blocks the mail templates can use. `brand` narrows serials to one brand (warranty mail). */
export async function mailExtras(companyGuid, orderGuid, { brand = "" } = {}) {
  const ctx = await loadMailContext(companyGuid, orderGuid);
  if (!ctx) return null;
  const { order, items } = ctx;
  const link = buildTrackingLink(await trackingLinkTemplateFor(companyGuid, order.courierPartner), order.trackingId);
  const mine = brand ? items.filter((i) => norm(i.brandName) === norm(brand)) : items;
  const serialRows = mine.filter((i) => i.serialNumber);

  const cell = "border:1px solid #cbd5e1;padding:6px 10px;text-align:left";
  const serialTable = serialRows.length
    ? `<table style="border-collapse:collapse;font-size:13px"><thead><tr><th style="${cell};background:#f1f5f9">#</th><th style="${cell};background:#f1f5f9">Model</th><th style="${cell};background:#f1f5f9">Serial number</th></tr></thead><tbody>${
        serialRows.map((r, n) => `<tr><td style="${cell}">${n + 1}</td><td style="${cell}">${escapeHtml(r.model)}</td><td style="${cell};font-family:monospace">${escapeHtml(r.serialNumber)}</td></tr>`).join("")
      }</tbody></table>`
    : "";
  const trackingBlock = order.trackingId
    ? `<p><b>Courier:</b> ${escapeHtml(order.courierPartner || "-")}<br><b>Tracking ID:</b> ${escapeHtml(order.trackingId)}${
        link ? `<br><b>Track your shipment:</b> <a href="${escapeHtml(link)}">${escapeHtml(link)}</a>` : ""
      }</p>`
    : "";

  return {
    order,
    items,
    brand,
    link,
    text: {
      "{{COURIER}}": order.courierPartner || "",
      "{{TRACKING_LINK}}": link || "",
      "{{BRAND}}": brand || "",
      "{{ITEMS}}": items.map((i) => `${i.model} × ${i.quantity || 1}`).join(", "),
      "{{SERIAL_LIST}}": serialRows.map((r) => r.serialNumber).join(", "),
    },
    // inserted as HTML (already escaped above), so they bypass the escaping the other values get
    html: { "{{SERIAL_TABLE}}": serialTable, "{{TRACKING_BLOCK}}": trackingBlock },
  };
}

// ------------------------------------------------------------------ what stops a task from being sent

export async function describeTask(companyGuid, task) {
  const ctx = await loadMailContext(companyGuid, task.orderGuid);
  const blockers = [];
  const warnings = [];
  if (!ctx) return { blockers: ["The order was not found."], warnings, to: "", cc: "" };
  const { order, items } = ctx;
  let to = "";
  let cc = "";

  if (task.kind === KIND_CLIENT_TRACKING) {
    // the client's address is read from the order now, so a correction made after the task was created is honoured
    to = uniqueEmails(order.consigneeEmail, order.buyerEmail).join(", ");
    if (!order.trackingId) blockers.push("The order has no tracking ID yet.");
    if (!to) blockers.push("The order has no client email address.");
    if (order.trackingId && !(await trackingLinkTemplateFor(companyGuid, order.courierPartner))) {
      warnings.push(`No tracking link is set for ${order.courierPartner || "this courier"} (Delivery Partner Master). The mail goes with the tracking ID only.`);
    }
  } else if (task.kind === KIND_DELIVERED) {
    to = uniqueEmails(order.consigneeEmail, order.buyerEmail).join(", ");
    if (!to) blockers.push("The order has no client email address.");
  } else if (task.kind === KIND_BRAND_WARRANTY) {
    const [[rule]] = await mysqlPool.query("SELECT toAddress, ccAddress, isActive FROM warranty_mail_rules WHERE companyGuid = ? AND LOWER(brand) = LOWER(?)", [companyGuid, task.brand]);
    to = uniqueEmails(rule?.toAddress).join(", ");
    cc = uniqueEmails(rule?.ccAddress).join(", ");
    if (!rule) blockers.push(`There is no warranty mail rule for ${task.brand} any more.`);
    else if (!to) blockers.push(`The ${task.brand} warranty mail rule has no recipient address.`);
    if (!order.invoiceNumber) blockers.push("The invoice number is not on the order yet.");
    const ofBrand = items.filter((i) => norm(i.brandName) === norm(task.brand));
    const withSerial = ofBrand.filter((i) => i.serialNumber);
    if (!withSerial.length) blockers.push(`No ${task.brand} serial number is on the order.`);
    else if (withSerial.length < ofBrand.length) warnings.push(`${ofBrand.length - withSerial.length} ${task.brand} item(s) have no serial number and are not in the mail.`);
  }

  const template = await templateForTask(companyGuid, task);
  if (!template) blockers.push(`No "${PURPOSE_FOR_KIND[task.kind]}" email template is set up for this company (Settings > Email Templates).`);
  return { blockers, warnings, to, cc, template: template ? { guid: template.guid, templateName: template.templateName } : null };
}

/** The template a task is written with: the rule's own template for a brand, else the active one of the kind's purpose. */
export async function templateForTask(companyGuid, task) {
  await ensureMailStarters(companyGuid);
  if (task.kind === KIND_BRAND_WARRANTY) {
    const [[rule]] = await mysqlPool.query("SELECT templateGuid FROM warranty_mail_rules WHERE companyGuid = ? AND LOWER(brand) = LOWER(?)", [companyGuid, task.brand]);
    if (rule?.templateGuid) {
      const [[t]] = await mysqlPool.query(`SELECT * FROM email_templates WHERE guid = ? AND isActive = 1 AND (${forCompanySql("email_templates")} OR companyGuid IS NULL)`, [rule.templateGuid, ...forCompanyParams(companyGuid)]);
      if (t) return t;
    }
  }
  const [[t]] = await mysqlPool.query(
    `SELECT * FROM email_templates WHERE purpose = ? AND isActive = 1 AND (${forCompanySql("email_templates")} OR companyGuid IS NULL)
     ORDER BY (${forCompanySql("email_templates")}) DESC, templateName ASC LIMIT 1`,
    [PURPOSE_FOR_KIND[task.kind], ...forCompanyParams(companyGuid), ...forCompanyParams(companyGuid)]
  );
  return t || null;
}

// ------------------------------------------------------------------ creating, listing, closing

/** Called when an order's courier and tracking ID are saved. Idempotent: a task that exists is never created again. */
export async function createMailTasksForDispatch({ companyGuid, orderGuid, actor }) {
  await ensureMailTaskTables();
  await ensureMailStarters(companyGuid);
  const ctx = await loadMailContext(companyGuid, orderGuid);
  if (!ctx || ctx.order.isDeleted || ctx.order.status === "Order Cancelled") return [];
  const { order, items } = ctx;
  if (!order.trackingId) return [];

  const created = [];
  const add = async (kind, brand, ruleGuid) => {
    const [res] = await mysqlPool.query(
      "INSERT IGNORE INTO order_mail_tasks (guid, companyGuid, orderGuid, kind, brand, ruleGuid, createdBy) VALUES (?,?,?,?,?,?,?)",
      [randomUUID(), companyGuid, orderGuid, kind, brand, ruleGuid || null, actor || null]
    );
    if (res.affectedRows) created.push(kind === KIND_BRAND_WARRANTY ? `${brand} warranty mail` : KIND_LABEL[kind]);
  };

  if (await trackingMailEnabled(companyGuid, order.platform)) await add(KIND_CLIENT_TRACKING, "", null);

  const [rules] = (await warrantyMailEnabled(companyGuid, order.platform)) ? await mysqlPool.query("SELECT guid, brand FROM warranty_mail_rules WHERE companyGuid = ? AND isActive = 1", [companyGuid]) : [[]];
  for (const rule of rules) {
    if (items.some((i) => i.serialNumber && norm(i.brandName) === norm(rule.brand))) await add(KIND_BRAND_WARRANTY, rule.brand, rule.guid);
  }

  if (created.length) {
    try {
      let creatorGuid = null;
      if (order.dispatchedBy) {
        const [u] = await mysqlPool.query("SELECT userid FROM users WHERE username = ?", [order.dispatchedBy]);
        if (u.length) creatorGuid = String(u[0].userid);
      }
      await createNotification(mysqlPool, {
        targetRole: "Admin",
        targetUserGuid: creatorGuid,
        title: "Mails ready to send",
        message: `Order ${order.orderNumber || orderGuid}: ${created.join(" and ")} ready. Open the order's Email tab, check the preview and send.`,
        type: "warning",
        link: "/orderTracking",
        companyGuid,
      });
    } catch (err) {
      console.error("[mail tasks] notification failed:", err.message);
    }
  }
  return created;
}

/** Called when an order becomes Delivered. Makes the "order delivered" mail task for the platforms the Admin switched it on for. Idempotent. */
export async function createMailTaskForDelivery({ companyGuid, orderGuid, actor }) {
  await ensureMailTaskTables();
  await ensureMailStarters(companyGuid);
  const ctx = await loadMailContext(companyGuid, orderGuid);
  if (!ctx || ctx.order.isDeleted || ctx.order.status === "Order Cancelled") return [];
  if (!(await deliveredMailEnabled(companyGuid, ctx.order.platform))) return [];
  const [res] = await mysqlPool.query(
    "INSERT IGNORE INTO order_mail_tasks (guid, companyGuid, orderGuid, kind, brand, createdBy) VALUES (?,?,?,?,?,?)",
    [randomUUID(), companyGuid, orderGuid, KIND_DELIVERED, "", actor || null]
  );
  if (!res.affectedRows) return [];
  try {
    await createNotification(mysqlPool, { targetRole: "Admin", title: "Delivery mail ready", message: `Order ${ctx.order.orderNumber || orderGuid} is delivered: the delivery mail is ready. Open the order's Email tab, check the preview and send.`, type: "info", link: "/orderTracking", companyGuid });
  } catch (err) { console.error("[mail tasks] notification failed:", err.message); }
  return [KIND_LABEL[KIND_DELIVERED]];
}

export async function getMailTask(companyGuid, taskGuid) {
  await ensureMailTaskTables();
  const [[t]] = await mysqlPool.query("SELECT * FROM order_mail_tasks WHERE guid = ? AND companyGuid = ?", [taskGuid, companyGuid]);
  return t || null;
}

/** Tasks of one order (or of a list of orders), newest first, each with what blocks it. */
export async function listMailTasks(companyGuid, { orderGuid = null, status = null } = {}) {
  await ensureMailTaskTables();
  const where = ["companyGuid = ?"];
  const params = [companyGuid];
  if (orderGuid) { where.push("orderGuid = ?"); params.push(orderGuid); }
  if (status) { where.push("status = ?"); params.push(status); }
  const [rows] = await mysqlPool.query(`SELECT * FROM order_mail_tasks WHERE ${where.join(" AND ")} ORDER BY createdAt DESC LIMIT 200`, params);
  const out = [];
  for (const t of rows) {
    const d = t.status === "Pending" ? await describeTask(companyGuid, t) : { blockers: [], warnings: [], to: t.toAddress || "", cc: "", template: null };
    out.push({ ...t, label: t.kind === KIND_BRAND_WARRANTY ? `${t.brand} warranty mail` : KIND_LABEL[t.kind] || t.kind, ...d });
  }
  return out;
}

/** Pending tasks per order, for the badge on the order list. Returns { orderGuid: count }. */
export async function pendingCounts(companyGuid, orderGuids) {
  await ensureMailTaskTables();
  if (!orderGuids?.length) return {};
  const [rows] = await mysqlPool.query(
    "SELECT orderGuid, COUNT(*) AS n FROM order_mail_tasks WHERE companyGuid = ? AND status = 'Pending' AND orderGuid IN (?) GROUP BY orderGuid", [companyGuid, orderGuids]);
  return Object.fromEntries(rows.map((r) => [r.orderGuid, Number(r.n)]));
}

export async function markTaskSent({ companyGuid, taskGuid, orderGuid, actor, to }) {
  await ensureMailTaskTables();
  const [res] = await mysqlPool.query(
    "UPDATE order_mail_tasks SET status = 'Sent', doneBy = ?, doneAt = NOW(), toAddress = ? WHERE guid = ? AND companyGuid = ? AND orderGuid = ?",
    [actor || null, to || null, taskGuid, companyGuid, orderGuid]
  );
  return res.affectedRows > 0;
}

export async function skipTask({ companyGuid, taskGuid, actor, note }) {
  await ensureMailTaskTables();
  const [res] = await mysqlPool.query(
    "UPDATE order_mail_tasks SET status = 'Skipped', doneBy = ?, doneAt = NOW(), note = ? WHERE guid = ? AND companyGuid = ? AND status = 'Pending'",
    [actor || null, String(note || "").slice(0, 255) || null, taskGuid, companyGuid]
  );
  return res.affectedRows > 0;
}

// ------------------------------------------------------------------ starter purposes and templates

const STARTERS = [
  {
    purpose: "dispatch_tracking", label: "Dispatch Tracking", name: "Dispatch - tracking details",
    subject: "Your order {{ORDER_ID}} has been dispatched",
    body: `<p>Dear {{CUSTOMER_NAME}},</p><p>Your order <b>{{ORDER_ID}}</b> has been dispatched on {{DISPATCH_DATE}}.</p><p><b>Items:</b> {{ITEMS}}</p>{{TRACKING_BLOCK}}<p>Regards,<br>{{USER_NAME}}</p><p>{{COMPANY_NAME}}</p>{{COMPANY_LOGO}}`,
  },
  {
    purpose: "brand_warranty", label: "Brand Warranty", name: "Brand warranty - serial numbers",
    subject: "Warranty registration - {{BRAND}} - Invoice {{INVOICE_NO}}",
    body: `<p>Dear Sir/Madam,</p><p>Please register the following {{BRAND}} serial numbers for warranty.</p><p><b>Invoice:</b> {{INVOICE_NO}} dated {{INVOICE_DATE}}<br><b>Order:</b> {{ORDER_ID}}<br><b>Customer:</b> {{CUSTOMER_NAME}}<br><b>Dispatch date:</b> {{DISPATCH_DATE}}</p>{{SERIAL_TABLE}}<p>Regards,<br>{{USER_NAME}}</p><p>{{COMPANY_NAME}}</p>{{COMPANY_LOGO}}`,
  },
  {
    purpose: "order_delivered", label: "Order Delivered", name: "Order delivered - thank you",
    subject: "Your order {{ORDER_ID}} has been delivered",
    body: `<p>Dear {{CUSTOMER_NAME}},</p><p>Your order <b>{{ORDER_ID}}</b> has been delivered.</p><p><b>Items:</b> {{ITEMS}}</p>{{TRACKING_BLOCK}}<p>Thank you for your business. If anything is not right, just reply to this mail.</p><p>Regards,<br>{{USER_NAME}}</p><p>{{COMPANY_NAME}}</p>{{COMPANY_LOGO}}`,
  },
];

let startersEnsured = false;
const companyStartersDone = new Set();
/**
 * The two purposes and one starter template each (created once; they can be edited or replaced in Email Templates), and, for the
 * company given, a template of its OWN for each of the two purposes, so the dispatch mail and the warranty mail of every company
 * can be worded (and sent from its own account) separately. A company's own template starts as a copy of the shared one, so nothing
 * that was already edited is lost.
 */
export async function ensureMailStarters(companyGuid = null) {
  await ensureMailTaskTables();
  if (!startersEnsured) {
    for (const s of STARTERS) {
      const [[p]] = await mysqlPool.query("SELECT guid FROM email_purposes WHERE purposeKey = ?", [s.purpose]);
      if (!p) {
        await mysqlPool.query("INSERT INTO email_purposes (guid, purposeKey, label, isSystem, isActive) VALUES (?, ?, ?, 1, 1)", [randomUUID(), s.purpose, s.label]);
        await mysqlPool.query(
          "INSERT INTO email_templates (guid, companyGuid, purpose, templateName, emailSubject, emailBody, isActive) VALUES (?, NULL, ?, ?, ?, ?, 1)",
          [randomUUID(), s.purpose, s.name, s.subject, s.body]
        );
      }
    }
    startersEnsured = true;
  }
  if (!companyGuid || companyStartersDone.has(String(companyGuid))) return;
  for (const s of STARTERS) {
    const [[own]] = await mysqlPool.query(`SELECT guid FROM email_templates WHERE purpose = ? AND ${forCompanySql("email_templates")} LIMIT 1`, [s.purpose, ...forCompanyParams(companyGuid)]);
    if (own) continue;
    const [[shared]] = await mysqlPool.query("SELECT * FROM email_templates WHERE purpose = ? AND companyGuid IS NULL AND isActive = 1 ORDER BY createdAt ASC LIMIT 1", [s.purpose]);
    const guid = randomUUID();
    await mysqlPool.query(
      "INSERT INTO email_templates (guid, companyGuid, purpose, templateName, emailSubject, emailBody, emailCc, emailBcc, attachments, isActive) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)",
      [guid, companyGuid, s.purpose, shared?.templateName || s.name, shared?.emailSubject || s.subject, shared?.emailBody || s.body, shared?.emailCc || null, shared?.emailBcc || null, shared?.attachments || null]
    );
    await mysqlPool.query("INSERT IGNORE INTO email_template_companies (templateGuid, companyGuid) VALUES (?, ?)", [guid, companyGuid]);
  }
  companyStartersDone.add(String(companyGuid));
}
