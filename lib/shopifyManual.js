import { randomUUID } from "crypto";
import { mysqlPool } from "./db";
import { ApiError } from "./auth";
import { ensureShopifyTables } from "./shopifyMigration";
import { matchKeyOf, acceptShopifyOrder } from "./shopifyAccept";
import { broadcastRealtimeEvent } from "./realtimeEvents";

// An order typed in by hand inside the Shopify module (a phone / WhatsApp / walk-in order that never came from Shopify).
// It lives in the same inbox and goes through the same steps (accept, stock out, shipment), but nothing is ever sent to Shopify for it:
// its id starts with "M-", which the code that talks to Shopify checks.
export const isManualOrder = (o) => String(o?.shopifyOrderId || "").startsWith("M-");

const clean = (v, n) => String(v ?? "").trim().slice(0, n);

/** body: { storeGuid?, orderNumber?, customerName, phone, email?, paymentMethod: "cod"|"prepaid", shipping: { name?, address1, address2?, city, state, pincode },
 *          note?, items: [{ title, sku?, quantity, price, itemVariantId? }], acceptNow? } */
export async function createManualOrder(user, body) {
  await ensureShopifyTables();
  const [stores] = await mysqlPool.query("SELECT guid, storeName, shopDomain FROM shopify_stores WHERE companyGuid = ? AND isActive = 1 ORDER BY createdAt", [user.companyId]);
  if (!stores.length) throw new ApiError(400, "Add a Shopify store for this company first (Shopify menu > Shopify Stores). Manual orders are kept under a store.");
  const store = body.storeGuid ? stores.find((s) => s.guid === String(body.storeGuid)) : stores[0];
  if (!store) throw new ApiError(400, "Choose one of this company's Shopify stores.");

  const customerName = clean(body.customerName, 255);
  const phone = clean(body.phone, 40);
  const email = clean(body.email, 255);
  const sh = body.shipping || {};
  const ship = { name: clean(sh.name, 255) || customerName, address1: clean(sh.address1, 255), address2: clean(sh.address2, 255), city: clean(sh.city, 100), state: clean(sh.state, 100), pincode: clean(sh.pincode, 10), phone, country: "India" };
  if (!customerName) throw new ApiError(400, "Enter the customer name.");
  if (!/^\+?[0-9][0-9 \-]{7,18}$/.test(phone)) throw new ApiError(400, "Enter a valid mobile number.");
  if (!ship.address1 || !ship.city || !ship.state) throw new ApiError(400, "Enter the address, city and state.");
  if (!/^\d{6}$/.test(ship.pincode)) throw new ApiError(400, "The pincode must be 6 digits.");
  const paymentMethod = String(body.paymentMethod || "").toLowerCase() === "cod" ? "cod" : "prepaid";

  const rawItems = Array.isArray(body.items) ? body.items : [];
  if (!rawItems.length) throw new ApiError(400, "Add at least one item.");
  const items = rawItems.map((i, n) => {
    const qty = Number(i.quantity); const price = Number(i.price);
    const title = clean(i.title, 512);
    if (!title) throw new ApiError(400, `Item ${n + 1}: enter the product name.`);
    if (!Number.isInteger(qty) || qty < 1 || qty > 100000) throw new ApiError(400, `Item ${n + 1}: the quantity must be a whole number of at least 1.`);
    if (!Number.isFinite(price) || price < 0) throw new ApiError(400, `Item ${n + 1}: enter the price.`);
    return { sku: clean(i.sku, 128) || null, title, quantity: qty, price, variantId: null, gstRate: null, itemVariantId: i.itemVariantId ? String(i.itemVariantId) : null };
  });
  if (body.acceptNow && items.some((i) => !i.itemVariantId)) throw new ApiError(400, "To accept it straight away, link every item to an Item Master item.");
  const total = Math.round(items.reduce((a, i) => a + i.quantity * i.price, 0) * 100) / 100;

  // the order number: typed, or the next #M1, #M2 ... of this company
  let orderNumber = clean(body.orderNumber, 40).replace(/^#?/, "#");
  if (orderNumber === "#") {
    const [rows] = await mysqlPool.query("SELECT orderNumber FROM shopify_orders WHERE companyGuid = ? AND shopifyOrderId LIKE 'M-%'", [user.companyId]);
    const max = rows.reduce((m, r) => Math.max(m, Number(String(r.orderNumber || "").replace(/\D/g, "")) || 0), 0);
    orderNumber = `#M${max + 1}`;
  }
  const [dup] = await mysqlPool.query("SELECT guid FROM shopify_orders WHERE companyGuid = ? AND orderNumber = ? LIMIT 1", [user.companyId, orderNumber]);
  if (dup.length) throw new ApiError(409, `An order ${orderNumber} already exists.`);

  const guid = randomUUID();
  const actor = user.username || user.fullName || null;
  const stored = items.map(({ itemVariantId, ...rest }) => rest); // eslint-disable-line no-unused-vars
  await mysqlPool.query(
    `INSERT INTO shopify_orders (guid, companyGuid, storeGuid, shopifyOrderId, orderNumber, status, financialStatus, paymentMethod, totalPrice, currency, customerName, customerPhone,
       customerEmail, shippingAddress, billingAddress, items, remarks, remarksBy, shopifyCreatedAt, actedBy)
     VALUES (?,?,?,?,?, 'New', ?,?,?, 'INR', ?,?,?,?,?,?,?,?, NOW(), ?)`,
    [guid, user.companyId, store.guid, `M-${Date.now()}-${guid.slice(0, 6)}`, orderNumber, paymentMethod === "cod" ? "pending" : "paid", paymentMethod, total, customerName, phone, email || null,
      JSON.stringify(ship), JSON.stringify(ship), JSON.stringify(stored), clean(body.note, 2000) || null, clean(body.note, 2000) ? actor : null, actor]
  );
  // the products chosen now are remembered, so Accept finds them already linked
  const mappings = [];
  for (const i of items) {
    if (!i.itemVariantId) continue;
    const matchKey = matchKeyOf(i);
    mappings.push({ matchKey, itemVariantId: i.itemVariantId });
    await mysqlPool.query(
      `INSERT INTO shopify_sku_map (guid, companyGuid, matchKey, sample, itemVariantId, createdBy) VALUES (?,?,?,?,?,?)
       ON DUPLICATE KEY UPDATE itemVariantId = VALUES(itemVariantId), sample = VALUES(sample)`,
      [randomUUID(), user.companyId, matchKey, i.title.slice(0, 512), i.itemVariantId, actor]
    );
  }
  let accepted = false;
  if (body.acceptNow) { await acceptShopifyOrder(user, guid, mappings, {}); accepted = true; }
  broadcastRealtimeEvent(user.companyId, "orders");
  return { guid, orderNumber, accepted };
}
