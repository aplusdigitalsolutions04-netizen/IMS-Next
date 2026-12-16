import { recordShipmentAccount } from "@/lib/courierShipmentAccounts";
import { NextResponse } from "next/server";
import { authenticateRequest, requireShippingAccess } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { getB2BConfig, delhiveryB2BRequest, pickDeep } from "@/lib/delhiveryB2B";
import { assertBalanceAllowed } from "@/lib/courierBalance";
import { assertNotAlreadyBooked, isDuplicateAtCourier, DUPLICATE_AT_COURIER_MESSAGE } from "@/lib/shipmentGuard";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const LR_KEY = /^(lrn|lrnum|lr_num|lr_number|lr_no|lrnumber|lr)$/i;
const JOB_KEY = /^(job_id|jobid|request_id|requestid)$/i;

// The manifest call is asynchronous: it returns a job id, and the LR number (the tracking ID) comes from a second call.
async function readJob(jobId) {
  const result = await delhiveryB2BRequest(`/manifest?job_id=${encodeURIComponent(jobId)}`);
  const lr = pickDeep(result, LR_KEY);
  return { lr: lr != null ? String(lr) : null, result };
}

// GET ?jobId= -> asks again for the LR number of a shipment that was still being processed
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireShippingAccess(user);
  const jobId = new URL(request.url).searchParams.get("jobId");
  if (!jobId) return NextResponse.json({ message: "jobId is required." }, { status: 400 });
  try {
    const { lr, result } = await readJob(jobId);
    if (!lr) return NextResponse.json({ pending: true, jobId, message: "Delhivery is still processing this shipment.", response: result }, { status: 202 });
    await recordShipmentAccount(lr, "delhivery_b2b", user.companyId);
    return NextResponse.json({ waybill: lr, jobId, response: result });
  } catch (err) {
    return NextResponse.json({ message: err.message, response: err.payload || null }, { status: err.status || 500 });
  }
});

