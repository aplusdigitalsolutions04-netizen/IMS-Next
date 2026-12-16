import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireCompany, requirePermission, ApiError } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { ensureShopifyTables } from "@/lib/shopifyMigration";
import { loadOrderWithMapping, acceptShopifyOrder } from "@/lib/shopifyAccept";
import { pushTrackingForOrder } from "@/lib/shopifyFulfil";
import { cancelShopifyOrder, updateOrderContact } from "@/lib/shopifyOrderEdit";
import { requireShopifyFirm, canSeeShopifyProfit } from "@/lib/shopifyFirms";
import { syncOrderWithShopify } from "@/lib/shopifySync";
import { setRemarks, markDelivered, setFreight, quoteShipment, stockOutOrder, bookShipment, setManualTracking, cancelShipment, refreshShipments } from "@/lib/shopifyModule";

async function authorize(user) {
  requireCompany(user);
  await requireShopifyFirm(user);
  requirePermission(user, "shopifyOrders", "You do not have permission to handle Shopify orders.");
}

// One order with each line's current Item Master link (null = still to be linked).
export const GET = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  await authorize(user);
  const { guid } = await params;
  const data = await loadOrderWithMapping(guid, user.companyId);
  return NextResponse.json({ data: canSeeShopifyProfit(user) ? data : { ...data, costAmount: null }, message: "Success" });
});

// accept (with the product links), reject, or reopen a rejected order.
export const PATCH = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  await authorize(user);
  await ensureShopifyTables();
  const { guid } = await params;
  const body = await parseJsonBody(request);
  const { action, reason, mappings, qtys, alsoShopify, phone, shipping, pushToShopify } = body;

  const [[order]] = await mysqlPool.query("SELECT guid, status FROM shopify_orders WHERE guid = ? AND companyGuid = ?", [guid, user.companyId]);
  if (!order) throw new ApiError(404, "Order not found.");
  const actor = user.username || user.fullName || null;

  if (action === "accept") {
    const result = await acceptShopifyOrder(user, guid, mappings, qtys);
    return NextResponse.json({ message: "Order accepted", ...result });
  }
  // the Shopify module: Stock Out and Shipment are done from the Shopify order itself
  if (action === "stockOut") {
    const r = await stockOutOrder(user, guid, body.picks);
    return NextResponse.json({ message: "Stock is out for this order", ...r });
  }
  if (action === "syncShopify") {
    const r = await syncOrderWithShopify(user, guid);
    return NextResponse.json({ message: r.issues.length ? "Synced with problems" : "Synced with Shopify", ...r });
  }
  if (action === "quoteShipment") {
    return NextResponse.json({ message: "Freight checked", ...(await quoteShipment(user, guid, body)) });
  }
  if (action === "bookShipment") {
    const r = await bookShipment(user, guid, body);
    return NextResponse.json({ message: `Shipment booked. Tracking ${r.waybill}`, ...r });
  }
  if (action === "setRemarks") {
    await setRemarks(user, guid, body.remarks);
    return NextResponse.json({ message: "Remarks saved" });
  }
  if (action === "markDelivered") {
    await markDelivered(user, guid);
    return NextResponse.json({ message: "Marked as delivered" });
  }
  if (action === "setFreight") {
    await setFreight(user, guid, body.freightCharges);
    return NextResponse.json({ message: "Freight saved" });
  }
  if (action === "setTracking") {
    await setManualTracking(user, guid, body);
    return NextResponse.json({ message: "Tracking saved" });
  }
  if (action === "cancelShipment") {
    await cancelShipment(user, guid);
    return NextResponse.json({ message: "Shipment cancelled. The order can be booked again." });
  }
  if (action === "refreshTracking") {
    const r = await refreshShipments({ companyGuid: user.companyId, guids: [guid] });
    return NextResponse.json({ message: r.delivered ? "Delivered" : r.updated ? "Tracking updated" : "No change", ...r });
  }
  if (action === "cancel") {
    const r = await cancelShopifyOrder(user, guid, { reason, alsoShopify: !!alsoShopify });
    return NextResponse.json({ message: r.shopifyCancelled ? "Cancelled in IMS and on Shopify" : "Cancelled in IMS", ...r });
  }
  if (action === "updateContact") {
    const r = await updateOrderContact(user, guid, { phone, shipping, pushToShopify: pushToShopify !== false });
    return NextResponse.json({ message: r.shopifyMessage || (r.shopify === "updated" ? "Saved in IMS and updated on Shopify" : "Saved"), ...r });
  }
  if (action === "pushTracking") {
    if (order.status !== "Accepted") throw new ApiError(400, "Only an accepted order can be sent to Shopify.");
    await mysqlPool.query("UPDATE shopify_orders SET fulfillTries = 0 WHERE guid = ?", [guid]);
    const r = await pushTrackingForOrder(guid);
    if (r.result === "error") throw new ApiError(502, r.message);
    return NextResponse.json({ message: r.result === "waiting" ? "No tracking number in IMS yet." : "Sent to Shopify", ...r });
  }
  if (action === "reject") {
    if (order.status !== "New") throw new ApiError(400, `Only a New order can be rejected (this one is ${order.status}).`);
    await mysqlPool.query("UPDATE shopify_orders SET status = 'Rejected', rejectReason = ?, actedBy = ?, actedAt = NOW() WHERE guid = ?", [String(reason || "").trim().slice(0, 255) || null, actor, guid]);
  } else if (action === "reopen") {
    if (order.status !== "Rejected") throw new ApiError(400, "Only a Rejected order can be reopened.");
    await mysqlPool.query("UPDATE shopify_orders SET status = 'New', rejectReason = NULL, actedBy = ?, actedAt = NOW() WHERE guid = ?", [actor, guid]);
  } else {
    throw new ApiError(400, "Unknown action.");
  }
  return NextResponse.json({ message: "Saved" });
});
