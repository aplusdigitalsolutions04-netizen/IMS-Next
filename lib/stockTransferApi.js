import { ApiError, requireAuth, requireCompany, requirePermission, requirePermissionOrEditFlag, requireEditPermission } from "./auth";
import { TransferError } from "./stockTransfer";
import { createNotification } from "./notifications";
import { mysqlPool } from "./db";

export const actorOf = (user) => user.username || user.fullName || "user";

/** Turns the service's TransferError into the matching HTTP error. */
export async function mapTransferErrors(fn) {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof TransferError) throw new ApiError(err.status, err.message);
    throw err;
  }
}

// Whoever handles transfers (Stock Transfer screen) or does the Billing step can read them.
export function authorizeTransferView(user) {
  requireAuth(user);
  requireCompany(user);
  if (user.permissions?.includes("billing")) return;
  requirePermission(user, "stockTransfer", "You do not have permission to view C-S transfers.");
}

/** Create / edit / send / cancel: the Stock Transfer permission of the sending company's user. */
export function authorizeTransferWork(user) {
  requireAuth(user);
  requireCompany(user);
  requirePermission(user, "stockTransfer", "You do not have permission to manage C-S transfers.");
}

/** The Billing step: Billing access of the sending company's user. */
export function authorizeTransferBilling(user) {
  requireAuth(user);
  requireCompany(user);
  requirePermissionOrEditFlag(user, "billing", "allow_edit_billing", "You do not have permission to do the billing of a C-S transfer.");
}

/** Approve / reject: needs the Stock Transfer screen plus the approval permission. */
export function authorizeTransferApproval(user) {
  requireAuth(user);
  requireCompany(user);
  requirePermission(user, "stockTransfer", "You do not have permission to receive C-S transfers.");
  requireEditPermission(user, "allow_approve_stock_transfer");
}

export const companyName = async (guid) => (await mysqlPool.query("SELECT name FROM companies WHERE guid = ?", [guid]))[0][0]?.name || "";

// Best effort; a failed notification never fails the action.
// `link` is the page the notification opens when clicked (a route, as the notification bell expects).
export function notifyCompany({ companyGuid, flag, title, message, link }) {
  return createNotification(mysqlPool, { targetEditFlag: flag, title, message, type: "stock-transfer", priority: "medium", link, companyGuid }).catch(() => {});
}
