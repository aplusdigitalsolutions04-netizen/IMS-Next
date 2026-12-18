import { mysqlPool } from "@/lib/db";
import { buildBarcode } from "@/lib/indiaPostBarcode";
import { rootUrl, v1Url, indiaPostPostJson, indiaPostPostRaw, isIndiaPostConfigured, loadIndiaPostSettings, searchOffices } from "@/lib/indiaPost";
import { updateDispatchItem } from "@/lib/dispatchHelpers";
import { recordOrderEvent } from "@/lib/orderEvents";
import { currentAccountGuid } from "@/lib/courierSettings";
import { setCourierAccount } from "@/lib/courierContext";

// Creates India Post shipments (Speed Post / Business Parcel) through the Bulk Booking API, keeps the
// barcode numbers we hand out, and generates the address label. Sender details, customer / contract id and the
// barcode series India Post allotted come from env (see .env.docker.example).
// India Post only starts tracking an article once it is physically received at the booking office.

// India Post issues a separate contract id and barcode series for each product: Speed Post (SPP) and Business Parcel (IPP).
// The Speed Post keys keep their old names (contractId, barcodePrefix ...), so what was saved before this split keeps working as Speed Post.
export const serviceOf = (product) => (product === "BP" ? "BP" : "SP");

// Reads the India Post settings (Settings > Courier Settings, else the old INDIAPOST_* env variables).
export async function getBookingConfig(service = "SP") {
  const v = await loadIndiaPostSettings();
  const bp = service === "BP";
  return {
    customerId: v.customerId,
    contractId: bp ? v.bpContractId : v.contractId,
    prefix: String((bp ? v.bpBarcodePrefix : v.barcodePrefix) || "").toUpperCase(),
    serialStart: Number(bp ? v.bpBarcodeStart : v.barcodeStart) || 0,
    serialEnd: Number(bp ? v.bpBarcodeEnd : v.barcodeEnd) || 0,
    dropoffOfficeId: v.dropoffOfficeId,
    sender: {
      name: v.senderName, company: v.senderCompany, address: v.senderAddress, city: v.senderCity, state: v.senderState,
      pincode: v.senderPincode, mobile: v.senderMobile, email: v.senderEmail,
    },
  };
}

export async function bookingMissingConfig(service = "SP") {
  const c = await getBookingConfig(service);
  const tag = service === "BP" ? " (Business Parcel / IPP)" : " (Speed Post / SPP)";
  const missing = [];
  if (!isIndiaPostConfigured()) missing.push("Username / Password");
  for (const [k, v] of Object.entries({
    "Bulk customer ID": c.customerId, [`Contract ID${tag}`]: c.contractId, [`Barcode prefix${tag}`]: c.prefix,
    [`Barcode series from${tag}`]: c.serialStart, [`Barcode series to${tag}`]: c.serialEnd,
    "Sender name": c.sender.name, "Sender address": c.sender.address, "Sender city": c.sender.city,
    "Sender pincode": c.sender.pincode, "Sender mobile": c.sender.mobile,
  })) if (!v) missing.push(k);
  return missing;
}

