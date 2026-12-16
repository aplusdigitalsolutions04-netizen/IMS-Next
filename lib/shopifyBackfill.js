import { mysqlPool } from "./db";
import { ApiError } from "./auth";
import { createNotification } from "./notifications";
import { ensureShopifyTables } from "./shopifyMigration";
import { shopify } from "./shopifyFulfil";
import { ingestOrder, normalizeOrder } from "./shopify";

// "Fetch old orders": pulls orders that are already on Shopify (placed before IMS was connected, or missed while IMS was off) into the
// Shopify inbox as New orders. Uses each store's Admin API token (scope read_orders). Orders already in IMS are never touched, so an order
// that was edited or accepted here stays as it is. Cancelled orders on Shopify are not brought in.
//   scope "unshipped" (default): only open orders that are not shipped yet - what normally still needs work.
//   scope "all": every order of the period, shipped ones too.
const PAGE = 250;
const MAX_PAGES = 6; // 1500 orders per store in one go; "more" tells the person to press the button again

export async function fetchOldShopifyOrders(user, { from, scope = "unshipped" } = {}) {
  await ensureShopifyTables();
  const [stores] = await mysqlPool.query("SELECT * FROM shopify_stores WHERE companyGuid = ? AND isActive = 1", [user.companyId]);
  const withToken = stores.filter((s) => s.accessToken || (s.clientId && s.clientSecret));
  if (!stores.length) throw new ApiError(400, "No Shopify store is set up for this company. Add it on the Shopify Stores page first.");
  if (!withToken.length) throw new ApiError(400, "The store has no Shopify Admin API access, so old orders cannot be fetched. On the Shopify Stores page add the app's Client ID + secret (or an Admin API token) with the read_orders scope.");

  const fromDate = from && /^\d{4}-\d{2}-\d{2}$/.test(String(from)) ? new Date(`${from}T00:00:00+05:30`) : new Date(Date.now() - 30 * 86400000);
  if (Number.isNaN(fromDate.getTime())) throw new ApiError(400, "Choose a valid start date.");
  const unshipped = scope !== "all";

  const total = { created: 0, alreadyThere: 0, cancelledSkipped: 0, failed: 0, more: false, stores: [] };
  for (const store of withToken) {
    const mine = { store: store.storeName || store.shopDomain, created: 0, alreadyThere: 0, cancelledSkipped: 0, failed: 0, error: null };
    let sinceId = 0;
    try {
      for (let page = 0; page < MAX_PAGES; page++) {
        const q = new URLSearchParams({ limit: String(PAGE), since_id: String(sinceId), created_at_min: fromDate.toISOString(), status: unshipped ? "open" : "any" });
        if (unshipped) q.set("fulfillment_status", "unshipped");
        const json = await shopify(store, `/orders.json?${q.toString()}`);
        const list = Array.isArray(json?.orders) ? json.orders : [];
        if (!list.length) break;
        const ids = list.map((o) => String(o.id));
        const [have] = await mysqlPool.query("SELECT shopifyOrderId FROM shopify_orders WHERE storeGuid = ? AND shopifyOrderId IN (?)", [store.guid, ids]);
        const haveSet = new Set(have.map((r) => String(r.shopifyOrderId)));
        for (const raw of list) {
          sinceId = Math.max(sinceId, Number(raw.id) || 0);
          if (haveSet.has(String(raw.id))) { mine.alreadyThere += 1; continue; }
          if (raw.cancelled_at) { mine.cancelledSkipped += 1; continue; }
          try {
            const o = normalizeOrder(raw, { shopDomain: store.shopDomain, topic: "orders/create" });
            const out = await ingestOrder(store, o, { silent: true });
            if (out.result === "created") mine.created += 1; else mine.alreadyThere += 1;
          } catch { mine.failed += 1; }
        }
        if (list.length < PAGE) break;
        if (page === MAX_PAGES - 1) total.more = true;
      }
    } catch (err) {
      mine.error = String(err.message || err).slice(0, 300);
    }
    total.created += mine.created; total.alreadyThere += mine.alreadyThere; total.cancelledSkipped += mine.cancelledSkipped; total.failed += mine.failed;
    total.stores.push(mine);
  }
  if (total.created > 0) {
    await createNotification(mysqlPool, {
      targetEditFlag: "allow_create_order", companyGuid: user.companyId, link: "/shopifyOrders", type: "info", priority: "medium",
      title: "Old Shopify orders fetched", message: `${total.created} old Shopify order${total.created === 1 ? "" : "s"} were brought into the Shopify inbox.`,
    }).catch(() => {});
  }
  return total;
}
