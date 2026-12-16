import sanitizeHtml from "sanitize-html";
import { mysqlPool } from "./db";
import { ApiError } from "./auth";
import { sendMail, resolveEmailAccount } from "./mailer";
import { readUploadedFileBuffer } from "./upload";
import { bodyAsHtml, escapeHtml, fillSignature, withSignature } from "./emailHtml";
import { forCompanySql, forCompanyParams } from "./emailTemplateCompanies";
import { trackingLinkTemplateFor, buildTrackingLink } from "./orderMailTasks";
import { ensureWorkflowTables } from "./contractWorkflowMigration";
import { isWorkflowAdmin, loadWorkflow, logEvent, assertStepAllows, confirmMethodNames } from "./contractWorkflow";
import { broadcastRealtimeEvent } from "./realtimeEvents";
import { getBookingConfig, bookingMissingConfig, createShipment as bookIndiaPost, ensureShipmentsTable, fetchLabelPdf as indiaPostLabelPdf } from "./indiaPostBooking";
import { getTariff, searchOffices } from "./indiaPost";
import { getConfig as getDelhiveryConfig, checkB2CPincode, createB2CShipment, fetchB2CLabelPdf } from "./delhivery";

// Things an employee does INSIDE an open stage without finishing it: send the client a mail, send the document by
// courier, log a follow-up. Each is written to the workflow's history so the timeline shows what was done and when.

const OPEN_STATES = ["Running", "Needs assignment", "Expired"];
const validEmail = (s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(s).trim());
const splitList = (s) => String(s || "").split(/[,;]+/).map((e) => e.trim()).filter(Boolean);

// The open stage of this workflow, and a check that this user may work on it (its employee, or an admin).
async function openStageFor(workflowGuid, user, action = null, label = "") {
  await ensureWorkflowTables();
  const { workflow, step } = await loadWorkflow(mysqlPool, workflowGuid, user.companyId);
  if (workflow.status === "On Hold") throw new ApiError(400, "This contract is on hold. Resume it first.");
  if (!step || !OPEN_STATES.includes(workflow.status)) throw new ApiError(400, "This workflow is already finished.");
  if (!isWorkflowAdmin(user) && step.assigneeGuid !== user.id) throw new ApiError(403, "Only the employee this stage is assigned to (or an admin) can do this.");
  if (action) assertStepAllows(step, action, label);
  return { workflow, step };
}

async function loadContract(contractGuid) {
  const [[c]] = await mysqlPool.query(
    "SELECT contractNumber, organisation, buyerEmail, consigneeEmail, consigneeAddress, buyerAddress, consigneeContact, buyerContact, buyerGstin, generatedDate, deliveryStartAfter, deliveryCompletedBy, products, pdfFilename FROM contracts WHERE guid = ?",
    [contractGuid]
  );
  return c || {};
}

export async function getCourierPartners(companyGuid) {
  const [rows] = await mysqlPool.query(
    `SELECT o.option_label AS name FROM dropdown_option o JOIN dropdown_master m ON m.id = o.dropdown_id
     WHERE m.dropdown_code = 'DELIVERY_PARTNER' AND m.companyGuid = ? AND o.is_active = 1 ORDER BY o.display_order ASC, o.option_label ASC`,
    [companyGuid]
  );
  return rows.map((r) => r.name);
}

const addressesOf = (...vals) => [...new Set(vals.flatMap(splitList).filter(validEmail).map((e) => e.toLowerCase()))].join(", ");

