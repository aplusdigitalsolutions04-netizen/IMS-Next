import { mysqlPool } from "@/lib/db";
import { ApiError } from "@/lib/auth";
import { ensureChallanSchema } from "@/lib/challanMigration";
import { readUploadedFileBuffer } from "@/lib/upload";

export const DEFAULT_DECLARATION = "We Declare that this challan shows the actual quantity of the\nGoods described and that all particulars are true and correct.";
export const DEFAULT_TERMS = "1. Goods once sold will not be taken back.\n2. Interest @ 36% p.a. will be charged if the payment\nIs not made with in the stipulated time.\n3. Subject to '{jurisdiction}' Jurisdiction only.";

const panFromGstin = (g) => (/^\d{2}[A-Z]{5}\d{4}[A-Z]/i.test(String(g || "")) ? String(g).slice(2, 12).toUpperCase() : "");
const pincodeOf = (addr) => (String(addr || "").match(/\b\d{6}\b/g) || []).pop() || "";

// The company's logo (Company Master) as a data URL, so the printed page / PDF needs no network or login to show it.
export async function companyLogoDataUrl(companyGuid) {
  try {
    // ONLY the logo uploaded for challans (Company Master > Challan details) - the general company logo is separate
    const [[c]] = await mysqlPool.query("SELECT challanLogoFilename FROM companies WHERE guid = ?", [companyGuid]);
    const file = c?.challanLogoFilename;
    if (!file) return null;
    const buf = await readUploadedFileBuffer(file);
    if (!buf) return null;
    const ext = String(file).split(".").pop().toLowerCase();
    const mime = ext === "jpg" || ext === "jpeg" ? "image/jpeg" : ext === "webp" ? "image/webp" : "image/png";
    return `data:${mime};base64,${buf.toString("base64")}`;
  } catch {
    return null;
  }
}

// Letterhead of a company, from Company Master — this is each company's "challan template".
export function companyLetterhead(co) {
  const jurisdiction = co.jurisdiction || "";
  // no state set -> drop the "Subject to '{jurisdiction}' Jurisdiction only" line instead of printing an empty one
  const terms = (co.challanTerms || DEFAULT_TERMS)
    .split("\n")
    .filter((line) => jurisdiction || !line.includes("{jurisdiction}"))
    .join("\n")
    .replace(/\{jurisdiction\}/g, jurisdiction);
  return {
    name: co.name || "",
    gstin: co.gstNumber || "",
    pan: co.panNumber || panFromGstin(co.gstNumber),
    address: co.address || "",
    phone: co.phone || "",
    email: co.email || "",
    bankDetails: co.bankDetails || "",
    terms,
    declaration: co.challanDeclaration || DEFAULT_DECLARATION,
    jurisdiction,
  };
}

// Builds a fresh challan `data` object from the order + the company's Company Master profile.
// `keep` carries over the number/date (and hand-edited Vehicle/Station) when a saved challan is regenerated.
export async function buildChallanDraft(orderGuid, companyGuid, keep = {}) {
  await ensureChallanSchema();
  const [[co]] = await mysqlPool.query("SELECT * FROM companies WHERE guid = ?", [companyGuid]);
  if (!co) throw new ApiError(404, "Company not found.");

  const [[o]] = await mysqlPool.query(
    `SELECT guid, orderid, platform, customerName, consigneeName, shippingAddress, address, buyerAddress, buyerEmail, consigneeEmail,
            contactNumber, gstNumber, ewayBillNumber, dispatchDate, orderDate, vehicleNo, station
     FROM orders WHERE guid = ? AND companyGuid = ? LIMIT 1`,
    [orderGuid, companyGuid]
  );
  if (!o) throw new ApiError(404, "Order not found.");

  let courier = "";
  try {
    const [[ol]] = await mysqlPool.query("SELECT courierPartner FROM order_logistics WHERE orderGuid = ? AND companyGuid = ? LIMIT 1", [orderGuid, companyGuid]);
    courier = ol?.courierPartner || "";
  } catch {}

  const [rows] = await mysqlPool.query(
    `SELECT oi.sellingPrice, oi.quantity, s.serialNumber AS serialValue,
            v.variantName, i.hsnCode, b.brandName
     FROM order_items oi
     LEFT JOIN inventorystockinserial s ON oi.serialNumberGuid = s.guid
     LEFT JOIN inventoryitemvariant v ON v.itemVariantId = COALESCE(s.itemVariantId, oi.itemVariantId)
     LEFT JOIN inventoryitemmaster i ON v.itemId = i.itemId
     LEFT JOIN inventorybrandmaster b ON i.brandId = b.brandId
     WHERE oi.orderGuid = ? AND oi.companyGuid = ?
     ORDER BY oi.guid ASC`,
    [orderGuid, companyGuid]
  );

  // One line per model + price: serialized units of the same model collapse into a single line listing their serials.
  const lines = new Map();
  for (const r of rows) {
    const brandInName = r.brandName && String(r.variantName || "").toLowerCase().startsWith(String(r.brandName).toLowerCase());
    const name = [brandInName ? null : r.brandName, r.variantName].filter(Boolean).join(" ") || "Item";
    const rate = Number(r.sellingPrice) || 0;
    const key = `${name}|${rate}|${r.hsnCode || ""}`;
    const l = lines.get(key) || { name, hsn: r.hsnCode || "", rate, qty: 0, serials: [] };
    l.qty += Number(r.quantity) || 1;
    if (r.serialValue) l.serials.push(r.serialValue);
    lines.set(key, l);
  }
  const defaultRate = co.defaultGstRate != null ? Number(co.defaultGstRate) : 18;
  const items = [...lines.values()].map((l) => ({
    desc: l.serials.length ? `${l.name}\nSerial No.: ${l.serials.join(", ")}` : l.name,
    hsn: l.hsn,
    qty: l.qty,
    unit: "",
    rate: l.rate,
    taxRate: defaultRate,
  }));

  const shipName = o.consigneeName || o.customerName || "";
  const shipAddr = o.shippingAddress || o.address || o.buyerAddress || "";
  const email = o.buyerEmail || o.consigneeEmail || "";
  const gstin = o.gstNumber || "";
  const mobile = o.contactNumber || "";

  const shipParty = { name: shipName, address: shipAddr, pan: panFromGstin(gstin), email: o.consigneeEmail || email, mobile, pincode: pincodeOf(shipAddr), gstin };

  return {
    company: companyLetterhead(co),
    challanNo: keep.challanNo || "",
    date: keep.date || new Date().toISOString().slice(0, 10),
    vehicleNo: keep.vehicleNo ?? o.vehicleNo ?? "",
    station: keep.station ?? o.station ?? "",
    transport: courier,
    ewayBillNo: o.ewayBillNumber || "",
    // Billed to = same party as Shipped to (the order's customerName is the GeM bid/order id, not a party name)
    orderTo: { ...shipParty },
    shippedTo: shipParty,
    items,
    priceIncludesTax: true,
    orderRef: o.orderid || "",
    orderDate: o.orderDate ? new Date(o.orderDate).toISOString().slice(0, 10) : "",
  };
}
