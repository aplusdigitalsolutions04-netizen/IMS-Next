import { AsyncLocalStorage } from "node:async_hooks";

// Which courier account the current request works with. Set once per request (lib/apiResponse.js reads the
// X-Courier-Account header; lib/auth.js adds the company), so the courier code does not need an account passed
// through every function. Cached per-request settings live here too, so two requests with different accounts
// never see each other's values.
const store = new AsyncLocalStorage();

export const runWithCourierContext = (accountGuid, fn) => store.run({ accountGuid: accountGuid || null, companyGuid: null, ipSettings: null }, fn);
export const courierContext = () => store.getStore() || null;
export function setCourierCompany(companyGuid) {
  const s = store.getStore();
  if (s && companyGuid && !s.companyGuid) s.companyGuid = companyGuid;
}
/** Runs fn as a given company + account outside a web request (background sync). */
export const runAsCourierAccount = (companyGuid, accountGuid, fn) =>
  store.run({ accountGuid: accountGuid || null, companyGuid: companyGuid || null, ipSettings: null }, fn);
/** Switch this request to a given account (e.g. the one a shipment was booked with). */
export function setCourierAccount(accountGuid) {
  const s = store.getStore();
  if (s && accountGuid) s.accountGuid = accountGuid;
}