// What the Send Email box starts with: the buyer's address, a subject, a body, and the saved templates to start from.
// The words of a mail template that come from the contract itself (the same {{PLACEHOLDERS}} the order mails use): contract number as
// the order id, its date, the quantity and product names added up from its products, contact, GSTIN, delivery address, delivery date.
const DMY = (d) => (d ? new Date(d).toLocaleDateString("en-GB", { timeZone: "Asia/Kolkata", day: "2-digit", month: "2-digit", year: "numeric" }) : "");
const WARRANTY_RE = /(\d+(?:\.\d+)?)\s*[- ]?\s*(?:year|yr)s?\s*(?:comprehensive\s*|onsite\s*|on-site\s*)?warranty|warranty\s*(?:of|:)?\s*(\d+(?:\.\d+)?)\s*(?:year|yr)s?/i;
const GSTIN_RE = /\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]/;
export function contractMailVars(contract, workflow) {
  let products = [];
  try { const p = typeof contract.products === "string" ? JSON.parse(contract.products) : contract.products; if (Array.isArray(p)) products = p; } catch { products = []; }
  const qty = products.reduce((n, p) => n + (Number(p.quantity) || 0), 0);
  const nameOf = (p) => String(p.model || p.productName || "").replace(/\s*,?\s*with\s+[\d.]+\s*[- ]?\s*years?\s*(?:comprehensive\s*)?warranty/i, "").trim();
  const names = [...new Set(products.map(nameOf).filter(Boolean))].join(", ");
  const warranty = products.map((p) => { const m = `${p.model || ""} ${p.productName || ""}`.match(WARRANTY_RE); return m ? (m[1] || m[2]) : ""; }).find(Boolean) || "";
  const address = String(contract.consigneeAddress || contract.buyerAddress || "").replace(/\s*\n\s*/g, ", ");
  const gstin = String(contract.buyerGstin || "").trim() || (`${contract.buyerAddress || ""} ${contract.consigneeAddress || ""}`.match(GSTIN_RE) || [""])[0];
  const total = products.reduce((n, p) => n + (Number(p.totalValue) || 0), 0);
  return {
    "{{ORDER_ID}}": workflow.contractNumber || "", "{{ORDER_NO}}": workflow.contractNumber || "",
    "{{ORDER_DATE}}": DMY(contract.generatedDate), "{{PURCHASE_DATE}}": DMY(contract.generatedDate),
    "{{QUANTITY}}": qty ? String(qty) : "", "{{PRODUCT_NAME}}": names, "{{WARRANTY_PERIOD}}": warranty,
    "{{CONTACT_NUMBER}}": String(contract.consigneeContact || contract.buyerContact || "").trim(),
    "{{GST_NUMBER}}": gstin, "{{GSTIN}}": gstin,
    "{{SHIPPING_ADDRESS}}": address, "{{ADDRESS}}": address, "{{BUYER_ADDRESS}}": String(contract.buyerAddress || "").replace(/\s*\n\s*/g, ", "),
    "{{BUYER_EMAIL}}": String(contract.buyerEmail || ""), "{{CONSIGNEE_EMAIL}}": String(contract.consigneeEmail || ""),
    "{{DISPATCH_DATE}}": DMY(contract.deliveryCompletedBy), "{{LAST_DELIVERY_DATE}}": DMY(contract.deliveryCompletedBy),
    "{{AMOUNT}}": total ? total.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "",
  };
}