let ensured = false;
export async function ensureShipmentsTable() {
  if (ensured) return;
  await mysqlPool.query(`
    CREATE TABLE IF NOT EXISTS india_post_shipments (
      barcode VARCHAR(20) NOT NULL PRIMARY KEY,
      prefix CHAR(2) NOT NULL,
      serial INT NOT NULL,
      orderGuid CHAR(36) NOT NULL,
      companyGuid CHAR(36) NOT NULL,
      articleType VARCHAR(30) NOT NULL,
      weight INT NOT NULL,
      tariff DECIMAL(10,2) NULL,
      bookingRef VARCHAR(64) NULL,
      article LONGTEXT NULL,
      response LONGTEXT NULL,
      createdBy VARCHAR(128) NULL,
      createdAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_ips_serial (prefix, serial),
      INDEX idx_ips_order (orderGuid)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  // which courier account (Courier Settings) booked it; empty = the server-wide settings
  const [col] = await mysqlPool.query("SHOW COLUMNS FROM india_post_shipments LIKE 'accountGuid'");
  if (!col.length) await mysqlPool.query("ALTER TABLE india_post_shipments ADD COLUMN accountGuid CHAR(36) NULL");
  // a shipment cancelled at the India Post portal is released here (the row stays: its barcode is used up and is never handed out again)
  for (const [name, ddl] of [["cancelledAt", "DATETIME NULL"], ["cancelledBy", "VARCHAR(128) NULL"], ["cancelReason", "VARCHAR(255) NULL"]]) {
    const [c] = await mysqlPool.query("SHOW COLUMNS FROM india_post_shipments LIKE ?", [name]);
    if (!c.length) await mysqlPool.query(`ALTER TABLE india_post_shipments ADD COLUMN ${name} ${ddl}`);
  }
  ensured = true;
}

export async function getShipment(orderGuid, companyGuid) {
  await ensureShipmentsTable();
  const [[row]] = await mysqlPool.query(
    "SELECT * FROM india_post_shipments WHERE orderGuid = ? AND companyGuid = ? AND cancelledAt IS NULL ORDER BY createdAt DESC LIMIT 1", [orderGuid, companyGuid]);
  // later calls for this shipment (label, ...) go to the account that booked it
  if (row) setCourierAccount(row.accountGuid || "-");
  return row || null;
}

/** The shipment was cancelled at the India Post portal (India Post's own site is where it is cancelled): let the order be booked again.
 *  The shipment is marked cancelled (its barcode stays used), and the tracking ID is taken off the order. Returns the released barcode. */
export async function releaseShipment({ orderGuid, companyGuid, actor, reason }) {
  const shipment = await getShipment(orderGuid, companyGuid);
  if (!shipment) throw Object.assign(new Error("This order has no active India Post shipment."), { status: 404 });
  await mysqlPool.query("UPDATE india_post_shipments SET cancelledAt = NOW(), cancelledBy = ?, cancelReason = ? WHERE barcode = ?", [actor || null, String(reason || "").slice(0, 255) || null, shipment.barcode]);
  await mysqlPool.query("UPDATE order_logistics SET trackingId = NULL WHERE orderGuid = ? AND companyGuid = ? AND trackingId = ?", [orderGuid, companyGuid, shipment.barcode]);
  // Back to Active in Dispatch: the logistics status India Post tracking had set (In Transit ...) goes, unless the parcel was already closed out.
  await mysqlPool.query("UPDATE order_logistics SET logisticsStatus = NULL WHERE orderGuid = ? AND companyGuid = ? AND (logisticsStatus IS NULL OR logisticsStatus NOT IN ('Delivered','Completed','RTO'))", [orderGuid, companyGuid]);
  try { await mysqlPool.query("DELETE FROM india_post_tracking WHERE orderGuid = ? AND companyGuid = ?", [orderGuid, companyGuid]); } catch { /* no tracking saved yet */ }
  recordOrderEvent({ companyGuid, orderGuid, actor, type: "shipment_cancelled", title: "India Post shipment cancelled", detail: `${shipment.barcode} cancelled at India Post${reason ? `: ${reason}` : ""}. The order can be booked again.` });
  return shipment.barcode;
}

export async function barcodesLeft(service = "SP") {
  const c = await getBookingConfig(service);
  if (!c.prefix || !c.serialEnd) return null;
  await ensureShipmentsTable();
  const [[{ used }]] = await mysqlPool.query("SELECT COUNT(*) AS used FROM india_post_shipments WHERE prefix = ? AND serial BETWEEN ? AND ?", [c.prefix, c.serialStart, c.serialEnd]);
  return Math.max(0, c.serialEnd - c.serialStart + 1 - used);
}

const digits = (v) => String(v ?? "").replace(/\D/g, "");
const mobile10 = (v) => digits(v).slice(-10);
// India Post wants 3–80 characters per field.
const text = (v, fb = "") => { const s = String(v ?? "").replace(/\s+/g, " ").trim(); return (s || fb).slice(0, 80); };
const pad3 = (s) => (s.length >= 3 ? s : (s + "   ").slice(0, 3));
// Address lines of at most 80 characters, up to three, split on word boundaries.
export function splitAddress(address) {
  const words = String(address || "").replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  const lines = [""];
  for (const w of words) {
    const cur = lines[lines.length - 1];
    if ((cur + " " + w).trim().length <= 80) lines[lines.length - 1] = (cur + " " + w).trim();
    else if (lines.length < 3) lines.push(w.slice(0, 80));
  }
  return [lines[0] || "", lines[1] || "", lines[2] || ""];
}

/** The article object for the booking API. `input` comes from the Create Shipment form. */
export function buildArticle(input, cfg, barcode) {
  const weight = Math.round(Number(input.weight));
  const isBP = input.product === "BP";
  const isDoc = !isBP && weight < 500;
  const articleType = (isBP && input.articleTypeOverride) || (isBP ? "BUSINESS_PARCEL" : isDoc ? "SP_INLAND_DOC" : "SP_INLAND_PARCEL");
  const [s1, s2, s3] = splitAddress(input.senderAddress ?? cfg.sender.address);
  const [r1, r2, r3] = splitAddress(input.receiverAddress);
  const dim = (v) => (isDoc ? "" : String(Number(v) || "")); // documents are booked by weight only
  const receiverName = pad3(text(input.receiverName));
  const senderName = pad3(text(input.senderName ?? cfg.sender.name));
  const officeId = digits(input.officeId || cfg.dropoffOfficeId);

  return {
    bulk_customer_id: cfg.customerId, contract_id: cfg.contractId, barcode_no: barcode,
    pickup_or_dropoff: "DROPOFF", pickup_dropoff_office_id: Number(officeId) || 0,
    article_type: articleType, physical_weight: weight,
    shape_of_article: isDoc ? "DOC" : (input.shape === "ROLL" ? "ROLL" : "NROL"),
    length: dim(input.length), breadth_diameter: dim(input.breadth), height: dim(input.height),
    priority_flag: "", delivery_instruction: "", delivery_slot: "", instruction_rts: "",
    sender_name: senderName, sender_company: pad3(text(input.senderCompany ?? cfg.sender.company, senderName)),
    sender_add_line_1: s1, sender_add_line_2: s2, sender_add_line_3: s3,
    sender_city: text(input.senderCity ?? cfg.sender.city), sender_state: text(input.senderState ?? cfg.sender.state),
    sender_pincode: digits(input.senderPincode ?? cfg.sender.pincode), sender_emailid: text(input.senderEmail ?? cfg.sender.email),
    sender_alt_contact: "", sender_kyc: "", sender_tax_reference: "",
    receiver_name: receiverName, receiver_company: pad3(text(input.receiverCompany, receiverName)),
    receiver_add_line_1: r1, receiver_add_line_2: r2, receiver_add_line_3: r3,
    receiver_city: text(input.receiverCity), receiver_state: text(input.receiverState),
    receiver_pincode: digits(input.receiverPincode), receiver_emailid: text(input.receiverEmail),
    receiver_alt_contact: "", receiver_kyc: "", receiver_tax_reference: "",
    alt_address_flag: "FALSE", pickup_address_flag: "FALSE",
    drop_off_pincode: digits(input.dropoffPincode || input.senderPincode || cfg.sender.pincode),
    sender_mobile_no: mobile10(input.senderMobile ?? cfg.sender.mobile), receiver_mobile_no: mobile10(input.receiverMobile),
    prepayment_code: "", value_of_prepayment: 0,
    codr_cod: Number(input.codAmount) > 0 ? "COD" : "", value_for_codr_cod: Number(input.codAmount) > 0 ? Number(input.codAmount) : "",
    insurance_type: Number(input.insuranceValue) > 0 ? "DOP" : "", value_of_insurance: Number(input.insuranceValue) || 0,
    ack: input.ack ? "TRUE" : "FALSE", reg: "FALSE", otp: "FALSE",
    bulk_reference: text(input.reference),
  };
}

/** Checks what India Post will reject, so the user sees it before a barcode is used. Returns a list of messages. */
export function validateArticle(a) {
  const errs = [];
  if (!(a.physical_weight >= 1 && a.physical_weight <= 35000)) errs.push("Weight must be a whole number between 1 and 35000 grams");
  if (a.article_type === "SP_INLAND_DOC" && a.physical_weight > 500) errs.push("Documents must be under 500 g");
  if (a.article_type !== "SP_INLAND_DOC") {
    for (const [k, label, min] of [["length", "Length", 14], ["breadth_diameter", "Breadth", 9], ["height", "Height", 1]]) {
      const v = Number(a[k]);
      if (!(v >= min && v <= 150)) errs.push(`${label} must be between ${min} and 150 cm for parcels`);
    }
  }
  if (!/^\d{8}$/.test(String(a.pickup_dropoff_office_id))) errs.push("Drop-off office id must be exactly 8 digits");
  if (!/^\d{6}$/.test(a.sender_pincode)) errs.push("Sender pincode must be 6 digits");
  if (!/^\d{6}$/.test(a.receiver_pincode)) errs.push("Receiver pincode must be 6 digits");
  if (!/^\d{6}$/.test(a.drop_off_pincode)) errs.push("Drop-off pincode must be 6 digits");
  if (!/^[6-9]\d{9}$/.test(a.sender_mobile_no)) errs.push("Sender mobile must be 10 digits starting with 6, 7, 8 or 9");
  if (!/^[6-9]\d{9}$/.test(a.receiver_mobile_no)) errs.push("Receiver mobile must be 10 digits starting with 6, 7, 8 or 9");
  for (const [k, label] of [["receiver_name", "Receiver name"], ["receiver_add_line_1", "Receiver address"], ["receiver_city", "Receiver city"], ["sender_add_line_1", "Sender address"], ["sender_city", "Sender city"]]) {
    if (String(a[k] || "").trim().length < 3) errs.push(`${label} must be at least 3 characters`);
  }
  return errs;
}

// Picks the lowest barcode serial in our allotted range that is not used yet; serialised with a MySQL lock.
async function withBarcodeLock(fn) {
  const conn = await mysqlPool.getConnection();
  try {
    const [[{ got }]] = await conn.query("SELECT GET_LOCK('india_post_barcode', 15) AS got");
    if (!got) throw new Error("Another shipment is being created, try again in a moment.");
    try { return await fn(conn); } finally { await conn.query("SELECT RELEASE_LOCK('india_post_barcode')"); }
  } finally { conn.release(); }
}

// `standalone` = the shipment is not for an order (the Contract Workflow sends contract papers): `orderGuid` is then
// only the key the shipment is stored under (the contract's guid), there is no order to check, no limit of one shipment
// per key, and nothing is written to an order's dispatch details.
export async function createShipment({ orderGuid, companyGuid, actor, input, standalone = false }) {
  const service = serviceOf(input.product);
  const missing = await bookingMissingConfig(service);
  if (missing.length) throw Object.assign(new Error(`India Post booking is not set up. Fill in Settings > Courier Settings > India Post: ${missing.join(", ")}`), { status: 400 });
  await ensureShipmentsTable();
  const cfg = await getBookingConfig(service);

  if (!standalone) {
    if (await getShipment(orderGuid, companyGuid)) throw Object.assign(new Error("A shipment is already created for this order."), { status: 409 });
    const [[order]] = await mysqlPool.query("SELECT guid FROM orders WHERE guid = ? AND companyGuid = ? AND isDeleted = 0", [orderGuid, companyGuid]);
    if (!order) throw Object.assign(new Error("Order not found."), { status: 404 });
  }

  return withBarcodeLock(async (conn) => {
    const [used] = await conn.query("SELECT serial FROM india_post_shipments WHERE prefix = ? AND serial BETWEEN ? AND ?", [cfg.prefix, cfg.serialStart, cfg.serialEnd]);
    const taken = new Set(used.map((r) => r.serial));
    const nextFree = (from) => { let n = from; while (taken.has(n) && n <= cfg.serialEnd) n++; return n; };

    // India Post answers "Duplicate article: Already booked today or yesterday" when a barcode was already booked. Such a barcode is
    // skipped and the next one is tried (nothing is saved for a skipped barcode; at most 10 tries).
    // The document lists both "BP" and "BUSINESS_PARCEL" for Business Parcel: if India Post says the contract has no service type for
    // "BUSINESS_PARCEL", "BP" is tried once for the same barcode.
    const MAX_TRIES = 10;
    const isDuplicate = (t) => /duplicate|already booked/i.test(t);
    let serial = nextFree(cfg.serialStart);
    let skipped = 0, triedBpAlias = false;
    let ok = null, json = null, barcode = "", article = {};
    for (;;) {
      if (serial > cfg.serialEnd) {
        throw Object.assign(new Error(skipped
          ? `Every barcode tried (${skipped}) was already booked at India Post and the rest of the series is used up. Use a different part of the series in Courier Settings.`
          : "The allotted India Post barcode series is used up. Ask India Post for a new series."), { status: 400 });
      }
      barcode = buildBarcode(cfg.prefix, serial);
      article = buildArticle(input, cfg, barcode);
      const problems = validateArticle(article);
      if (problems.length) throw Object.assign(new Error(problems.join(". ")), { status: 400, problems });

      const out = await indiaPostPostJson(`${rootUrl()}/process-articles/${cfg.customerId}`, { articles: [article] });
      json = out.json;
      const bpAlias = (t) => service === "BP" && !triedBpAlias && !input.articleTypeOverride && /service_type/i.test(t);
      if (!out.res.ok || !json?.success) {
        const detail = json?.errors?.map((e) => e.msg || e).join("; ") || (typeof json?.message === "string" ? json.message : json?.message ? JSON.stringify(json.message) : "");
        if (bpAlias(detail)) { triedBpAlias = true; input = { ...input, articleTypeOverride: "BP" }; continue; }
        if (isDuplicate(detail) && skipped < MAX_TRIES - 1) { skipped++; taken.add(serial); serial = nextFree(serial + 1); continue; }
        throw Object.assign(new Error(`India Post booking failed (${out.res.status})${detail ? `: ${detail}` : ""}${isDuplicate(detail) ? ` (tried ${skipped + 1} barcodes; try a different part of the series)` : ""}`), { status: 502 });
      }
      const errored = (json.error_articles || []).find((e) => e.barcode_no === barcode);
      if (errored) {
        const why = (errored.errors || []).join("; ");
        if (bpAlias(why)) { triedBpAlias = true; input = { ...input, articleTypeOverride: "BP" }; continue; }
        if (isDuplicate(why) && skipped < MAX_TRIES - 1) { skipped++; taken.add(serial); serial = nextFree(serial + 1); continue; }
        throw Object.assign(new Error(`India Post rejected the shipment: ${why}${isDuplicate(why) ? ` (tried ${skipped + 1} barcodes; try a different part of the series, or change the shipment details)` : ""}`), { status: 422, problems: errored.errors });
      }
      ok = (json.valid_articles || []).find((v) => v.barcode_no === barcode);
      if (!ok) throw Object.assign(new Error("India Post did not confirm the shipment. Nothing was saved."), { status: 502 });
      break;
    }

    await conn.query(
      `INSERT INTO india_post_shipments (barcode, prefix, serial, orderGuid, companyGuid, articleType, weight, tariff, bookingRef, article, response, createdBy, accountGuid)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [barcode, cfg.prefix, serial, orderGuid, companyGuid, article.article_type, article.physical_weight, ok.calculated_tariff ?? null,
        String(json.mail_booking_dom_id || json.batch_id || "").slice(0, 64), JSON.stringify(article), JSON.stringify(json), actor || null, await currentAccountGuid("indiapost")]);

    // Put the barcode on the order as its tracking id: courier + tracking id also queue the client / brand mails and start tracking.
    const [[item]] = standalone ? [[null]] : await mysqlPool.query("SELECT guid FROM order_items WHERE orderGuid = ? AND companyGuid = ? LIMIT 1", [orderGuid, companyGuid]);
    if (item) {
      // Keep the courier name exactly as chosen in Dispatch (it is a master-dropdown value); only fill it in if it was empty.
      const [[logi]] = await mysqlPool.query("SELECT courierPartner FROM order_logistics WHERE orderGuid = ? AND companyGuid = ?", [orderGuid, companyGuid]);
      const fields = { trackingId: barcode, freightCharges: ok.calculated_tariff ?? undefined };
      if (!logi?.courierPartner) fields.courierPartner = "India Post";
      await updateDispatchItem(mysqlPool, item.guid, fields, actor, companyGuid);
    }
    if (!standalone) recordOrderEvent({ companyGuid, orderGuid, actor, type: "shipment_created", title: "India Post shipment created", detail: `${barcode} · ${article.article_type} · ${article.physical_weight} g${ok.calculated_tariff != null ? ` · ₹${ok.calculated_tariff}` : ""}` });
    return { barcode, tariff: ok.calculated_tariff ?? null, articleType: article.article_type, currency: ok.currency || "INR" };
  });
}

