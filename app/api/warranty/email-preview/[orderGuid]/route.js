import { resolveEmailAccount, resolveEmailAccountByGuid } from "@/lib/mailer";
import { getOrderEmailDocuments } from "@/lib/orderEmailDocuments";
import { mailExtras, getMailTask, describeTask, ensureMailStarters } from "@/lib/orderMailTasks";
import { forCompanySql, forCompanyParams } from "@/lib/emailTemplateCompanies";
import { ensureEmailTemplatesAccountColumn } from "@/lib/emailAccountsMigration";
import { parseTemplateAttachments } from "@/lib/emailTemplateAttachments";
import { bodyAsHtml, escapeHtml } from "@/lib/emailHtml";
import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireCompany, ApiError } from "@/lib/auth";
import { authorizeWarranty } from "@/lib/warrantyAuth";
import { withErrorHandling } from "@/lib/apiResponse";

// Returns rendered email subject/body/to/cc/bcc for a given order
export const GET = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  authorizeWarranty(user, "GET");
  const { orderGuid } = await params;
  const sp = new URL(request.url).searchParams;
  let templateGuid = sp.get("templateGuid");

  // A mail task (client tracking / brand warranty) opened from the order: it decides the template, the recipients and
  // which brand's serial numbers go in the mail, and says what still blocks sending.
  const taskGuid = sp.get("taskGuid");
  let task = null;
  let taskInfo = null;
  if (taskGuid) {
    await ensureMailStarters(user.companyId);
    task = await getMailTask(user.companyId, taskGuid);
    if (!task || task.orderGuid !== orderGuid) throw new ApiError(404, "Mail task not found");
    taskInfo = await describeTask(user.companyId, task);
    if (!templateGuid && taskInfo.template) templateGuid = taskInfo.template.guid;
  }
  const extras = await mailExtras(user.companyId, orderGuid, { brand: task?.brand || "" });

  const [orderRows] = await mysqlPool.query(`
    SELECT
      o.guid AS orderGuid, o.orderid AS orderNumber,
      o.orderDate, o.dispatchDate,
      o.platform, o.gemOrderType, o.bidNumber, o.status,
      o.customerName AS customer, o.consigneeName,
      o.buyerEmail, o.consigneeEmail, o.paymentAuthorityEmail,
      o.shippingAddress, o.address, o.buyerAddress,
      o.contactNumber, o.altContactNumber,
      o.invoiceNumber, o.invoiceDate, o.gstNumber, o.gstin,
      o.ewayBillNumber, o.freightCharges, o.packagingCost, o.commission,
      o.remarks AS orderRemarks,
      ol.courierPartner, ol.trackingId, ol.logisticsStatus, ol.logisticsDispatchDate, ol.lastDeliveryDate,
      oi.sellingPrice, oi.warranty, oi.quantity, oi.remarks AS itemRemarks, oi.warrantyStartDate,
      s.serialNumber AS serialValue,
      fbiv.variantName AS modelName, fbbm.brandName AS companyName
    FROM orders o
    LEFT JOIN order_items oi ON oi.orderGuid = o.guid AND oi.companyGuid = o.companyGuid
    LEFT JOIN order_logistics ol ON ol.orderGuid = o.guid AND ol.companyGuid = o.companyGuid
    LEFT JOIN inventorystockinserial s ON oi.serialNumberGuid = s.guid AND s.companyGuid = o.companyGuid
    LEFT JOIN inventoryitemvariant fbiv ON COALESCE(s.itemVariantId, oi.itemVariantId) = fbiv.itemVariantId AND fbiv.companyGuid = o.companyGuid
    LEFT JOIN inventoryitemmaster fbim ON fbiv.itemId = fbim.itemId AND fbim.companyGuid = o.companyGuid
    LEFT JOIN inventorybrandmaster fbbm ON fbim.brandId = fbbm.brandId AND fbbm.companyGuid = o.companyGuid
    WHERE o.guid = ? AND o.companyGuid = ?
    ORDER BY (s.guid IS NULL) ASC, oi.guid ASC LIMIT 1
  `, [orderGuid, user.companyId]);

  if (!orderRows.length) throw new ApiError(404, "Order not found");
  const order = orderRows[0];

  const [allSerialRows] = await mysqlPool.query(`
    SELECT s.serialNumber FROM order_items oi
    LEFT JOIN inventorystockinserial s ON oi.serialNumberGuid = s.guid AND s.companyGuid = oi.companyGuid
    WHERE oi.orderGuid = ? AND s.serialNumber IS NOT NULL AND oi.companyGuid = ? ORDER BY s.serialNumber
  `, [orderGuid, user.companyId]);
  order.allSerials = allSerialRows.map((r) => r.serialNumber).join(", ");
  order.serialCount = allSerialRows.length || order.quantity || 1;

  // {{AMOUNT}} is the WHOLE order's amount. sellingPrice is a per-unit price, so every line is price x quantity
  // (plus a flat Care Pack upgrade, if any) — same rule as the "Order Value" shown in Order Processing. The query
  // above only returns the first item, which used to make {{AMOUNT}} the single-unit price.
  const [[orderSum]] = await mysqlPool.query(
    "SELECT SUM(COALESCE(sellingPrice, 0) * COALESCE(NULLIF(quantity, 0), 1) + COALESCE(carePackUpgradePrice, 0)) AS total FROM order_items WHERE orderGuid = ? AND companyGuid = ?",
    [orderGuid, user.companyId]
  );
  order.orderTotal = orderSum?.total ?? null;

  const [tplRows] = await mysqlPool.query("SELECT * FROM warranty_template WHERE companyGuid=? LIMIT 1", [user.companyId]);
  const defaultTemplate = tplRows[0] || {};

  // A specific chosen template (from the "Choose Template" picker, any
  // purpose) overrides subject/body AND its own CC/BCC when it has them set
  // — only falls back to the warranty template master's CC/BCC if the
  // chosen template didn't specify any.
  let template = defaultTemplate;
  let chosenPurpose = null;
  let chosenAccountGuid = null;
  let templateAttachments = [];
  if (templateGuid) {
    await ensureEmailTemplatesAccountColumn();
    const [chosenRows] = await mysqlPool.query(
      `SELECT emailSubject, emailBody, emailCc, emailBcc, purpose, emailAccountGuid, attachments FROM email_templates
       WHERE guid = ? AND isActive = 1 AND (${forCompanySql("email_templates")} OR companyGuid IS NULL)`,
      [templateGuid, ...forCompanyParams(user.companyId)]
    );
    if (chosenRows.length > 0) {
      const chosen = chosenRows[0];
      chosenPurpose = chosen.purpose;
      // An explicit account on the template wins outright — the purpose
      // match alone can't tell two accounts sharing a purpose apart.
      chosenAccountGuid = chosen.emailAccountGuid || null;
      templateAttachments = parseTemplateAttachments(chosen.attachments);
      template = {
        ...defaultTemplate,
        emailSubject: chosen.emailSubject,
        emailBody: chosen.emailBody,
        emailCc: chosen.emailCc || defaultTemplate.emailCc,
        emailBcc: chosen.emailBcc || defaultTemplate.emailBcc,
      };
    }
  }

  const wp = order.warranty || "1 Year";
  const fmt = (d) => (d ? new Date(d).toLocaleDateString("en-IN", { day: "2-digit", month: "2-digit", year: "numeric" }) : "");
  let expiry = "";
  try {
    const base = new Date(order.dispatchDate || order.orderDate || Date.now());
    const num = parseInt(wp) || 1;
    const isMon = /month/i.test(wp);
    if (isMon) { base.setMonth(base.getMonth() + num); } else { base.setFullYear(base.getFullYear() + num); }
    expiry = fmt(base);
  } catch {}

  // the company the mail is sent for, not a name typed into the shared template
  const [[companyRow]] = await mysqlPool.query("SELECT name FROM companies WHERE guid = ?", [user.companyId]);
  const companyNameForMail = companyRow?.name || "";
  // the address the mail goes out from: the template's own email account, else the one the purpose / company resolves to
  let fromAccount = null;
  try { fromAccount = chosenAccountGuid ? await resolveEmailAccountByGuid(chosenAccountGuid) : await resolveEmailAccount(user.companyId, chosenPurpose || "general"); } catch { fromAccount = null; }
  const fromEmailForMail = fromAccount?.fromEmail || process.env.SMTP_FROM || process.env.SMTP_USER || "";
  const gem = order.bidNumber || order.orderNumber || order.invoiceNumber || "";
  const emailVars = {
    "{{FROM_EMAIL}}": fromEmailForMail,
    "{{SENDER_EMAIL}}": fromEmailForMail,
    "{{COMPANY_NAME}}": companyNameForMail || template.companyName || "",
    // whoever is sending the mail - so one template/signature carries each sender's own name
    "{{USER_NAME}}": user.fullName || user.username || "",
    "{{USERNAME}}": user.fullName || user.username || "",
    "{{SENDER_NAME}}": user.fullName || user.username || "",
    "{{GEM_NUMBER}}": gem,
    "{{BID_NUMBER}}": gem,
    "{{ORDER_NUMBER}}": String(order.orderNumber || ""),
    "{{INVOICE_NUMBER}}": order.invoiceNumber || "",
    "{{CUSTOMER_NAME}}": order.customer || order.consigneeName || "",
    "{{CONSIGNEE_NAME}}": order.consigneeName || order.customer || "",
    "{{ADDRESS}}": (order.shippingAddress || order.address || order.buyerAddress || "").replace(/\n/g, " "),
    "{{SHIPPING_ADDRESS}}": (order.shippingAddress || "").replace(/\n/g, " "),
    "{{BILLING_ADDRESS}}": (order.address || "").replace(/\n/g, " "),
    "{{BUYER_ADDRESS}}": (order.buyerAddress || "").replace(/\n/g, " "),
    "{{CONTACT_NUMBER}}": order.contactNumber || "",
    "{{MODEL_NAME}}": order.modelName || "",
    "{{SERIAL_NUMBER}}": order.serialValue || "",
    "{{SERIAL_NUMBERS}}": order.allSerials || order.serialValue || "",
    "{{QUANTITY}}": String(order.serialCount || order.quantity || ""),
    "{{PURCHASE_DATE}}": fmt(order.orderDate),
    // Friendly names people actually type for these (same values as above).
    "{{ORDER_DATE}}": fmt(order.orderDate),
    "{{INVOICE_NO}}": order.invoiceNumber || "",
    "{{ORDER_NO}}": String(order.orderNumber || ""),
    "{{DISPATCH_DATE}}": fmt(order.dispatchDate) || fmt(order.orderDate),
    "{{WARRANTY_PERIOD}}": wp,
    "{{WARRANTY_EXPIRY}}": expiry,
    "{{GST_NUMBER}}": order.gstNumber || "",
    "{{CERT_NUMBER}}": "WC-" + String(order.orderNumber || "").padStart(6, "0"),
    // Aliases for the more generic placeholder names used by non-warranty
    // templates (Dispatch/Payment/etc.) — same underlying order data, just a
    // different name so those templates fill in too, not just warranty ones.
    "{{ORDER_ID}}": String(order.orderNumber || ""),
    "{{PRODUCT_NAME}}": order.modelName || "",
    "{{AMOUNT}}": (order.orderTotal ?? order.sellingPrice) != null ? Number(order.orderTotal ?? order.sellingPrice).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "",
    // price of ONE unit (the old meaning of {{AMOUNT}})
    "{{UNIT_PRICE}}": order.sellingPrice != null ? Number(order.sellingPrice).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "",

    // The rest of what the order's own detail view shows, not just the
    // warranty-certificate subset above — requested so any template can
    // pull in whatever field it needs instead of being limited to the
    // fixed warranty set.
    "{{PLATFORM}}": order.platform || "",
    "{{ORDER_STATUS}}": order.status || "",
    "{{GEM_ORDER_TYPE}}": order.gemOrderType || "",
    // Kept as-is here: the actual image is embedded when the mail is sent (lib/mailer.js).
    "{{COMPANY_LOGO}}": "{{COMPANY_LOGO}}",
    "{{BUYER_EMAIL}}": order.buyerEmail || "",
    "{{CONSIGNEE_EMAIL}}": order.consigneeEmail || "",
    "{{PAYMENT_AUTHORITY_EMAIL}}": order.paymentAuthorityEmail || "",
    "{{ALT_CONTACT_NUMBER}}": order.altContactNumber || "",
    "{{INVOICE_DATE}}": fmt(order.invoiceDate),
    "{{GSTIN}}": order.gstin || order.gstNumber || "",
    "{{EWAY_BILL_NUMBER}}": order.ewayBillNumber || "",
    "{{FREIGHT_CHARGES}}": order.freightCharges != null ? Number(order.freightCharges).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "",
    "{{PACKAGING_COST}}": order.packagingCost != null ? Number(order.packagingCost).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "",
    "{{COMMISSION}}": order.commission != null ? Number(order.commission).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "",
    "{{ORDER_REMARKS}}": order.orderRemarks || "",
    "{{ITEM_REMARKS}}": order.itemRemarks || "",
    "{{COURIER_PARTNER}}": order.courierPartner || "",
    "{{TRACKING_ID}}": order.trackingId || "",
    "{{LOGISTICS_STATUS}}": order.logisticsStatus || "",
    "{{LOGISTICS_DISPATCH_DATE}}": fmt(order.logisticsDispatchDate),
    "{{LAST_DELIVERY_DATE}}": fmt(order.lastDeliveryDate),
    "{{WARRANTY_START_DATE}}": fmt(order.warrantyStartDate),
    // Courier, tracking link, brand, items and serials (see lib/orderMailTasks.js)
    ...(extras?.text || {}),
  };

  // Subject is plain text; the body is HTML (the rich-text editor), so values dropped into it are HTML-escaped.
  const fillText = (text, { html = false } = {}) => {
    if (!text) return "";
    let out = text;
    for (const [k, v] of Object.entries(emailVars)) {
      const val = html ? escapeHtml(v || "").replace(/\n/g, "<br>") : v || "";
      out = out.split(k).join(val);
    }
    return out;
  };

  // For a "payment" purpose template, the natural recipient is whoever
  // handles payment on the buyer's side, not the delivery consignee.
  let to = chosenPurpose === "payment"
    ? (order.paymentAuthorityEmail || order.consigneeEmail || order.buyerEmail || template.emailTo || "")
    : (order.consigneeEmail || order.buyerEmail || template.emailTo || "");

  // Every address this order carries, so the compose window can let the
  // sender pick which one(s) go in "To" (and skip the picker when there's
  // only one). One field can itself hold several addresses.
  const recipientOptions = [];
  const addRecipients = (raw, label) => {
    for (const email of String(raw || "").split(/[,;\s]+/).map((e) => e.trim()).filter((e) => e.includes("@"))) {
      const existing = recipientOptions.find((r) => r.email.toLowerCase() === email.toLowerCase());
      if (existing) { if (!existing.label.split(" / ").includes(label)) existing.label += ` / ${label}`; }
      else recipientOptions.push({ email, label });
    }
  };
  addRecipients(order.consigneeEmail, "Consignee");
  addRecipients(order.buyerEmail, "Buyer");
  addRecipients(order.paymentAuthorityEmail, "Payment Authority");
  addRecipients(template.emailTo, "Template default");

  const subject = fillText(template.emailSubject || "");
  let body = fillText(bodyAsHtml(template.emailBody || ""), { html: true });
  // Blocks that are already HTML (serial table, tracking block) go in as they are, after the escaping above.
  for (const [token, html] of Object.entries(extras?.html || {})) body = body.split(token).join(html);
  // Every address the order has goes into "To" (consignee, buyer and payment authority; the one that matters most for this template first).
  // The sender removes the ones the mail should not go to, or picks them in the recipient list.
  const orderAddresses = recipientOptions.filter((r) => r.label !== "Template default").map((r) => r.email);
  if (orderAddresses.length) {
    const first = String(to || "").split(/[,;\s]+/).filter((e) => e.includes("@"));
    to = [...new Set([...first, ...orderAddresses].map((e) => e.toLowerCase()))]
      .map((low) => [...first, ...orderAddresses].find((e) => e.toLowerCase() === low)).join(", ");
  }
  if (task) to = taskInfo.to || to;

  // Anything still in {{...}} form after fillText() isn't one of the fixed
  // vars above — rather than silently leaving literal "{{FOO}}" text in the
  // sent email, surface these so the compose UI can prompt the user for a
  // value. This is also how a template author gets a brand-new variable:
  // just write {{ANYTHING}} in the template — no separate place to
  // "register" it first.
  const unresolvedVariables = [...new Set([...subject.matchAll(/\{\{([A-Z0-9_]+)\}\}/g), ...body.matchAll(/\{\{([A-Z0-9_]+)\}\}/g)].map((m) => m[1]))].filter((v) => v !== "COMPANY_LOGO");

  // The order's stored documents, attached automatically (the user can remove
  // any of them or add more in the compose window). No Gate Pass.
  const documents = await getOrderEmailDocuments(orderGuid, user.companyId);

  return NextResponse.json({
    to,
    recipientOptions,
    documents,
    templateAttachments,
    cc: [task && taskInfo.cc, template.emailCc].filter(Boolean).join(", "),
    bcc: template.emailBcc || "",
    subject,
    body,
    unresolvedVariables,
    accountGuid: chosenAccountGuid,
    purpose: chosenPurpose,
    task: task ? { guid: task.guid, kind: task.kind, brand: task.brand, status: task.status, blockers: taskInfo.blockers, warnings: taskInfo.warnings } : null,
  });
});