export async function getMailDraft({ workflowGuid, user }) {
  const { workflow, step } = await openStageFor(workflowGuid, user, "email", "Send Email");
  const contract = await loadContract(workflow.contractGuid);
  const [[co]] = await mysqlPool.query("SELECT name, logoFilename FROM companies WHERE guid = ?", [user.companyId]);
  const senderName = user.fullName || user.username || "";
  const vars = {
    "{{CONTRACT_NO}}": workflow.contractNumber || "", "{{CONTRACT_NUMBER}}": workflow.contractNumber || "",
    "{{ORGANISATION}}": contract.organisation || "", "{{CUSTOMER_NAME}}": contract.organisation || "",
    "{{STAGE_NAME}}": step.name, "{{COMPANY_NAME}}": co?.name || "",
    "{{USER_NAME}}": senderName, "{{USERNAME}}": senderName, "{{SENDER_NAME}}": senderName,
    ...contractMailVars(contract, workflow),
  };
  const fill = (text, html) => Object.entries(vars).reduce((t, [k, v]) => t.split(k).join(html ? escapeHtml(v) : v), String(text || ""));

  // The mail goes out from the "contract" Email Account (the same one sendWorkflowEmail resolves), so that account's
  // signature goes at the bottom. With a signature the hand-written "Regards, <name>, <company>" is not needed.
  // The accounts this company can send from (its own, and the ones for all companies): the person picks one in the box. The box starts with
  // the account the template names, else the one for the "contract" purpose (the same one the mail used before there was a choice).
  const [accountRows] = await mysqlPool.query(
    `SELECT guid, accountName, fromEmail, purpose, signature FROM email_accounts
     WHERE isActive = 1 AND (companyGuid = ? OR companyGuid IS NULL) ORDER BY (purpose = 'contract') DESC, (companyGuid IS NULL), accountName ASC`, [user.companyId]
  ).catch(() => [[]]);
  const resolved = await resolveEmailAccount(user.companyId, "contract").catch(() => null);
  const account = accountRows.find((a) => resolved && a.guid === resolved.guid) || resolved || accountRows[0] || null;
  const accounts = accountRows.map((a) => ({ guid: a.guid, name: a.accountName || a.fromEmail || "Account", email: a.fromEmail || "", purpose: a.purpose || "", signatureHtml: fillSignature(a.signature, senderName) }));
  const signature = fillSignature(account?.signature, senderName);
  const addSignature = (html) => (signature ? withSignature(html, signature, account.guid) : html);

  const [templates] = await mysqlPool.query(
    `SELECT guid, purpose, templateName, emailSubject, emailBody, emailCc FROM email_templates
     WHERE isActive = 1 AND (${forCompanySql("email_templates")} OR companyGuid IS NULL) ORDER BY (purpose = 'contract') DESC, templateName ASC LIMIT 100`,
    forCompanyParams(user.companyId)
  );
  // The words of the mail come from Email Templates (Settings): the first active template whose purpose is "contract" fills the box.
  // Only when there is none does the plain built-in text below appear.
  // {{COMPANY_LOGO}} in a template: the box shows the company's real logo (an <img> marked alt="Company logo"), and when the mail is sent that
  // image is turned back into the token so the mailer embeds the logo properly (sendWorkflowEmail). No logo uploaded: nothing is shown.
  const logoImg = co?.logoFilename
    ? `<img src="/uploads/${encodeURIComponent(co.logoFilename)}" alt="Company logo" height="60" style="height:60px;max-width:260px;width:auto;display:block;border:0">` : "";
  const withLogo = (html) => html.split("{{COMPANY_LOGO}}").join(logoImg);
  const mapped = templates.map((t) => ({ guid: t.guid, name: t.templateName, isContract: t.purpose === "contract", cc: addressesOf(t.emailCc), subject: fill(t.emailSubject, false).split("{{COMPANY_LOGO}}").join(""), bodyHtml: addSignature(withLogo(bodyAsHtml(fill(t.emailBody, true)))) }));
  const base = mapped.find((t) => t.isContract) || null;
  return {
    to: addressesOf(contract.buyerEmail, contract.consigneeEmail),
    cc: base?.cc || "",
    accounts, accountGuid: account?.guid || "",
    templateGuid: base?.guid || "",
    hasContractTemplate: !!base,
    subject: base?.subject || `Contract #${workflow.contractNumber || ""}${contract.organisation ? ` - ${contract.organisation}` : ""}`,
    bodyHtml: base?.bodyHtml || addSignature(`<p>Dear Sir/Madam,</p><p>Please find attached Contract #${escapeHtml(workflow.contractNumber || "")}. Kindly confirm.</p>${signature ? "" : `<p>Regards,<br>${escapeHtml(senderName)}</p><p>${escapeHtml(co?.name || "")}</p>`}`),
    templates: mapped,
    pdf: contract.pdfFilename ? { name: `Contract-${workflow.contractNumber || "contract"}.pdf` } : null,
  };
}

