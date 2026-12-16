import { getTariff, searchOffices } from "./indiaPost";
import { getCourierValues } from "./courierSettings";
import { getConfig as getDelhiveryConfig, delhiveryRequest } from "./delhivery";
import { estimateB2BFreight } from "./delhiveryB2B";

// Freight and delivery-time estimates of every courier for one parcel (the Shipping Check page and the Shopify shipment use this).
// Each courier answers on its own: one that is not set up or is down does not hide the others.
// How long it takes, as { etaMin, etaMax, eta: "2-3 days", etaBasis }. Delhivery answers with its own expected days for the route; India Post's
// tariff only tells the kind of delivery (local / metro / state / rest of India), so its days are the usual ones for that kind. Anything
// that is a usual figure and not the courier's own answer says "typical" in etaBasis.
const etaOf = (min, max, basis) => ({ etaMin: min, etaMax: max, eta: min === max ? `${min} day${min === 1 ? "" : "s"}` : `${min}-${max} days`, etaBasis: basis });
function indiaPostEta(type, product) {
  const t = String(type || "").toLowerCase();
  if (product === "SP") {
    if (/local|same\s*city|city/.test(t)) return etaOf(1, 2, "typical for Speed Post (local)");
    if (/metro/.test(t)) return etaOf(2, 3, "typical for Speed Post (metro to metro)");
    if (/state/.test(t)) return etaOf(2, 4, "typical for Speed Post (within the state)");
    return etaOf(3, 5, "typical for Speed Post (rest of India)");
  }
  return etaOf(4, 7, "typical for Business Parcel");
}
// Delhivery's expected days for a route (surface "S" or express "E"); null when it does not answer.
async function delhiveryTat(origin, destination, mot) {
  try {
    const r = await delhiveryRequest(`/api/dc/expected_tat?origin_pin=${encodeURIComponent(origin)}&destination_pin=${encodeURIComponent(destination)}&mot=${mot}&pdt=B2C`);
    const n = Number(r?.data?.tat ?? r?.tat ?? r?.data?.expected_tat ?? NaN);
    return Number.isFinite(n) && n > 0 && n < 40 ? Math.round(n) : null;
  } catch { return null; }
}

const reason = (err) => (err.cause ? `${err.message}: ${err.cause.code || err.cause.message}` : err.message);

// Each courier answers on its own: one that is not set up or is down does not hide the others.
async function indiaPost(b, product) {
  const senderPincode = b.sourcePincode || (await getCourierValues("indiapost")).senderPincode;
  if (!/^\d{6}$/.test(senderPincode || "")) return { ok: false, error: "Enter the pickup pincode, or set the sender pincode in Courier Settings → India Post." };
  try {
    const [offices, t] = await Promise.all([
      searchOffices(b.pincode).catch(() => null),
      getTariff({
        product, weight: Math.min(Math.max(b.weightGrams, 1), 35000), sourcePincode: senderPincode, destinationPincode: b.pincode,
        length: b.l || 0, width: b.b || 0, height: b.h || 0,
      }),
    ]);
    return {
      ok: true, serviceable: offices ? offices.length > 0 : true, freight: t.final_amount ?? null,
      detail: `base ₹${t.base_tariff}, tax ₹${t.total_tax}${typeof t.vas_charges === "number" ? `, extras ₹${t.vas_charges}` : ""} · chargeable ${t.chargeable_weight} g · ${t.delivery_type || ""}`.trim(),
      ...indiaPostEta(t.delivery_type, product),
    };
  } catch (err) {
    return { ok: false, error: reason(err) };
  }
}

