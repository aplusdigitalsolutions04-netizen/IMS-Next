import { randomUUID } from "crypto";
import { mysqlPool } from "./db";
import { ApiError } from "./auth";
import { createNotification } from "./notifications";
import { broadcastRealtimeEvent } from "./realtimeEvents";
import { ensureShopifyTables } from "./shopifyMigration";

const parse = (v) => { if (!v) return null; if (typeof v === "object") return v; try { return JSON.parse(v); } catch { return null; } };
const PLATFORM = "Shopify";

// A product is recognised by its SKU, or by its title when the Shopify product has no SKU.
export const matchKeyOf = (item) => {
  const sku = String(item?.sku || "").trim().toLowerCase();
  if (sku) return `sku:${sku}`.slice(0, 255);
  return `title:${String(item?.title || "").trim().toLowerCase().replace(/\s+/g, " ")}`.slice(0, 255);
};

// The order's lines, each with the Item Master variant it is already linked to (or null = needs mapping).
export async function loadOrderWithMapping(guid, companyGuid) {
  await ensureShopifyTables();
  const [[order]] = await mysqlPool.query(
    "SELECT o.*, s.shopDomain, s.storeName FROM shopify_orders o LEFT JOIN shopify_stores s ON s.guid = o.storeGuid WHERE o.guid = ? AND o.companyGuid = ?",
    [guid, companyGuid]
  );
  if (!order) throw new ApiError(404, "Order not found.");
  const items = parse(order.items) || [];
  const keys = [...new Set(items.map(matchKeyOf))];
  const mapped = new Map();
  if (keys.length) {
    const [rows] = await mysqlPool.query(
      `SELECT m.matchKey, m.itemVariantId, v.variantName, i.itemName
       FROM shopify_sku_map m
       LEFT JOIN inventoryitemvariant v ON v.itemVariantId = m.itemVariantId AND v.isDeleted = 0
       LEFT JOIN inventoryitemmaster i ON i.itemId = v.itemId AND i.companyGuid = v.companyGuid
       WHERE m.companyGuid = ? AND m.matchKey IN (?)`,
      [companyGuid, keys]
    );
    for (const r of rows) if (r.variantName) mapped.set(r.matchKey, r);
  }
  const lines = items.map((it) => {
    const key = matchKeyOf(it);
    const m = mapped.get(key);
    return { ...it, matchKey: key, itemVariantId: m?.itemVariantId || null, mappedName: m ? `${m.itemName} — ${m.variantName}` : null };
  });
  return { ...order, items: lines };
}

async function ensurePlatform(conn) {
  const [[row]] = await conn.query("SELECT guid FROM selling_platforms WHERE LOWER(name) = LOWER(?)", [PLATFORM]);
  if (row) return;
  const [[{ maxSort }]] = await conn.query("SELECT COALESCE(MAX(sortOrder), 0) AS maxSort FROM selling_platforms");
  await conn.query(
    "INSERT INTO selling_platforms (guid, name, colorTheme, sortOrder, isActive, isSystem, itemTypeMode) VALUES (?, ?, 'emerald', ?, 1, 0, 'serialized')",
    [randomUUID(), PLATFORM, maxSort + 1]
  ).catch(async () => {
    // the colour theme list differs between installs: retry with a plain default
    await conn.query("INSERT INTO selling_platforms (guid, name, sortOrder, isActive, isSystem, itemTypeMode) VALUES (?, ?, ?, 1, 0, 'serialized')", [randomUUID(), PLATFORM, maxSort + 1]);
  });
}

const addressText = (a) => (a ? [a.name, a.address1, a.address2, a.city, a.state, a.pincode, a.phone].filter(Boolean).join(", ") : null);