export async function sendWorkflowEmail({ workflowGuid, user, to, cc, subject, bodyHtml: rawBody, attachContract, accountGuid }) {
  const { workflow, step } = await openStageFor(workflowGuid, user, "email", "Send Email");
  const toList = splitList(to);
  const ccList = splitList(cc);
  if (!toList.length || !toList.every(validEmail)) throw new ApiError(400, 'Enter a valid "To" email address.');
  if (!ccList.every(validEmail)) throw new ApiError(400, "Invalid CC email address.");
  const subj = String(subject || "").trim();
  if (!subj) throw new ApiError(400, "Subject is required.");
  // the logo shown in the box goes back to its token, so it is embedded as the company's logo (an <img src="/uploads/..."> would not load in a mail)
  const withToken = String(rawBody || "").replace(/<img\b[^>]*\balt=(["'])Company logo\1[^>]*>/gi, "{{COMPANY_LOGO}}");
  const bodyHtml = sanitizeHtml(withToken, {
    allowedTags: [...sanitizeHtml.defaults.allowedTags, "img", "span", "u", "s", "font", "h1", "h2", "h3", "div"],
    allowedAttributes: { a: ["href", "target", "rel"], img: ["src", "alt", "width", "height", "style"], font: ["color", "size", "face"], "*": ["style"] },
    allowedSchemes: ["http", "https", "mailto", "tel"],
    allowedSchemesByTag: { img: ["data", "cid", "http", "https"] },
  });
  if (!bodyHtml.replace(/<[^>]+>/g, "").trim()) throw new ApiError(400, "The mail body is empty.");

  const attachments = [];
  if (attachContract) {
    const contract = await loadContract(workflow.contractGuid);
    const buffer = contract.pdfFilename ? await readUploadedFileBuffer(contract.pdfFilename) : null;
    if (!buffer) throw new ApiError(400, "This contract has no PDF on file to attach. Untick the attachment or upload the PDF first.");
    attachments.push({ filename: `Contract-${workflow.contractNumber || "contract"}.pdf`, content: buffer });
  }

  // the account chosen in the box: only one of this company's own, or one for all companies (never another company's)
  let chosenAccount;
  if (accountGuid) {
    const [[acc]] = await mysqlPool.query("SELECT guid FROM email_accounts WHERE guid = ? AND isActive = 1 AND (companyGuid = ? OR companyGuid IS NULL)", [String(accountGuid), user.companyId]);
    if (!acc) throw new ApiError(400, "That email account cannot be used for this company.");
    chosenAccount = acc.guid;
  }
  try {
    await sendMail({ companyGuid: user.companyId, purpose: "contract", accountGuid: chosenAccount, to: toList.join(", "), cc: ccList.join(", "), subject: subj, bodyHtml, attachments });
  } catch (err) {
    // no mail account for contracts, a wrong password, the mail server down: say so plainly (it is not a fault of the app itself)
    throw new ApiError(502, `The mail was not sent. ${err.message || "Check the Email Account used for contracts (Settings > Email Accounts)."}`);
  }
  // the words that went out are kept in the history, so anyone can see exactly what the client was told
  const sentText = bodyHtml.split("{{COMPANY_LOGO}}").join("").replace(/<(br|\/p|\/div|\/h[1-3]|\/li)[^>]*>/gi, "\n").replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/\n{3,}/g, "\n\n").trim().slice(0, 3000);
  await logEvent(mysqlPool, workflow.guid, step.stageNo, "email", `Email sent to ${toList.join(", ")}: ${subj}`, user.username, { to: toList, cc: ccList, subject: subj, attached: attachments.length > 0, body: sentText });
  broadcastRealtimeEvent(workflow.companyGuid, "contractWorkflow");
}

// Records that the document went out by courier. The partner comes from the Delivery Partner master; the tracking link
// is built from that partner's link template (the same one the dispatch tracking mail uses).
export async function logCourier({ workflowGuid, user, partner, awb, note }) {
  const { workflow, step } = await openStageFor(workflowGuid, user, "courier", "Send by Courier");
  const name = String(partner || "").trim();
  const docket = String(awb || "").trim().slice(0, 100);
  if (!name) throw new ApiError(400, "Choose the courier partner.");
  if (!docket) throw new ApiError(400, "Enter the AWB / docket number.");
  const partners = await getCourierPartners(user.companyId);
  const match = partners.find((p) => p.toLowerCase() === name.toLowerCase());
  if (!match) throw new ApiError(400, "That courier partner is not in the Delivery Partner master.");
  const link = buildTrackingLink(await trackingLinkTemplateFor(user.companyId, match), docket);
  await logEvent(mysqlPool, workflow.guid, step.stageNo, "courier", `Document sent by ${match}, AWB ${docket}`, user.username,
    { partner: match, awb: docket, link, note: String(note || "").trim().slice(0, 300) || null });
  broadcastRealtimeEvent(workflow.companyGuid, "contractWorkflow");
}

// ------------------------------------------------------------------ booking a courier from the workflow
// The Send by Courier box can also BOOK the shipment (India Post Speed Post, Delhivery B2C) instead of only recording
// an AWB booked elsewhere. The booking uses the same accounts and settings as Dispatch (Settings > Courier Settings).

const digitsOnly = (v) => String(v ?? "").replace(/\D/g, "");
const titleCase = (s) => String(s || "").toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());
// A courier's own error becomes a clear message; never a 401, which the app treats as "your login ended".
const courierError = (err) => new ApiError(err.status && err.status >= 400 && err.status < 500 && err.status !== 401 ? err.status : 502, err.cause ? `${err.message}: ${err.cause.code || err.cause.message}` : err.message);

async function lookupCityState(pincode) {
  if (!/^\d{6}$/.test(pincode)) return { city: "", state: "" };
  try {
    const o = (await searchOffices(pincode))?.[0];
    if (o?.city_name || o?.state_name) return { city: titleCase(o.city_name), state: titleCase(o.state_name) };
  } catch { /* try the public directory */ }
  try {
    const r = await fetch(`https://api.postalpincode.in/pincode/${pincode}`, { signal: AbortSignal.timeout(6000) });
    const po = (await r.json())?.[0]?.PostOffice?.[0];
    if (po) return { city: po.District || po.Block || "", state: po.State || "" };
  } catch { /* nothing found */ }
  return { city: "", state: "" };
}

// What the booking form starts with: the receiver from the contract, and which couriers are set up.
export async function getBookingSetup({ workflowGuid, user }) {
  const { workflow } = await openStageFor(workflowGuid, user, "courier", "Send by Courier");
  const c = await loadContract(workflow.contractGuid);
  const address = String(c.consigneeAddress || c.buyerAddress || "").trim();
  const pincode = (address.match(/\b\d{6}\b/g) || []).pop() || "";
  const { city, state } = await lookupCityState(pincode);

  const missing = await bookingMissingConfig();
  const ip = await getBookingConfig();
  const dl = await getDelhiveryConfig();
  const pickups = [...new Set([dl.pickupLocation, ...dl.pickupLocations].map((p) => String(p || "").trim()).filter(Boolean))];
  return {
    receiver: {
      name: c.organisation || "", mobile: digitsOnly(c.consigneeContact || c.buyerContact).slice(-10),
      email: addressesOf(c.consigneeEmail, c.buyerEmail).split(", ")[0] || "", address, pincode, city, state,
    },
    indiaPost: { ready: missing.length === 0, missing, senderPincode: ip.sender.pincode || "", officeId: ip.dropoffOfficeId || "" },
    delhivery: { ready: !!(dl.apiToken || (dl.username && dl.password)), pickupLocations: pickups, defaultPickup: pickups[0] || "" },
  };
}

function checkBookingInput(input) {
  const weight = Math.round(Number(input?.weight));
  if (!(weight >= 1 && weight <= 35000)) throw new ApiError(400, "Weight must be a whole number of grams (1 to 35000).");
  if (!/^\d{6}$/.test(String(input?.receiverPincode || "").trim())) throw new ApiError(400, "Receiver pincode must be 6 digits.");
  return weight;
}

// The cost of the shipment, for the "this will cost about Rs. X" confirmation before anything is booked.
export async function estimateBooking({ workflowGuid, user, courier, input }) {
  await openStageFor(workflowGuid, user, "courier", "Send by Courier");
  const weight = checkBookingInput(input);
  const pin = String(input.receiverPincode).trim();
  try {
    if (courier === "India Post") {
      const cfg = await getBookingConfig();
      const t = await getTariff({ product: "SP", weight, sourcePincode: cfg.sender.pincode, destinationPincode: pin, length: input.length || 0, width: input.breadth || 0, height: input.height || 0 });
      return { amount: t?.final_amount ?? null, note: `base Rs. ${t?.base_tariff}, tax Rs. ${t?.total_tax} - chargeable ${t?.chargeable_weight} g` };
    }
    if (courier === "Delhivery") {
      const r = await checkB2CPincode({ pincode: pin, weightGrams: weight });
      if (!r.serviceable) return { amount: null, serviceable: false, note: `Delhivery does not deliver to ${pin}.` };
      const charge = Array.isArray(r.charges) ? r.charges[0] : r.charges;
      const amount = Number(charge?.total_amount);
      return { amount: Number.isFinite(amount) && amount > 0 ? amount : null, serviceable: true, note: r.chargesError ? `Cost could not be checked: ${r.chargesError}` : "" };
    }
  } catch (err) {
    throw courierError(err);
  }
  throw new ApiError(400, "Choose India Post or Delhivery.");
}

export async function bookCourier({ workflowGuid, user, courier, input }) {
  const { workflow, step } = await openStageFor(workflowGuid, user, "courier", "Send by Courier");
  const weight = checkBookingInput(input);
  const name = String(input.receiverName || "").trim();
  const address = String(input.receiverAddress || "").trim();
  const mobile = digitsOnly(input.receiverMobile).slice(-10);
  if (name.length < 3) throw new ApiError(400, "Receiver name must be at least 3 characters.");
  if (address.length < 3) throw new ApiError(400, "Receiver address is required.");
  if (mobile.length !== 10) throw new ApiError(400, "Receiver mobile must be 10 digits.");

  let awb;
  let amount = null;
  try {
    if (courier === "India Post") {
      const r = await bookIndiaPost({
        orderGuid: workflow.contractGuid, companyGuid: user.companyId, actor: user.username, standalone: true,
        input: {
          product: "SP", weight, length: input.length, breadth: input.breadth, height: input.height,
          receiverName: name, receiverMobile: mobile, receiverEmail: input.receiverEmail, receiverAddress: address,
          receiverCity: input.receiverCity, receiverState: input.receiverState, receiverPincode: String(input.receiverPincode).trim(),
          officeId: input.officeId, reference: `Contract ${workflow.contractNumber || ""}`,
        },
      });
      awb = r.barcode;
      amount = r.tariff;
    } else if (courier === "Delhivery") {
      // Delhivery wants a different order id for every shipment, so a re-sent document gets the next number.
      const [[{ n }]] = await mysqlPool.query("SELECT COUNT(*) AS n FROM contract_workflow_events WHERE workflowGuid = ? AND type = 'courier'", [workflow.guid]);
      const r = await createB2CShipment({
        orderId: `${workflow.contractNumber || "CONTRACT"}-DOC${Number(n) + 1}`, consigneeName: name, consigneeAddress: address,
        consigneeCity: input.receiverCity, consigneeState: input.receiverState, consigneePincode: String(input.receiverPincode).trim(),
        consigneePhone: mobile, paymentMode: "Prepaid", weightGrams: weight, quantity: 1, productDescription: "Contract documents",
        pickupLocation: input.pickupLocation,
      });
      awb = r.waybill;
    } else {
      throw new ApiError(400, "Choose India Post or Delhivery.");
    }
  } catch (err) {
    if (err instanceof ApiError) throw err;
    throw courierError(err);
  }

  const link = buildTrackingLink(await trackingLinkTemplateFor(user.companyId, courier), awb);
  await logEvent(mysqlPool, workflow.guid, step.stageNo, "courier", `Document booked with ${courier}, AWB ${awb}${amount != null ? ` (Rs. ${amount})` : ""}`, user.username,
    { partner: courier, awb, link, amount, booked: true, receiver: name });
  broadcastRealtimeEvent(workflow.companyGuid, "contractWorkflow");
  return { awb, amount, link };
}

// The address label of a shipment booked from this workflow (only AWBs booked here can be fetched).
export async function getBookedLabel({ workflowGuid, user, awb }) {
  await ensureWorkflowTables();
  const { workflow } = await loadWorkflow(mysqlPool, workflowGuid, user.companyId);
  const [events] = await mysqlPool.query("SELECT data FROM contract_workflow_events WHERE workflowGuid = ? AND type = 'courier'", [workflow.guid]);
  const booked = events.map((e) => { try { return JSON.parse(e.data || "null"); } catch { return null; } }).find((d) => d?.booked && d.awb === awb);
  if (!booked) throw new ApiError(404, "No shipment with this AWB was booked from this contract.");
  try {
    if (booked.partner === "India Post") {
      await ensureShipmentsTable();
      const [[shipment]] = await mysqlPool.query("SELECT * FROM india_post_shipments WHERE barcode = ? AND companyGuid = ?", [awb, user.companyId]);
      if (!shipment) throw new ApiError(404, "The India Post shipment was not found.");
      return { pdf: await indiaPostLabelPdf(shipment), name: `${awb}.pdf` };
    }
    return { pdf: await fetchB2CLabelPdf(awb, "A4"), name: `${awb}.pdf` };
  } catch (err) {
    if (err instanceof ApiError) throw err;
    throw courierError(err);
  }
}

// A call or mail to the client that did not settle it yet. The stage stays open and its deadline does not move.
export async function logFollowup({ workflowGuid, user, via, note }) {
  const { workflow, step } = await openStageFor(workflowGuid, user, "followup", "Log follow-up");
  const how = String(via || "").trim();
  if (!(await confirmMethodNames(mysqlPool, user.companyId)).includes(how)) throw new ApiError(400, "Choose how you followed up (Workflow Setup lists the methods).");
  const text = String(note || "").trim().slice(0, 500);
  if (!text) throw new ApiError(400, "Write what happened on the follow-up.");
  await logEvent(mysqlPool, workflow.guid, step.stageNo, "followup", `Follow-up by ${how}: ${text}`, user.username, { via: how });
  broadcastRealtimeEvent(workflow.companyGuid, "contractWorkflow");
}