// POST { orderId, consigneeName, consigneeAddress, consigneeCity, consigneeState, consigneePincode, consigneePhone, consigneeEmail?,
//        paymentMode: 'Prepaid'|'COD', codAmount?, weightGrams, boxCount, dimensionsCm?: {l,b,h}, productDescription,
//        invoiceNumber, invoiceAmount, ewaybill?, pickupLocation? }
export const POST = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireShippingAccess(user);

  const b = await parseJsonBody(request);
  // Boxes that differ come as b.boxes = [{ count, weightGrams (of those boxes together), l, b, h }]: totals are their sums.
  const groups = Array.isArray(b.boxes) && b.boxes.length > 1 ? b.boxes : null;
  if (groups) {
    if (groups.some((g) => !(Number(g.count) >= 1) || !(Number(g.weightGrams) > 0))) return NextResponse.json({ message: "Every kind of box needs its number of boxes and its weight." }, { status: 400 });
    if (groups.some((g) => !(Number(g.l) > 0 && Number(g.b) > 0 && Number(g.h) > 0))) return NextResponse.json({ message: "Every kind of box needs its length, width and height." }, { status: 400 });
    b.weightGrams = groups.reduce((s, g) => s + Number(g.weightGrams), 0);
    b.boxCount = groups.reduce((s, g) => s + Math.floor(Number(g.count)), 0);
  }
  const config = await getB2BConfig();
  const pickupName = String(b.pickupLocation || config.pickupLocation || "").trim();
  if (!pickupName) {
    return NextResponse.json({ message: "No pickup location is set. Add one in Courier Settings → Delhivery → B2B." }, { status: 400 });
  }
  const missing = [];
  if (!b.orderId) missing.push("order id");
  if (!b.consigneeName) missing.push("consignee name");
  if (!b.consigneeAddress) missing.push("address");
  if (!/^\d{6}$/.test(String(b.consigneePincode || ""))) missing.push("6-digit pincode");
  if (!/^\d{10}$/.test(String(b.consigneePhone || "").replace(/\D/g, "").slice(-10))) missing.push("10-digit phone");
  if (!b.consigneeCity) missing.push("city");
  if (!b.consigneeState) missing.push("state");
  if (!(Number(b.weightGrams) > 0)) missing.push("weight");
  if (!(Number(b.boxCount) >= 1)) missing.push("box count");
  if (!String(b.invoiceNumber || "").trim()) missing.push("invoice number");
  if (!(Number(b.invoiceAmount) > 0)) missing.push("invoice amount");
  if (missing.length) return NextResponse.json({ message: `Required for a B2B shipment: ${missing.join(", ")}.` }, { status: 400 });

  const cod = b.paymentMode === "COD";
  if (cod && !(Number(b.codAmount) > 0)) return NextResponse.json({ message: "COD amount is required for a COD shipment." }, { status: 400 });

  await assertNotAlreadyBooked(user, b.orderId); // already booked (on Delhivery or another courier)? say so instead of booking twice
  await assertBalanceAllowed("delhivery_b2b"); // refuses when the balance is below the minimum set in Courier Settings

  const boxCount = Math.floor(Number(b.boxCount));
  const weight = Math.round(Number(b.weightGrams));
  const form = new FormData();
  form.append("pickup_location_name", pickupName);
  form.append("payment_mode", cod ? "cod" : "prepaid");
  if (cod) form.append("cod_amount", String(Number(b.codAmount)));
  form.append("weight", String(weight));
  form.append("dropoff_location", JSON.stringify({
    consignee_name: String(b.consigneeName),
    address: String(b.consigneeAddress),
    city: String(b.consigneeCity),
    state: String(b.consigneeState),
    zip: String(b.consigneePincode),
    phone: String(b.consigneePhone).replace(/\D/g, "").slice(-10),
    email: b.consigneeEmail || "",
  }));
  form.append("invoices", JSON.stringify([{
    ewaybill: b.ewaybill ? String(b.ewaybill).trim() : "",
    inv_num: String(b.invoiceNumber).trim(),
    inv_amt: Number(b.invoiceAmount),
    inv_qr_code: "",
  }]));
  form.append("shipment_details", JSON.stringify([{
    order_id: String(b.orderId),
    box_count: boxCount,
    description: String(b.productDescription || "Goods").slice(0, 290),
    weight,
    waybills: [],
  }]));
  const d = b.dimensionsCm;
  if (groups) {
    form.append("dimensions", JSON.stringify(groups.map((g) => ({ box_count: Math.floor(Number(g.count)), length: Number(g.l), width: Number(g.b), height: Number(g.h) }))));
  } else if (d?.l > 0 && d?.b > 0 && d?.h > 0) {
    form.append("dimensions", JSON.stringify([{ box_count: boxCount, length: Number(d.l), width: Number(d.b), height: Number(d.h) }]));
  }

  try {
    const created = await delhiveryB2BRequest("/manifest", { method: "POST", body: form });
    const jobId = pickDeep(created, JOB_KEY);
    const directLr = pickDeep(created, LR_KEY);
    if (directLr) { await recordShipmentAccount(directLr, "delhivery_b2b", user.companyId); return NextResponse.json({ message: "Shipment created successfully", waybill: String(directLr), jobId, response: created }); }
    if (!jobId) {
      return NextResponse.json({ message: "Delhivery did not return a job id for this shipment.", response: created }, { status: 502 });
    }
    // Give Delhivery a moment to process, then read the LR number (about 20 seconds at most).
    for (let i = 0; i < 8; i += 1) {
      await sleep(2500);
      const { lr, result } = await readJob(jobId);
      if (lr) { await recordShipmentAccount(lr, "delhivery_b2b", user.companyId); return NextResponse.json({ message: "Shipment created successfully", waybill: lr, jobId: String(jobId), response: result }); }
      const state = String(pickDeep(result, /^(status|state|job_status)$/i) || "");
      if (/fail|error|reject/i.test(state)) {
        const why = pickDeep(result, /^(error|errors|message|msg|reason|remarks|detail)$/i);
        return NextResponse.json({ message: `Delhivery rejected the shipment${why ? `: ${why}` : "."}`, response: result }, { status: 400 });
      }
    }
    return NextResponse.json({
      pending: true,
      jobId: String(jobId),
      message: "Delhivery accepted the shipment but is still processing it. Use \"Fetch LR\" in a minute — do not create it again.",
    }, { status: 202 });
  } catch (err) {
    console.error("[delhivery-b2b] manifest failed:", err.message, JSON.stringify(err.payload || null));
    if (isDuplicateAtCourier(err.message)) return NextResponse.json({ message: DUPLICATE_AT_COURIER_MESSAGE, alreadyBooked: true, response: err.payload || null }, { status: 409 });
    return NextResponse.json({ message: err.message, response: err.payload || null }, { status: err.status || 500 });
  }
});
