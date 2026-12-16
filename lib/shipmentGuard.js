import { mysqlPool } from "@/lib/db";
import { ApiError } from "@/lib/auth";
import { delhiveryRequest } from "@/lib/delhivery";
import { delhiveryB2BRequest, pickDeep } from "@/lib/delhiveryB2B";

const CANCELLED = /cancel/i;
const isDelhivery = (name) => /delhivery|^\s*delivery\s*$/i.test(String(name || ""));

// What Delhivery says about a tracking ID right now ("" when it cannot be found or asked). Tries the parcel (B2C) account, then the freight (B2B) one.
async function delhiveryStatusOf(trackingId) {
  try {
    const r = await delhiveryRequest(`/api/v1/packages/json/?waybill=${encodeURIComponent(trackingId)}`);
    const s = r?.ShipmentData?.[0]?.Shipment?.Status;
    const text = [s?.Status, s?.StatusType].filter(Boolean).join(" ");
    if (text) return text;
  } catch { /* try B2B */ }
  try {
    const r = await delhiveryB2BRequest(`/lrn/track?lrnum=${encodeURIComponent(trackingId)}`);
    const st = pickDeep(r, /^(status|current_status|lr_status)$/i);
    if (st) return String(st);
  } catch { /* cannot ask */ }
  return "";
}

// Before a shipment is booked with a courier: has this order already been booked (on Delhivery or on any other courier)?
// The booking is kept on the order (order_logistics: courierPartner + trackingId). A Delhivery booking that was CANCELLED
// (for example from the Delhivery portal) does not count: the order can be booked again.
export async function assertNotAlreadyBooked(user, orderId) {
  const id = String(orderId || "").trim();
  if (!id) return;
  const params = [id, id];
  let company = "";
  if (user?.companyId) { company = "AND o.companyGuid = ?"; params.push(user.companyId); }
  const [rows] = await mysqlPool.query(
    `SELECT o.orderid, ol.courierPartner, ol.trackingId
       FROM orders o JOIN order_logistics ol ON ol.orderGuid = o.guid
      WHERE (o.orderid = ? OR o.guid = ?) ${company}
        AND ol.trackingId IS NOT NULL AND TRIM(ol.trackingId) <> ''
      LIMIT 1`,
    params,
  );
  if (!rows.length) return;
  const { courierPartner, trackingId } = rows[0];
  let status = "";
  if (isDelhivery(courierPartner)) {
    status = await delhiveryStatusOf(String(trackingId).trim());
    if (CANCELLED.test(status)) return; // cancelled at Delhivery: book again
  }
  const where = courierPartner ? courierPartner : "a courier";
  throw new ApiError(409, `This order is already booked on ${where} (tracking ID ${trackingId}${status ? `, status: ${status}` : ""}). Not creating it again. If that booking was cancelled, cancel it on the courier first (it is then allowed again), or clear the tracking ID.`);
}

// Asks Delhivery itself (B2C): is there already a shipment with this order ID (booked from the Delhivery panel or another tool, never saved in IMS)?
// A cancelled one does not count. Best effort: if Delhivery cannot be asked, booking goes on and Delhivery's own duplicate answer is the second safety net.
export async function assertNotAlreadyAtDelhivery(orderId) {
  const id = String(orderId || "").trim();
  if (!id) return;
  let found = null;
  try {
    const result = await delhiveryRequest(`/api/v1/packages/json/?ref_ids=${encodeURIComponent(id)}`);
    const list = Array.isArray(result?.ShipmentData) ? result.ShipmentData : [];
    found = list.map((x) => x?.Shipment).find((s) => s?.AWB && !CANCELLED.test(`${s.Status?.Status || ""} ${s.Status?.StatusType || ""}`));
  } catch { return; }
  if (!found) return;
  const status = found.Status?.Status ? `, status: ${found.Status.Status}` : "";
  throw new ApiError(409, `Delhivery already has a shipment for this order ID (waybill ${found.AWB}${status}). Not creating it again: type ${found.AWB} in the Tracking ID box and save.`);
}

// Delhivery's own "this order id is already there" answers (the order was booked earlier, maybe from the Delhivery panel)
export const isDuplicateAtCourier = (text) => /duplicate|already\s*(exist|booked|created|manifest)|order\s*id\s*(is\s*)?(exist|used)/i.test(String(text || ""));
export const DUPLICATE_AT_COURIER_MESSAGE = "Delhivery already has a shipment with this order ID (it was booked earlier, maybe from the Delhivery panel). Not created again: find its waybill / LR number in the Delhivery panel and type it in the Tracking ID box. If that one was cancelled, ask Delhivery to free the order ID or use a different reference.";
