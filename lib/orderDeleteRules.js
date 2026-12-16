// An order can be deleted only while it is still in Order Processing: before it is sent to Billing, and before any courier
// shipment exists. From "Send for Billing" onwards (Billing, Ready for Pickup, Dispatched ...) it can no longer be deleted.
// Shared by the Order Processing screen (to show the Delete button) and the server (which enforces it).
export const DELETABLE_ORDER_STATUSES = ["Pending", "Order Confirmed", "Order Not Confirmed", "Order On Hold"];
export const isOrderDeletableStatus = (status) => DELETABLE_ORDER_STATUSES.includes(String(status || "").trim());
