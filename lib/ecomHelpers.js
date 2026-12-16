import { mysqlPool } from "./db";
import { ApiError, requireAuth, isSuperUser } from "./auth";
import { normalizeRole } from "./helpers";
import { EcomInputError } from "./ecom/stockOut";

// Shared by the E-commerce SKU routes: a SKU may only be linked to an Item
// Master variant that belongs to the same company and is not deleted.
export async function assertVariantInCompany(itemVariantId, companyGuid) {
  const [rows] = await mysqlPool.query(
    "SELECT itemVariantId FROM inventoryitemvariant WHERE itemVariantId = ? AND companyGuid = ? AND isDeleted = 0",
    [itemVariantId, companyGuid]
  );
  if (!rows.length) throw new ApiError(400, "The selected Item Master variant was not found.");
}

// Some e-commerce lists (orders, SKU options, item search) serve more than one screen, so either
// permission is enough. Admin always passes, like requirePermission.
export function requireAnyPermission(user, permissions, message = "You do not have permission to view this data.") {
  requireAuth(user);
  if (isSuperUser(normalizeRole(user.role))) return;
  if (permissions.some((p) => user.permissions?.includes(p))) return;
  throw new ApiError(403, message);
}

// An order is deleted from several screens (Shipments, Stock Out, Pick List, Scan, Timeline), so the delete
// permission of any of them is enough. Admin always passes.
export const ORDER_DELETE_KEYS = ["ecomShipments", "ecomStockOut", "ecomPickList", "ecomScan"];
export function authorizeOrderDelete(user, message = "You do not have permission to delete e-commerce orders.") {
  requireAuth(user);
  if (isSuperUser(normalizeRole(user.role))) return;
  if (ORDER_DELETE_KEYS.some((k) => user[`allow_delete_${k}`])) return;
  throw new ApiError(403, message);
}

// The e-commerce services throw EcomInputError for problems the user can fix (wrong state, bad input);
// this turns them into the matching HTTP error and lets anything else surface as a 500.
export async function mapEcomErrors(fn) {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof EcomInputError) throw new ApiError(err.status, err.message);
    throw err;
  }
}
