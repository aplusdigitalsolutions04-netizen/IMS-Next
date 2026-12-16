import { mysqlPool } from "@/lib/db";
import { callOpenAIHsn, checkOpenAIKey } from "@/lib/aiParse";

// HSN auto-fill for contract products. GeM PDFs often carry no HSN ("HSN not specified by seller").
// Order of trust, for each product that has no usable HSN:
//   1. "learned"   - people confirmed this product's HSN at least CONFIRMED_ENOUGH times: filled without asking.
//   2. "item"      - the product is in Item Master and that item has an HSN.
//   3. "learned1"  - confirmed once before: filled, shown as "check".
//   4. "ai"        - OpenAI's suggestion from its own knowledge of HSN codes (it cannot browse the web): filled, shown as "check".
// Every contract that is saved confirms the HSN it carries (confirmHsn), so a code that is accepted twice becomes automatic.

export const CONFIRMED_ENOUGH = 2;

export const isValidHsn = (v) => /^\d{4,8}$/.test(String(v || "").replace(/[\s.\-]/g, ""));
export const cleanHsn = (v) => String(v || "").replace(/[\s.\-]/g, "");
export const isInvalidHsn = (v) => !isValidHsn(v);

const alnum = (v) => String(v || "").toLowerCase().replace(/[^a-z0-9]/g, "");
// A product is remembered by its model when it has a real one, otherwise by its name.
const keyOf = (p) => {
  const m = alnum(p?.model);
  return (m.length >= 3 && m.length <= 60 ? m : alnum(p?.productName)).slice(0, 120);
};

let ensured = false;
async function ensureTable() {
  if (ensured) return;
  await mysqlPool.query(`
    CREATE TABLE IF NOT EXISTS hsn_memory (
      memoryKey VARCHAR(120) NOT NULL PRIMARY KEY,
      sampleName VARCHAR(255) NULL,
      hsnCode VARCHAR(12) NOT NULL,
      confirmCount INT NOT NULL DEFAULT 1,
      updatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  ensured = true;
}

// Fills `hsnCode` on products that lack a usable one. Never throws; returns products with hsnSource ("learned" | "item" | "check")
// and hsnNote on the ones it filled.
export async function fillHsn(products, user) {
  if (!Array.isArray(products) || !products.length) return products;
  try {
    await ensureTable();
    const out = products.map((p) => ({ ...p }));
    const need = out.map((p, i) => ({ p, i })).filter(({ p }) => isInvalidHsn(p.hsnCode) && (p.productName || p.model));
    if (!need.length) return out;

    const keys = [...new Set(need.map(({ p }) => keyOf(p)).filter(Boolean))];
    const [mem] = keys.length ? await mysqlPool.query("SELECT memoryKey, hsnCode, confirmCount FROM hsn_memory WHERE memoryKey IN (?)", [keys]) : [[]];
    const memBy = new Map(mem.map((m) => [m.memoryKey, m]));

    let variants = null;
    const loadVariants = async () => {
      if (variants) return variants;
      const [rows] = await mysqlPool.query(
        `SELECT v.variantName, i.hsnCode FROM inventoryitemvariant v JOIN inventoryitemmaster i ON v.itemId = i.itemId
         WHERE v.isDeleted = 0 AND i.isDeleted = 0 AND v.companyGuid = ? AND i.hsnCode IS NOT NULL AND i.hsnCode <> ''`, [user.companyId]
      );
      variants = rows.filter((r) => isValidHsn(r.hsnCode));
      return variants;
    };
    const itemHsn = async (p) => {
      const rows = await loadVariants();
      const name = String(p.productName || "").trim().toLowerCase();
      const exact = rows.find((r) => String(r.variantName || "").trim().toLowerCase() === name);
      if (exact) return cleanHsn(exact.hsnCode);
      const blob = alnum(`${p.model || ""} ${p.productName || ""}`);
      let best = null;
      let bestWords = 0;
      for (const r of rows) {
        const words = String(r.variantName || "").toLowerCase().split(/\s+/).map(alnum).filter(Boolean);
        if (words.length && words.every((w) => blob.includes(w)) && words.length > bestWords) { best = r; bestWords = words.length; }
      }
      return best ? cleanHsn(best.hsnCode) : null;
    };

    const toAsk = [];
    for (const { p, i } of need) {
      const m = memBy.get(keyOf(p));
      if (m && m.confirmCount >= CONFIRMED_ENOUGH) { out[i].hsnCode = m.hsnCode; out[i].hsnSource = "learned"; out[i].hsnNote = `Filled automatically (confirmed ${m.confirmCount} times)`; continue; }
      const fromItem = await itemHsn(p);
      if (fromItem) { out[i].hsnCode = fromItem; out[i].hsnSource = "item"; out[i].hsnNote = "From Item Master"; continue; }
      if (m) { out[i].hsnCode = m.hsnCode; out[i].hsnSource = "check"; out[i].hsnNote = "Confirmed once before - please check"; continue; }
      toAsk.push({ p, i });
    }

    if (toAsk.length && (await checkOpenAIKey())) {
      try {
        const { data } = await callOpenAIHsn(
          toAsk.map(({ p }, n) => ({ index: n, productName: p.productName || "", brand: p.brand || "", model: p.model || "", category: p.categoryQuadrant || "" })),
          { source: "contracts-hsn", user }
        );
        for (const r of data?.items || []) {
          const t = toAsk[Number(r.index)];
          const code = cleanHsn(r.hsn);
          if (t && isValidHsn(code)) { out[t.i].hsnCode = code; out[t.i].hsnSource = "check"; out[t.i].hsnNote = "Suggested by AI - please check"; }
        }
      } catch (err) {
        console.error("[hsn] AI suggestion failed:", err.message);
      }
    }
    return out;
  } catch (err) {
    console.error("[hsn] fill failed:", err.stack || err.message);
    return products;
  }
}

// Called when a contract is saved: each product's HSN counts as confirmed. Same code again = one more confirmation; a different
// code replaces the old one and starts again from one.
export async function confirmHsn(products) {
  try {
    await ensureTable();
    let list = products;
    if (typeof list === "string") list = JSON.parse(list);
    if (!Array.isArray(list)) return;
    for (const p of list) {
      const key = keyOf(p);
      const code = cleanHsn(p?.hsnCode);
      if (!key || !isValidHsn(code)) continue;
      await mysqlPool.query(
        `INSERT INTO hsn_memory (memoryKey, sampleName, hsnCode, confirmCount) VALUES (?,?,?,1)
         ON DUPLICATE KEY UPDATE
           confirmCount = IF(hsnCode = VALUES(hsnCode), confirmCount + 1, 1),
           hsnCode = VALUES(hsnCode), sampleName = VALUES(sampleName)`,
        [key, String(p.productName || p.model || "").slice(0, 250), code]
      );
    }
  } catch (err) {
    console.error("[hsn] confirm failed:", err.message);
  }
}