// Accept: link every line to an Item Master variant (remembered for next time) and make a Draft order for the store's company.
// mappings = [{ matchKey, itemVariantId }] for the lines that were not linked yet (or are being changed).
export async function acceptShopifyOrder(user, guid, mappings = [], qtys = {}) {
  const order = await loadOrderWithMapping(guid, user.companyId);
  if (order.status !== "New") throw new ApiError(400, `Only a New order can be accepted (this one is ${order.status}).`);
  const actor = user.username || user.fullName || "System";

  const chosen = new Map();
  for (const m of mappings || []) if (m?.matchKey && m?.itemVariantId) chosen.set(m.matchKey, m.itemVariantId);
  const finalVariant = (line) => chosen.get(line.matchKey) || line.itemVariantId;
  // The quantity can be changed here (by line number); it only changes the IMS order, Shopify keeps what the customer ordered.
  const qtyOf = (line, idx) => {
    const v = qtys && qtys[idx] !== undefined && qtys[idx] !== null && qtys[idx] !== "" ? Number(qtys[idx]) : Number(line.quantity) || 1;
    if (!Number.isInteger(v) || v < 1 || v > 100000) throw new ApiError(400, `Quantity of "${line.title || line.sku || "item"}" must be a whole number of at least 1.`);
    return v;
  };

  const missing = order.items.filter((l) => !finalVariant(l)).map((l) => l.title || l.sku || "Unnamed item");
  if (missing.length) throw new ApiError(400, `Link these products to an Item Master item first: ${missing.join(", ")}`);

  const ids = [...new Set(order.items.map(finalVariant))];
  const [valid] = await mysqlPool.query("SELECT itemVariantId FROM inventoryitemvariant WHERE companyGuid = ? AND isDeleted = 0 AND itemVariantId IN (?)", [user.companyId, ids]);
  const ok = new Set(valid.map((v) => v.itemVariantId));
  if (ids.some((id) => !ok.has(id))) throw new ApiError(400, "One of the chosen items does not exist in this company's Item Master.");

  // The order stays inside the Shopify module: no IMS Draft order is made. What to send (the linked item and the quantity) is kept on the
  // Shopify order itself; Stock Out and the shipment are done from the same screen.
  const [variants] = await mysqlPool.query(
    `SELECT v.itemVariantId, v.variantName, i.itemName, i.isTrackable FROM inventoryitemvariant v
     JOIN inventoryitemmaster i ON i.itemId = v.itemId AND i.companyGuid = v.companyGuid WHERE v.itemVariantId IN (?)`, [ids]);
  const vInfo = new Map(variants.map((v) => [v.itemVariantId, v]));
  const imsLines = order.items.map((l, idx) => {
    const variant = finalVariant(l);
    const v = vInfo.get(variant);
    return {
      idx, title: l.title || null, sku: l.sku || null, quantity: qtyOf(l, idx), shopifyQuantity: Number(l.quantity) || 1, price: Number(l.price) || 0,
      itemVariantId: variant, itemName: v?.itemName || "", variantName: v?.variantName || "", isSerialized: !!v?.isTrackable,
    };
  });

  const conn = await mysqlPool.getConnection();
  try {
    await conn.beginTransaction();
    for (const l of order.items) {
      await conn.query(
        `INSERT INTO shopify_sku_map (guid, companyGuid, matchKey, sample, itemVariantId, createdBy) VALUES (?,?,?,?,?,?)
         ON DUPLICATE KEY UPDATE itemVariantId = VALUES(itemVariantId), sample = VALUES(sample)`,
        [randomUUID(), user.companyId, l.matchKey, String(l.title || l.sku || "").slice(0, 512), finalVariant(l), actor]
      );
    }
    const [res] = await conn.query(
      "UPDATE shopify_orders SET status = 'Accepted', imsLines = ?, actedBy = ?, actedAt = NOW() WHERE guid = ? AND status = 'New'",
      [JSON.stringify(imsLines), actor, guid]
    );
    if (!res.affectedRows) throw new ApiError(409, "This order was already handled by someone else.");
    await conn.commit();
    broadcastRealtimeEvent(user.companyId, "orders");
    try { const { adoptShopifyShipment } = await import("./shopifySync"); await adoptShopifyShipment(guid); } catch (err) { console.error("[shopify] adopt shipment failed:", err.message); }
    return { orderGuid: guid, orderid: String(order.orderNumber || order.shopifyOrderId) };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}