async function delhiveryB2C(b, mode = "S") {
  try {
    const config = await getDelhiveryConfig();
    const pin = await delhiveryRequest(`/c/api/pin-codes/json/?filter_codes=${encodeURIComponent(b.pincode)}`);
    const serviceable = !!pin?.delivery_codes?.[0]?.postal_code;
    if (!serviceable) return { ok: true, serviceable: false, freight: null, detail: "Delhivery does not deliver to this pincode." };
    const origin = b.sourcePincode || config.shipper.pincode;
    if (!origin) return { ok: true, serviceable: true, freight: null, detail: "Enter the pickup pincode (or set the shipper pincode in Courier Settings → Delhivery → B2C) to see the charge." };
    const cod = b.paymentMode === "COD";
    const params = new URLSearchParams({
      md: mode, ss: "Delivered", o_pin: origin, d_pin: b.pincode, cgm: String(b.weightGrams),
      pt: cod ? "COD" : "Pre-paid", ...(cod ? { cod: String(b.codAmount || 0) } : {}),
    });
    const charges = await delhiveryRequest(`/api/kinko/v1/invoice/charges/.json?${params}`);
    const row = Array.isArray(charges) ? charges[0] : charges;
    const total = Number(row?.total_amount ?? row?.charge_DL ?? NaN);
    const tat = await delhiveryTat(origin, b.pincode, mode);
    const days = tat ? etaOf(tat, tat + (mode === "E" ? 1 : 2), "Delhivery's own estimate for this route") : mode === "E" ? etaOf(1, 3, "typical for Delhivery Express") : etaOf(3, 6, "typical for Delhivery Surface");
    return { ok: true, serviceable: true, freight: Number.isFinite(total) ? Math.round(total * 100) / 100 : null, detail: `${mode === "E" ? "Express" : "Surface"}, estimate`, ...days };
  } catch (err) {
    return { ok: false, error: reason(err) };
  }
}

async function delhiveryB2B(b) {
  try {
    const r = await estimateB2BFreight({ ...b, dimensionsCm: b.l > 0 && b.b > 0 && b.h > 0 ? { l: b.l, b: b.b, h: b.h } : undefined });
    return {
      ok: true, serviceable: r.freight != null ? true : null, freight: r.freight,
      detail: r.assumedDimensions ? "Box size assumed 10×10×10 cm (none entered)" : "Estimate for the boxes entered",
      ...etaOf(3, 7, "typical for Delhivery freight (depends on the lane)"),
    };
  } catch (err) {
    return { ok: false, error: reason(err) };
  }
}


/** The quote of ONE option ("delhivery_b2c", "delhivery_b2c_express", "indiapost_sp", "indiapost_bp"), same figures as quoteAll. */
export async function quoteService(id, b) {
  if (id === "indiapost_sp") return indiaPost(b, "SP");
  if (id === "indiapost_bp") return indiaPost(b, "BP");
  if (id === "delhivery_b2c_express") return delhiveryB2C(b, "E");
  if (id === "delhivery_b2b") return delhiveryB2B(b);
  return delhiveryB2C(b, "S");
}
export const QUOTE_LABELS = { indiapost_sp: "India Post · Speed Post", indiapost_bp: "India Post · Business Parcel", delhivery_b2c_express: "Delhivery · B2C Express", delhivery_b2c: "Delhivery · B2C Surface", delhivery_b2b: "Delhivery · B2B (freight)" };

/** b: { pincode, sourcePincode?, weightGrams, boxCount?, l?, b?, h?, paymentMode, codAmount, invoiceAmount } -> the list of options */
export async function quoteAll(b) {
  const [speedPost, businessParcel, b2cExpress, b2cSurface, b2b] = await Promise.all([indiaPost(b, "SP"), indiaPost(b, "BP"), delhiveryB2C(b, "E"), delhiveryB2C(b, "S"), delhiveryB2B(b)]);
  return [
    { id: "indiapost_sp", label: "India Post · Speed Post", ...speedPost },
    { id: "indiapost_bp", label: "India Post · Business Parcel", ...businessParcel },
    { id: "delhivery_b2c_express", label: "Delhivery · B2C Express", ...b2cExpress },
    { id: "delhivery_b2c", label: "Delhivery · B2C Surface", ...b2cSurface },
    { id: "delhivery_b2b", label: "Delhivery · B2B (freight)", ...b2b },
  ];
}
