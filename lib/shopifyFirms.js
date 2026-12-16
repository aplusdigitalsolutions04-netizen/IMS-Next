import { mysqlPool } from "./db";
import { ApiError } from "./auth";
import { getSetting, putSetting } from "./appSettings";
import { ensureShopifyTables } from "./shopifyMigration";

// Shopify is switched on per company (Company Master > Edit company > Features), like Quotations: the Shopify menu shows only inside the
// companies that have it, and the Shopify pages / APIs answer only for them. Until an Admin has used the switch once, the companies that
// already have a Shopify store count as ON, so nothing disappears from a company that is already using it.
export const SHOPIFY_FIRMS_KEY = "shopify_company_guids";

async function enabledGuids() {
  const raw = await getSetting(SHOPIFY_FIRMS_KEY, "");
  if (raw) { try { const arr = JSON.parse(raw); if (Array.isArray(arr)) return arr.map(String); } catch { /* fall through */ } }
  await ensureShopifyTables();
  const [rows] = await mysqlPool.query("SELECT DISTINCT companyGuid FROM shopify_stores");
  return rows.map((r) => String(r.companyGuid));
}

/** [{ guid, name }] of the companies that have Shopify on */
export async function getShopifyFirms() {
  const guids = await enabledGuids();
  if (!guids.length) return [];
  const [rows] = await mysqlPool.query("SELECT guid, name FROM companies WHERE guid IN (?) ORDER BY name", [guids]);
  return rows.map((r) => ({ guid: r.guid, name: r.name }));
}

export async function setShopifyEnabled(companyGuid, enabled, by) {
  const [[co]] = await mysqlPool.query("SELECT guid FROM companies WHERE guid = ? LIMIT 1", [companyGuid]);
  if (!co) throw new ApiError(400, "Company not found.");
  const set = new Set(await enabledGuids());
  if (enabled) set.add(String(companyGuid)); else set.delete(String(companyGuid));
  await putSetting(SHOPIFY_FIRMS_KEY, JSON.stringify([...set]), { label: "Companies that use Shopify", by });
}

/** What the goods cost (and so the profit) is shown only to people who may see money: the Admin, Billing and Reports. */
export const canSeeShopifyProfit = (user) => String(user?.role || "").toLowerCase() === "admin" || !!user?.permissions?.includes("billing") || !!user?.permissions?.includes("reports");

/** The user's active company must have Shopify switched on. */
export async function requireShopifyFirm(user) {
  const firms = await getShopifyFirms();
  if (!firms.some((f) => String(f.guid) === String(user.companyId))) {
    throw new ApiError(403, "Shopify is not switched on for this company. An Admin can switch it on in Company Master > Edit company > Features.");
  }
}
