import { mysqlPool } from "@/lib/db";

// The seller's own phone numbers (taken from the contracts' "Seller Contact"). A message from such a number is our own side, not a buyer,
// and a number like that is never a buyer to send dispatch details to - even if an old order carries it as its contact number.
const g = globalThis;
const CACHE = g.__waOwnNumbers || (g.__waOwnNumbers = { at: 0, set: new Set() });
const last10 = (n) => String(n).replace(/\D/g, "").slice(-10);

export async function ownNumbers() {
  if (Date.now() - CACHE.at < 10 * 60 * 1000) return CACHE.set;
  try {
    const [rows] = await mysqlPool.query("SELECT DISTINCT sellerContact FROM contracts WHERE sellerContact IS NOT NULL AND sellerContact <> ''");
    const set = new Set();
    for (const r of rows) for (const n of String(r.sellerContact).split(",")) { const d = last10(n); if (d.length === 10) set.add(d); }
    CACHE.set = set; CACHE.at = Date.now();
  } catch { /* keep the old list */ }
  return CACHE.set;
}
export const isOwnNumber = async (phone) => (await ownNumbers()).has(last10(phone));