const istStamp = (d) => {
  const p = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }).formatToParts(d)
    .reduce((o, x) => ({ ...o, [x.type]: x.value }), {});
  return `${p.day}-${p.month}-${p.year} ${p.hour === "24" ? "00" : p.hour}:${p.minute}:${p.second}`;
};

/** Address label PDF (Buffer) for a booked shipment. */
export async function fetchLabelPdf(shipment) {
  const cfg = await getBookingConfig();
  const a = JSON.parse(shipment.article || "{}");
  const isBP = a.article_type === "BUSINESS_PARCEL" || a.article_type === "BP";
  // The label API (production document) also needs the booking office (name + pincode), the payment mode and the payment status.
  // The office is the drop-off office the shipment was booked at; its name comes from India Post's pincode data.
  let officeName = "";
  let officePin = String(a.drop_off_pincode || a.sender_pincode || "");
  try {
    const offices = await searchOffices(officePin);
    const o = offices.find((x) => String(x.office_id) === String(a.pickup_dropoff_office_id));
    if (o) { officeName = String(o.office_name || ""); officePin = String(o.pincode || officePin); }
  } catch { /* keep the fallbacks below */ }
  const line = (...parts) => parts.filter(Boolean).join(" ");
  const body = [{
    customer_id: Number(cfg.customerId), destination_pin: a.receiver_pincode,
    booking_datetime: istStamp(new Date(shipment.createdAt)),
    channel_type: "E", user_type: "R", barcode_no: shipment.barcode,
    service_type: isBP ? "BP" : "SP", booking_type: "COMMERCIAL",
    article_length: String(a.length || ""), article_breadth: String(a.breadth_diameter || ""), article_height: String(a.height || ""),
    charged_weight: a.physical_weight, physical_weight: a.physical_weight,
    insurance_flag: Number(a.value_of_insurance) > 0, insurance_value: Number(a.value_of_insurance) || 0,
    recipient_name: a.receiver_name, recipient_mobile: a.receiver_mobile_no,
    recipient_addressl1: a.receiver_add_line_1, recipient_addressl2: a.receiver_add_line_2, recipient_addressl3: a.receiver_add_line_3,
    recipient_city: a.receiver_city, recipient_pin: a.receiver_pincode, recipient_state: a.receiver_state,
    sender_name: a.sender_name, sender_mobile: a.sender_mobile_no,
    sender_addressl1: a.sender_add_line_1, sender_addressl2: a.sender_add_line_2, sender_addressl3: a.sender_add_line_3,
    sender_city: a.sender_city, sender_pin: a.sender_pincode, sender_state: a.sender_state,
    transmission_mode: "S", payment_mode: "CO", payment_status: "PC", booking_office_name: officeName || "Booking office", booking_office_pin: officePin,
    size: "A6", identifier: "Domestic", priority: false, registered_flag: false,
    bkg_ref_id: line(shipment.bookingRef),
  }];
  const { res, buffer, contentType } = await indiaPostPostRaw(`${v1Url()}/label/create/domestic`, body);
  const isPdf = /pdf/i.test(contentType) || buffer.subarray(0, 4).toString() === "%PDF";
  if (!res.ok || !isPdf) {
    let detail = "";
    try { const j = JSON.parse(buffer.toString("utf8")); detail = j.message || j.errors?.map((e) => e.msg || e).join("; ") || ""; } catch { /* not JSON */ }
    throw new Error(`India Post label failed (${res.status})${detail ? `: ${detail}` : ""}`);
  }
  return buffer;
}
