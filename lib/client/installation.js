// What an installation adds to an order's total.
//   installationCharges  the basic charge, entered "per item" (the same value is on every item row of the order)
//   installationExtras   extra material / labour lines { label, amount }, once per order
//   installationIncluded 1 = billed with the order (counts in the total), 0 = billed separately / not charged
// Pure helpers so Billing, Installations and the order screens add it up the same way.

const isTrue = (v) => v === true || v === 1 || ["1", "true", "yes", "Yes"].includes(String(v));

export function parseInstallationExtras(raw) {
  if (Array.isArray(raw)) return raw;
  try {
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

export const extrasTotal = (raw) => parseInstallationExtras(raw).reduce((sum, e) => sum + (Number(e?.amount) || 0), 0);

/**
 * Installation money of a list of order item rows (one order, or several). Returns { charges, extras, total, included }
 * where `total` is what to ADD to the bill: 0 unless the installation is required and marked included.
 */
export function installationBillable(items) {
  const byOrder = new Map();
  for (const item of items || []) {
    const key = item._orderId || item.orderGuid || item.id;
    if (!byOrder.has(key)) byOrder.set(key, []);
    byOrder.get(key).push(item);
  }
  let charges = 0;
  let extras = 0;
  let included = false;
  for (const rows of byOrder.values()) {
    const rep = rows[0];
    if (!isTrue(rep.installationRequired) || !isTrue(rep.installationIncluded)) continue;
    included = true;
    charges += (Number(rep.installationCharges) || 0) * rows.length;
    extras += extrasTotal(rep.installationExtras);
  }
  return { charges, extras, total: charges + extras, included };
}
