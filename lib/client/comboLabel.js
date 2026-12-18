// A combo is stored under the internal item name "SYSTEM_COMBOS"; its real name is its variant name.
// Every API response passes through here so no screen ever shows "SYSTEM_COMBOS" - the combo's own name is shown
// instead, and the row is marked isCombo so a screen can still tell it is a combo.
const INTERNAL = "SYSTEM_COMBOS";
const PAIRS = [["itemName", ["variantName", "variantCode"]], ["sentItemName", ["sentVariantName"]], ["receivedItemName", ["receivedVariantName"]]];

export function relabelCombos(data, depth = 0) {
  if (!data || typeof data !== "object" || depth > 8) return data;
  if (Array.isArray(data)) { for (const x of data) relabelCombos(x, depth + 1); return data; }
  for (const [key, names] of PAIRS) {
    if (data[key] === INTERNAL) {
      const real = names.map((n) => data[n]).find((v) => v && v !== INTERNAL);
      if (real) { data[key] = real; data.isCombo = true; }
    }
  }
  for (const k of Object.keys(data)) if (data[k] && typeof data[k] === "object") relabelCombos(data[k], depth + 1);
  return data;
}
