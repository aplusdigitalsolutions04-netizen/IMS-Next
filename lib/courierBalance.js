import { ApiError } from "@/lib/auth";
import { getCourierValues } from "@/lib/courierSettings";
import { delhiveryB2BRequest, pickDeep } from "@/lib/delhiveryB2B";
import { loadIndiaPostSettings, indiaPostGet, v1Url } from "@/lib/indiaPost";

// Courier account balance + the minimum balance the admin set in Courier Settings.
// The balance API path is a Courier Settings field because the couriers have not given us one yet: empty = nothing is shown and
// nothing is blocked. With a path set, a shipment is refused when the balance is below the minimum. If the balance cannot be read
// (API down, unexpected answer) the shipment is NOT blocked, so a courier hiccup never stops dispatch.
const KEY = /^(balance|available_balance|wallet_balance|credit_balance|available_credit|current_balance|closing_balance|outstanding|outstanding_amount)$/i;
const LABEL = { delhivery_b2b: "Delhivery B2B", indiapost: "India Post" };

async function fetchJson(provider, path) {
  const p = path.startsWith("/") ? path : `/${path}`;
  if (provider === "delhivery_b2b") return delhiveryB2BRequest(p);
  await loadIndiaPostSettings();
  return indiaPostGet(`${v1Url()}${p}`);
}

/** { configured, balance (number|null), minBalance, error } */
export async function getCourierBalance(provider) {
  const v = await getCourierValues(provider);
  const path = String(v.balancePath || "").trim();
  const minBalance = Number(v.minBalance) || 0;
  if (!path) return { configured: false, balance: null, minBalance, error: "" };
  try {
    const result = await fetchJson(provider, path);
    const raw = pickDeep(result, KEY);
    const n = Number(String(raw ?? "").replace(/,/g, ""));
    if (raw == null || !Number.isFinite(n)) return { configured: true, balance: null, minBalance, error: "The courier answered, but no balance could be read from it.", response: result };
    return { configured: true, balance: n, minBalance, error: "" };
  } catch (err) {
    return { configured: true, balance: null, minBalance, error: err.message || "Could not read the balance." };
  }
}

/** Throws when a minimum is set, the balance is readable and it is below the minimum. */
export async function assertBalanceAllowed(provider) {
  const v = await getCourierValues(provider);
  if (!(Number(v.minBalance) > 0) || !String(v.balancePath || "").trim()) return;
  const b = await getCourierBalance(provider);
  if (b.balance != null && b.balance < b.minBalance) {
    throw new ApiError(400, `Shipment NOT created: ${LABEL[provider] || provider} balance is ₹${b.balance.toLocaleString("en-IN")}, below the minimum ₹${b.minBalance.toLocaleString("en-IN")} set in Courier Settings. Recharge the account first.`);
  }
}
