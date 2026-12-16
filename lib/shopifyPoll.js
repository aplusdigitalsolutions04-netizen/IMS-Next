import { mysqlPool } from "./db";
import { ensureShopifyTables } from "./shopifyMigration";
import { shopify } from "./shopifyFulfil";
import { ingestOrder, normalizeOrder } from "./shopify";
import { getShopifyFirms } from "./shopifyFirms";
import { createNotification } from "./notifications";

// Auto fetch: every few minutes IMS asks Shopify for the orders that are new or CHANGED since the last look (updated_at_min), so nobody has to press
// a button and nothing is missed if a webhook did not arrive. A new order lands in New; a change to an order IMS already has (address, mobile,
// cancellation) is applied by ingestOrder like a webhook would. Needs the store's Admin API access (Connect with Shopify / Client ID + secret).
const PAGE = 250;
const MAX_PAGES = 4;
const OVERLAP_MS = 3 * 60 * 1000; // looks a little before the last time, so an order changed at that very moment is not skipped

/** options: { companyGuid } only that company; { sinceDays } look back that many days instead of from the last time (the "Check Shopify for changes" button). */
export async function runShopifyPoll({ companyGuid, sinceDays } = {}) {
  await ensureShopifyTables();
  const firms = new Set((await getShopifyFirms()).map((f) => String(f.guid)));
  const [stores] = await mysqlPool.query("SELECT * FROM shopify_stores WHERE isActive = 1");
  const total = { stores: 0, created: 0, updated: 0 };
  for (const store of stores) {
    if (!firms.has(String(store.companyGuid)) || (companyGuid && String(store.companyGuid) !== String(companyGuid))) continue;
    if (!(store.accessToken || (store.clientId && store.clientSecret))) {
      await mysqlPool.query("UPDATE shopify_stores SET lastPollAt = NOW(), pollError = ? WHERE guid = ?", ["No Shopify Admin API access, so IMS cannot fetch orders by itself. On the Shopify Stores page use Connect with Shopify (or Client ID + secret).", store.guid]);
      continue;
    }
    total.stores += 1;
    const started = new Date();
    const since = sinceDays ? new Date(Date.now() - Math.min(Math.max(Number(sinceDays) || 1, 1), 60) * 24 * 3600 * 1000) : store.lastSyncAt ? new Date(new Date(store.lastSyncAt).getTime() - OVERLAP_MS) : new Date(Date.now() - 24 * 3600 * 1000);
    let created = 0; let updated = 0; let ok = true; let pollError = null;
    try {
      let sinceId = 0;
      for (let page = 0; page < MAX_PAGES; page++) {
        const q = new URLSearchParams({ limit: String(PAGE), since_id: String(sinceId), status: "any", updated_at_min: since.toISOString() });
        const json = await shopify(store, `/orders.json?${q.toString()}`);
        const list = Array.isArray(json?.orders) ? json.orders : [];
        if (!list.length) break;
        const [have] = await mysqlPool.query("SELECT shopifyOrderId FROM shopify_orders WHERE storeGuid = ? AND shopifyOrderId IN (?)", [store.guid, list.map((o) => String(o.id))]);
        const haveSet = new Set(have.map((r) => String(r.shopifyOrderId)));
        const newCount = list.filter((o) => !haveSet.has(String(o.id)) && !o.cancelled_at).length;
        for (const raw of list) {
          sinceId = Math.max(sinceId, Number(raw.id) || 0);
          const known = haveSet.has(String(raw.id));
          if (!known && raw.cancelled_at) continue; // a cancelled order IMS never had is not brought in (one Shopify already shipped is: the stock out is still to be done)
          try {
            const o = normalizeOrder(raw, { shopDomain: store.shopDomain, topic: known ? "orders/updated" : "orders/create" });
            const out = await ingestOrder(store, o, { silent: !known && newCount > 5 });
            if (out.result === "created") created += 1; else if (out.result === "updated" || out.result === "cancelled") updated += 1;
          } catch (err) { console.error("[shopify-poll] order failed:", raw.id, err.message); }
        }
        if (list.length < PAGE) break;
      }
    } catch (err) { ok = false; pollError = String(err.message || err).slice(0, 480); console.error("[shopify-poll] store failed:", store.shopDomain, err.message); }
    if (ok && !sinceDays) await mysqlPool.query("UPDATE shopify_stores SET lastSyncAt = ?, lastPollAt = NOW(), pollError = NULL WHERE guid = ?", [started, store.guid]);
    else if (!ok) await mysqlPool.query("UPDATE shopify_stores SET lastPollAt = NOW(), pollError = ? WHERE guid = ?", [pollError, store.guid]);
    else await mysqlPool.query("UPDATE shopify_stores SET lastPollAt = NOW() WHERE guid = ?", [store.guid]);
    if (created > 5) {
      await createNotification(mysqlPool, { targetEditFlag: "allow_create_order", companyGuid: store.companyGuid, link: "/shopifyOrders", type: "info", priority: "medium", title: "Shopify orders fetched", message: `${created} new Shopify orders were fetched automatically.` }).catch(() => {});
    }
    total.created += created; total.updated += updated;
  }
  return total;
}
