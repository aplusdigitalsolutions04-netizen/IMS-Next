"use client";
import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Inbox, Loader2, X, Ban, Undo2, Check, Search, Download, Plus, RefreshCw } from "lucide-react";
import Swal from "sweetalert2";
import { shopifyService } from "@/lib/services/shopifyService";
import Pagination from "@/components/common/Pagination";
import ShopifyOrderWork from "./ShopifyOrderWork";

const errMsg = (err, fallback) => err?.response?.data?.message || err?.message || fallback;
// Each status is its own page in the Shopify menu (New, Accepted, Dispatched, Delivered, Rejected, Cancelled)
const PAGES = {
  New: ["New orders", "Orders that came from Shopify (or were made by hand) and wait to be accepted."],
  Accepted: ["Accepted orders", "Accepted orders: do the Stock out and book the shipment here."],
  Dispatched: ["Dispatched orders", "Stock is out and a shipment exists. Tracking goes to Shopify by itself."],
  Delivered: ["Delivered orders", "Orders the courier has delivered."],
  Rejected: ["Rejected orders", "Orders that were rejected. They can be moved back to New."],
  Cancelled: ["Cancelled orders", "Orders that were cancelled (stock and serial numbers were put back)."],
  All: ["All orders", "Every Shopify order. Use the status filter to narrow it down."],
};
const BADGE = { New: "bg-amber-100 text-amber-700", Accepted: "bg-emerald-100 text-emerald-700", Dispatched: "bg-sky-100 text-sky-700", Delivered: "bg-green-100 text-green-800", Rejected: "bg-slate-200 text-slate-600", Cancelled: "bg-red-100 text-red-700" };
const parse = (v) => { if (!v) return null; if (typeof v === "object") return v; try { return JSON.parse(v); } catch { return null; } };

// Typeahead over Item Master items; picking one calls onPick(variant).
// what goes out in this order: the linked Item Master items (once accepted) or the products as Shopify has them
// profit / loss of one order: what the customer paid - what the goods cost - the freight (only when the cost is known, i.e. after Stock Out)
export function profitOf(o) {
  if (o.costAmount == null || o.costAmount === "") return null;
  return Math.round((Number(o.totalPrice || 0) - Number(o.costAmount) - Number(o.freightCharges || 0)) * 100) / 100;
}
export function itemsOf(o) {
  const lines = parse(o.imsLines);
  if (Array.isArray(lines) && lines.length) return lines.map((l) => ({ name: [l.itemName, l.variantName].filter(Boolean).join(" - ") || l.title || "Item", qty: Number(l.quantity) || 1 }));
  const raw = parse(o.items);
  return (Array.isArray(raw) ? raw : []).map((i) => ({ name: i.title || i.sku || "Item", qty: Number(i.quantity) || 1 }));
}
// { now, next } in words: the status the order is at, and what has to happen for it to move on
export function stageOf(o) {
  const module_ = !o.imsOrderGuid && parse(o.imsLines);
  if (o.status === "New") return { now: "New", next: o.shopifyTracking ? "Accept it (the tracking made on Shopify comes along)" : "Accept it (link the items)" };
  if (o.status === "Rejected") return { now: "Rejected", next: "Can be moved back to New" };
  if (o.status === "Cancelled") return { now: "Cancelled", next: "Nothing more" };
  if (o.status === "Delivered") return { now: "Delivered", next: "Done" };
  if (o.imsOrderGuid) return { now: o.status, next: "Dispatch it in Order Processing" };
  if (o.status === "Dispatched") return { now: `Dispatched${o.shipmentStatus ? ` (${o.shipmentStatus})` : ""}`, next: "Delivery (the courier updates it)" };
  if (o.status === "Accepted" && module_) {
    if (!o.stockOutId && !o.trackingId) return { now: "Accepted", next: "Stock out, then book the shipment" };
    if (!o.stockOutId) return { now: `Accepted (shipment ${o.shipmentStatus || "booked"})`, next: "Stock out" };
    return { now: "Accepted (stock is out)", next: "Book the shipment" };
  }
  return { now: o.status, next: "" };
}
const STEPS = ["New", "Accepted", "Stock out", "Shipment", "Dispatched", "Delivered"];
function Stepper({ o }) {
  const done = { New: 1, Accepted: 2, Dispatched: 5, Delivered: 6 }[o.status] || 0;
  const flags = [true, o.status !== "New", !!o.stockOutId || ["Dispatched", "Delivered"].includes(o.status), !!o.trackingId || ["Dispatched", "Delivered"].includes(o.status), ["Dispatched", "Delivered"].includes(o.status), o.status === "Delivered"];
  if (["Rejected", "Cancelled"].includes(o.status)) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-1 gap-y-1 text-[11px] font-bold" aria-label="Order progress">
      {STEPS.map((st, i) => (
        <React.Fragment key={st}>
          <span className={`px-2 py-0.5 rounded-full ${flags[i] ? "bg-emerald-100 text-emerald-800" : "bg-slate-100 text-slate-400"}`}>{flags[i] ? "✓ " : ""}{st}</span>
          {i < STEPS.length - 1 && <span className="text-slate-300">›</span>}
        </React.Fragment>
      ))}
      <span className="sr-only">{done}</span>
    </div>
  );
}

export function ItemPicker({ onPick }) {
  const [q, setQ] = useState("");
  const [results, setResults] = useState([]);
  const [searched, setSearched] = useState(false); // a search finished for the current text
  const timer = React.useRef(null);
  const change = (v) => {
    setQ(v);
    clearTimeout(timer.current);
    setSearched(false);
    if (v.trim().length < 2) { setResults([]); return; }
    timer.current = setTimeout(async () => { try { setResults(await shopifyService.searchVariants(v.trim())); } catch { setResults([]); } setSearched(true); }, 250);
  };
  return (
    <div className="relative">
      <Search size={13} className="absolute left-2 top-1/2 -translate-y-1/2 text-slate-400" />
      <input value={q} onChange={(e) => change(e.target.value)} placeholder="Link to Item Master item…" className="w-full pl-7 pr-2 py-1.5 text-xs border border-slate-300 rounded-lg" />
      {results.length > 0 && (
        <div className="mt-1 w-full max-h-56 overflow-y-auto bg-white border border-slate-200 rounded-lg shadow-md">
          {results.map((r) => (
            <button key={r.itemVariantId} type="button" onClick={() => { onPick(r); setQ(""); setResults([]); setSearched(false); }} className="w-full text-left px-3 py-2 text-xs hover:bg-emerald-50 border-b border-slate-50 last:border-0">
              <div className="font-semibold text-slate-700">{r.itemName}</div>
              <div className="text-slate-500">{r.variantName} · In stock {r.availablePCS}</div>
            </button>
          ))}
        </div>
      )}
      {searched && results.length === 0 && q.trim().length >= 2 && <div className="mt-1 px-3 py-2 text-xs text-slate-500 border border-slate-200 rounded-lg bg-slate-50">No item found for &quot;{q.trim()}&quot;. Try the model name or another word.</div>}
    </div>
  );
}

export default function ShopifyInbox({ status: pageStatus = "New" }) {
  // the "All orders" page has a status filter; every other page is one status
  const isAll = pageStatus === "All";
  const [filter, setFilter] = useState("");
  const [autoFetch, setAutoFetch] = useState([]); // how the automatic fetch of Shopify orders is doing, per store
  const [canProfit, setCanProfit] = useState(false); // the cost / profit is shown only to people who may see money
  const status = isAll ? filter : pageStatus;
  const canCreate = (() => { try { const u = JSON.parse(window.sessionStorage.getItem("pt_user") || "{}"); return u.role === "Admin" || !!u.permissions?.includes("shopifyCreateOrder"); } catch { return false; } })();
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [rows, setRows] = useState([]);
  const [total, setTotal] = useState(0);
  const [counts, setCounts] = useState({});
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(null);
  const [detail, setDetail] = useState(null); // the open order with each line's Item Master link
  const [picked, setPicked] = useState({});   // matchKey -> chosen variant (before Accept)
  const [accepting, setAccepting] = useState(false);
  const [qtys, setQtys] = useState({});       // line number -> quantity typed here (changes only the IMS order, never Shopify)
  const [edit, setEdit] = useState(null);     // the delivery address / mobile being edited
  const [savingContact, setSavingContact] = useState(false);
  const [remarks, setRemarksText] = useState("");   // the team's remarks of the open order
  const [savingRemarks, setSavingRemarks] = useState(false);
  const saveRemarks = async () => {
    setSavingRemarks(true);
    try {
      await shopifyService.actOnOrder(open.guid, { action: "setRemarks", remarks });
      setOpen((o) => ({ ...o, remarks: remarks.trim() || null }));
      await load(true);
      Swal.fire({ toast: true, position: "top-end", icon: "success", title: "Remarks saved", showConfirmButton: false, timer: 1500 });
    } catch (err) { Swal.fire("Could not save", errMsg(err, "Failed."), "error"); } finally { setSavingRemarks(false); }
  };

  const openOrder = async (o) => {
    setOpen(o); setDetail(null); setPicked({}); setQtys({}); setEdit(null); setRemarksText(o.remarks || "");
    try { setDetail(await shopifyService.orderDetail(o.guid)); } catch (err) { Swal.fire("Error", errMsg(err, "Failed to load the order"), "error"); }
  };
  const sendTracking = async () => {
    try {
      const res = await shopifyService.actOnOrder(open.guid, { action: "pushTracking" });
      Swal.fire("Done", res.message, "success");
      setDetail(await shopifyService.orderDetail(open.guid));
    } catch (err) {
      Swal.fire("Error", errMsg(err, "Failed to send tracking to Shopify"), "error");
      try { setDetail(await shopifyService.orderDetail(open.guid)); } catch { /* keep what is shown */ }
    }
  };
  const accept = async () => {
    setAccepting(true);
    try {
      const mappings = Object.entries(picked).map(([matchKey, v]) => ({ matchKey, itemVariantId: v.itemVariantId }));
      const res = await shopifyService.actOnOrder(open.guid, { action: "accept", mappings, qtys });
      setOpen(null);
      await load();
      Swal.fire("Order accepted", `${res.orderid} is in the Accepted tab. Open it to do Stock out and book the shipment.`, "success");
    } catch (err) {
      Swal.fire("Error", errMsg(err, "Failed to accept the order"), "error");
    } finally {
      setAccepting(false);
    }
  };

  const load = useCallback(async (silent = false) => {
    if (silent !== true) setLoading(true);
    try {
      const res = await shopifyService.orders({ status, q, page, pageSize });
      setRows(res.data || []); setTotal(res.total || 0); setCounts(res.counts || {}); setCanProfit(!!res.canSeeProfit); setAutoFetch(res.autoFetch || []);
    } catch (err) {
      Swal.fire("Error", errMsg(err, "Failed to load Shopify orders"), "error");
    } finally {
      setLoading(false);
    }
  }, [status, q, page, pageSize]);
  useEffect(() => { const t = setTimeout(load, 200); return () => clearTimeout(t); }, [load]);

  // A new order arrives through the notification stream: refresh the list when one for Shopify comes in.
  useEffect(() => {
    const id = setInterval(() => { if (document.visibilityState === "visible") load(true); }, 30000);
    return () => clearInterval(id);
  }, [load]);

  const reject = async (o) => {
    const r = await Swal.fire({ title: `Reject ${o.orderNumber || o.shopifyOrderId}?`, input: "text", inputLabel: "Reason (optional)", showCancelButton: true, confirmButtonText: "Reject" });
    if (!r.isConfirmed) return;
    try { await shopifyService.actOnOrder(o.guid, { action: "reject", reason: r.value }); setOpen(null); await load(); } catch (err) { Swal.fire("Error", errMsg(err, "Failed"), "error"); }
  };
  // cancel a New or Accepted order from IMS; optionally on Shopify too
  const cancelOrder = async (o) => {
    const r = await Swal.fire({
      title: `Cancel ${o.orderNumber || o.shopifyOrderId}?`,
      html: `<div style="text-align:left;font-size:13px"><label for="cn-reason" style="font-weight:700">Reason</label><input id="cn-reason" class="swal2-input" style="margin:4px 0 12px;width:100%" placeholder="e.g. customer asked to cancel" />
        ${String(o.shopifyOrderId || "").startsWith("M-") ? "" : `<label style="display:flex;gap:8px;align-items:flex-start"><input id="cn-shop" type="checkbox" style="margin-top:3px" /><span><b>Also cancel it on Shopify</b><br/><span style="color:#64748b">Needs the store's Admin API token. Shopify does not email the customer from here and no refund is made. Leave it off to cancel only in IMS.</span></span></label>`}
        ${o.status === "Accepted" ? '<p style="margin-top:10px;color:#b45309">The draft order made in IMS is cancelled too.</p>' : ""}</div>`,
      showCancelButton: true, confirmButtonText: "Cancel the order", confirmButtonColor: "#dc2626", cancelButtonText: "Keep it", focusConfirm: false,
      preConfirm: () => ({ reason: document.getElementById("cn-reason").value, alsoShopify: !!document.getElementById("cn-shop")?.checked }),
    });
    if (!r.isConfirmed) return;
    try {
      const res = await shopifyService.actOnOrder(o.guid, { action: "cancel", reason: r.value.reason, alsoShopify: r.value.alsoShopify });
      setOpen(null); await load();
      Swal.fire({ toast: true, position: "top-end", icon: "success", title: res.message, showConfirmButton: false, timer: 2200 });
    } catch (err) { Swal.fire("Could not cancel", errMsg(err, "Failed"), "error"); }
  };
  const startEdit = () => {
    const sh = parse(open.shippingAddress) || {};
    setEdit({ phone: open.customerPhone || sh.phone || "", name: sh.name || "", address1: sh.address1 || "", address2: sh.address2 || "", city: sh.city || "", state: sh.state || "", pincode: sh.pincode || "", push: true });
  };
  const saveContact = async () => {
    setSavingContact(true);
    try {
      const { push, phone, ...shipping } = edit;
      const res = await shopifyService.actOnOrder(open.guid, { action: "updateContact", phone, shipping, pushToShopify: push });
      setOpen((o) => ({ ...o, customerPhone: res.phone || null, shippingAddress: JSON.stringify(res.shipping) }));
      setEdit(null); await load(true);
      Swal.fire(res.shopify === "failed" || res.shopify === "no-token" ? "Saved, with a note" : "Saved", res.message, res.shopify === "failed" || res.shopify === "no-token" ? "warning" : "success");
    } catch (err) { Swal.fire("Could not save", errMsg(err, "Failed"), "error"); } finally { setSavingContact(false); }
  };
  // bring orders that are already on Shopify (before IMS was connected / missed) into the inbox
  const [fetching, setFetching] = useState(false);
  const fetchOld = async () => {
    const d = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
    const r = await Swal.fire({
      title: "Fetch old orders from Shopify",
      html: `<div style="text-align:left;font-size:13px"><label for="fo-from" style="font-weight:700">Orders placed from</label><input id="fo-from" type="date" value="${d}" class="swal2-input" style="margin:4px 0 12px;width:100%" />
        <label for="fo-scope" style="font-weight:700">Which orders</label><select id="fo-scope" class="swal2-select" style="margin:4px 0 8px;width:100%"><option value="unshipped">Not shipped yet (recommended)</option><option value="all">All orders, shipped ones too</option></select>
        <p style="color:#64748b">They come into the <b>New</b> tab. Orders already in IMS are not touched, and cancelled orders are left out. Needs the store's Admin API token.</p></div>`,
      showCancelButton: true, confirmButtonText: "Fetch", focusConfirm: false,
      preConfirm: () => ({ from: document.getElementById("fo-from").value, scope: document.getElementById("fo-scope").value }),
    });
    if (!r.isConfirmed) return;
    setFetching(true);
    try {
      const res = await shopifyService.fetchOld(r.value);
      const lines = (res.stores || []).map((s) => `<div>${String(s.store).replace(/[<>&]/g, "")}: <b>${s.created}</b> new, ${s.alreadyThere} already in IMS${s.cancelledSkipped ? `, ${s.cancelledSkipped} cancelled left out` : ""}${s.failed ? `, <span style="color:#be123c">${s.failed} failed</span>` : ""}${s.error ? `<div style="color:#be123c">${String(s.error).replace(/[<>&]/g, "")}</div>` : ""}</div>`).join("");
      Swal.fire({ icon: res.created ? "success" : "info", title: `${res.created} order${res.created === 1 ? "" : "s"} fetched`, html: `<div style="text-align:left;font-size:13px">${lines}${res.more ? '<p style="margin-top:8px;color:#b45309">There are more orders. Press <b>Fetch old orders</b> again to continue.</p>' : ""}</div>` });
      setPage(1); await load();
    } catch (err) { Swal.fire("Could not fetch", errMsg(err, "Failed to fetch the old orders."), "error"); } finally { setFetching(false); }
  };
  // after a Stock Out / shipment action on the open order: show its new state and refresh the list
  const refreshOpen = async () => {
    const d = await shopifyService.orderDetail(open.guid);
    setDetail(d);
    setOpen((o) => ({ ...o, status: d.status, imsLines: d.imsLines, stockOutId: d.stockOutId, stockSerials: d.stockSerials, courierPartner: d.courierPartner, trackingId: d.trackingId, shipAccount: d.shipAccount, shipPickup: d.shipPickup, remarks: d.remarks, remarksBy: d.remarksBy, remarksAt: d.remarksAt, trackNote: d.trackNote, trackCheckedAt: d.trackCheckedAt, deliveredAt: d.deliveredAt, shopifyTracking: d.shopifyTracking, shopifyCourier: d.shopifyCourier, shopifyShipStatus: d.shopifyShipStatus, shipmentBookedBy: d.shipmentBookedBy, freightCharges: d.freightCharges, freightSource: d.freightSource, costAmount: d.costAmount, shipmentStatus: d.shipmentStatus, fulfilledTracking: d.fulfilledTracking, pendingPush: d.pendingPush, syncError: d.syncError, fulfillError: d.fulfillError, shippingAddress: d.shippingAddress, customerPhone: d.customerPhone }));
    await load(true);
  };
  // look back over the last days for new orders / changes made on Shopify that IMS has not seen
  const [checking, setChecking] = useState(false);
  const checkChanges = async () => {
    const r = await Swal.fire({
      title: "Check Shopify for changes",
      html: '<div style="text-align:left;font-size:13px;color:#475569">IMS already looks at Shopify every 5 minutes by itself. Use this if you think something was missed: it reads every order Shopify changed in the period and applies it.</div>',
      input: "select", inputOptions: { 1: "Last 1 day", 7: "Last 7 days", 30: "Last 30 days" }, inputValue: 7, showCancelButton: true, confirmButtonText: "Check now",
    });
    if (!r.isConfirmed) return;
    setChecking(true);
    try {
      const res = await shopifyService.fetchOld({ checkChanges: true, days: Number(r.value) });
      Swal.fire({ icon: "success", title: "Checked", text: res.stores ? `${res.created} new order(s) brought in, ${res.updated} changed.` : "No store with Shopify access was found. Connect the store first.", });
      await load();
    } catch (err) { Swal.fire("Could not check", errMsg(err, "Failed."), "error"); } finally { setChecking(false); }
  };
  // ask the couriers where every shipped parcel is (it is also done by itself every 30 minutes)
  const [checkingDel, setCheckingDel] = useState(false);
  const checkDelivery = async () => {
    setCheckingDel(true);
    try {
      const r = await shopifyService.fetchOld({ checkDelivery: true });
      await Swal.fire({ icon: r.delivered ? "success" : "info", title: "Delivery status checked", html: `<div style="text-align:left;font-size:13px"><div><b>${r.checked}</b> shipped parcel(s) looked at.</div><div><b>${r.delivered}</b> found delivered, ${r.updated} had a new status.</div>${r.notTracked ? `<div style="color:#b45309;margin-top:6px">${r.notTracked} parcel(s) are with a courier IMS cannot track (not Delhivery / India Post). Open the order and press <b>Mark as delivered</b>, or they close when Shopify says delivered.</div>` : ""}<div style="color:#64748b;margin-top:6px">Open an order that is still not Delivered: it says what the courier answered.</div></div>` });
      await load();
    } catch (err) { Swal.fire("Could not check", errMsg(err, "Failed."), "error"); } finally { setCheckingDel(false); }
  };
  // one order: send what did not reach Shopify, then read Shopify's latest
  const [syncing, setSyncing] = useState(false);
  const syncOne = async () => {
    setSyncing(true);
    try {
      const r = await shopifyService.actOnOrder(open.guid, { action: "syncShopify" });
      const lines = [r.sent?.length ? `Sent to Shopify: ${r.sent.join(", ")}.` : "", r.pulled ? `Shopify's latest was read (${r.pulled}).` : "", ...(r.issues || [])].filter(Boolean);
      await Swal.fire({ icon: r.issues?.length ? "warning" : "success", title: r.issues?.length ? "Synced, with problems" : "Synced with Shopify", html: `<div style="text-align:left;font-size:13px">${lines.map((l) => `<div>${String(l).replace(/[<>&]/g, "")}</div>`).join("") || "Everything was already in step."}</div>` });
      await refreshOpen();
    } catch (err) { Swal.fire("Could not sync", errMsg(err, "Failed."), "error"); } finally { setSyncing(false); }
  };
  const reopen = async (o) => {
    try { await shopifyService.actOnOrder(o.guid, { action: "reopen" }); setOpen(null); await load(); } catch (err) { Swal.fire("Error", errMsg(err, "Failed"), "error"); }
  };

  const items = detail ? detail.items : (open ? parse(open.items) || [] : []);
  const allLinked = !!detail && items.length > 0 && items.every((i) => picked[i.matchKey] || i.itemVariantId);
  const ship = open ? parse(open.shippingAddress) : null;

  return (
    <div className="p-4 md:p-6 space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="w-10 h-10 rounded-xl bg-emerald-100 flex items-center justify-center"><Inbox size={20} className="text-emerald-600" /></div>
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-slate-800">{(PAGES[pageStatus] || PAGES.New)[0]}</h1>
          <p className="text-xs text-slate-500">{(PAGES[pageStatus] || PAGES.New)[1]}</p>
        </div>
        <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
        <input value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} placeholder="Search order no., customer, phone, tracking id" className="px-3 py-2 text-sm border border-slate-300 rounded-xl w-64 bg-white" />
        {canCreate && pageStatus === "New" && <Link href="/shopifyOrders/create" className="flex items-center gap-1.5 px-3.5 py-2 text-sm font-bold text-white bg-indigo-600 rounded-xl hover:bg-indigo-700"><Plus size={14} /> Create order</Link>}
        <button onClick={checkChanges} disabled={checking} className="flex items-center gap-1.5 px-3.5 py-2 text-sm font-bold text-slate-700 bg-white border border-slate-300 rounded-xl hover:bg-slate-50 disabled:opacity-50" title="Look for orders / changes made on Shopify that IMS has not got">{checking ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />} Check Shopify for changes</button>
        {(pageStatus === "Dispatched" || pageStatus === "All") && <button onClick={checkDelivery} disabled={checkingDel} className="flex items-center gap-1.5 px-3.5 py-2 text-sm font-bold text-sky-700 bg-sky-50 border border-sky-200 rounded-xl hover:bg-sky-100 disabled:opacity-50" title="Ask the couriers where the shipped parcels are">{checkingDel ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />} Check delivery status now</button>}
        {pageStatus === "New" && <button onClick={fetchOld} disabled={fetching} className="flex items-center gap-1.5 px-3.5 py-2 text-sm font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-xl hover:bg-emerald-100 disabled:opacity-50">{fetching ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />} Fetch old orders</button>}
        </div>
      </div>

      {(() => {
        // the automatic fetch (every minute): a store that cannot be fetched, or has not been looked at for a while, is shown here so it never fails silently
        const now = Date.now();
        const bad = autoFetch.filter((a) => !a.hasAccess || a.error || (a.lastPollAt && now - new Date(a.lastPollAt).getTime() > 10 * 60 * 1000));
        if (bad.length) return (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-800 space-y-0.5" role="alert">
            <b>Orders are not being fetched from Shopify automatically:</b>
            {bad.map((a) => <div key={a.store}>{a.store}: {!a.hasAccess ? "no Shopify Admin API access (Shopify Stores page: Connect with Shopify)." : a.error ? a.error : `not looked at since ${new Date(a.lastPollAt).toLocaleString()}. The server may be off.`}</div>)}
          </div>
        );
        if (autoFetch.length) { const last = autoFetch.map((a) => a.lastPollAt && new Date(a.lastPollAt).getTime()).filter(Boolean).sort().pop(); return <p className="text-[11px] text-slate-400">Shopify orders are fetched automatically every minute{last ? ` · last looked ${new Date(last).toLocaleTimeString()}` : ""}.</p>; }
        return null;
      })()}

      <div className="flex flex-wrap items-center gap-2">
        {isAll
          ? <label className="flex items-center gap-2 text-sm font-bold text-slate-600">Status
            <select value={filter} onChange={(e) => { setFilter(e.target.value); setPage(1); }} aria-label="Filter by status" className="px-3 py-1.5 text-sm border border-slate-300 rounded-lg bg-white font-semibold">
              <option value="">All statuses ({Object.values(counts).reduce((x, y) => x + Number(y || 0), 0)})</option>
              {["New", "Accepted", "Dispatched", "Delivered", "Rejected", "Cancelled"].map((t) => <option key={t} value={t}>{t} ({counts[t] || 0})</option>)}
            </select>
          </label>
          : <span className="px-3 py-1.5 text-sm font-bold rounded-lg bg-emerald-600 text-white">{status} <span className="opacity-80">({counts[status] || 0})</span></span>}
      </div>

      <div className="border border-slate-200 rounded-2xl overflow-hidden bg-white shadow-sm overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-xs font-bold text-slate-500 uppercase tracking-wider">
            <tr><th className="text-left px-4 py-2.5 w-12">#</th><th className="text-left px-4 py-2.5">Order</th><th className="text-left px-4 py-2.5">Customer</th><th className="text-left px-4 py-2.5">Items</th><th className="text-left px-4 py-2.5">Payment</th><th className="text-left px-4 py-2.5">Tracking</th><th className="text-right px-4 py-2.5">Total</th><th className="text-right px-4 py-2.5">Freight</th>{canProfit && <th className="text-right px-4 py-2.5">Profit / Loss</th>}<th className="text-left px-4 py-2.5">Order date</th><th className="text-left px-4 py-2.5">Status</th></tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading ? <tr><td colSpan={11} className="p-8 text-center text-slate-400"><Loader2 className="inline animate-spin" size={18} /></td></tr>
              : rows.length === 0 ? <tr><td colSpan={11} className="p-8 text-center text-slate-400">No {(status || "").toLowerCase()} Shopify orders.</td></tr>
              : rows.map((o, i) => {
                // an order whose product has no SKU still comes in (it is matched by its title); it is marked so it is noticed
                let list = o.items; if (typeof list === "string") { try { list = JSON.parse(list); } catch { list = []; } }
                const noSku = (Array.isArray(list) ? list : []).filter((x) => !String(x?.sku || "").trim()).length;
                return (
                <tr key={o.guid} onClick={() => openOrder(o)} className={`cursor-pointer ${noSku ? "bg-amber-50 hover:bg-amber-100/70" : "hover:bg-slate-50"}`}>
                  <td className="px-4 py-2.5 text-xs font-bold text-slate-400 tabular-nums">{(page - 1) * pageSize + i + 1}</td>
                  <td className="px-4 py-2.5 font-semibold text-slate-800">{o.orderNumber || o.shopifyOrderId}<div className="text-[11px] font-normal text-slate-400">{String(o.shopifyOrderId || "").startsWith("M-") ? <span className="font-bold text-indigo-600">Manual order</span> : (o.storeName || o.shopDomain)}</div>{o.remarks && <div className="mt-0.5 text-[11px] font-normal italic text-slate-500 max-w-[200px] truncate" title={o.remarks}>{o.remarks}</div>}{noSku ? <span className="inline-block mt-1 px-2 py-0.5 rounded-full bg-amber-200 text-amber-900 text-[10px] font-bold">No SKU{noSku > 1 || (Array.isArray(list) && list.length > 1) ? ` (${noSku} item${noSku === 1 ? "" : "s"})` : ""}</span> : null}</td>
                  <td className="px-4 py-2.5">{o.customerName || "-"}<div className="text-[11px] text-slate-400">{o.customerPhone || ""}</div></td>
                  <td className="px-4 py-2.5 text-xs text-slate-700 max-w-[260px]">{itemsOf(o).slice(0, 3).map((it, k) => <div key={k} className="truncate" title={`${it.name} x ${it.qty}`}>{it.name} <b className="text-slate-500">x {it.qty}</b></div>)}{itemsOf(o).length > 3 && <div className="text-[10px] text-slate-400">+ {itemsOf(o).length - 3} more</div>}</td>
                  <td className="px-4 py-2.5 uppercase text-xs">{o.paymentMethod || o.financialStatus || "-"}</td>
                  <td className="px-4 py-2.5 text-xs">{(o.trackingId || o.shopifyTracking) ? <><span className="font-mono font-bold text-slate-700">{o.trackingId || o.shopifyTracking}</span><div className="text-[10px] text-slate-400">{o.trackingId ? (o.courierPartner || "") : `${o.shopifyCourier || "courier"} (Shopify)`}</div></> : <span className="text-slate-300">-</span>}</td>
                  <td className="px-4 py-2.5 text-right">{o.totalPrice != null ? `${o.currency || ""} ${Number(o.totalPrice).toLocaleString("en-IN")}` : "-"}</td>
                  <td className="px-4 py-2.5 text-right text-xs tabular-nums">{o.freightCharges != null ? <>{Number(o.freightCharges).toLocaleString("en-IN")}<div className="text-[10px] text-slate-400">{o.freightSource === "manual" ? "typed" : o.freightSource === "actual" ? "India Post tariff" : "quote"}</div></> : <span className="text-slate-300">-</span>}</td>
                  {canProfit && <td className="px-4 py-2.5 text-right text-xs font-bold tabular-nums">{profitOf(o) == null ? <span className="text-slate-300 font-normal">-</span> : <span className={profitOf(o) >= 0 ? "text-emerald-700" : "text-rose-600"}>{profitOf(o) >= 0 ? "" : "-"}{Math.abs(profitOf(o)).toLocaleString("en-IN")}<div className="text-[10px] font-semibold">{profitOf(o) >= 0 ? "Profit" : "Loss"}</div></span>}</td>}
                  <td className="px-4 py-2.5 text-xs text-slate-500">{new Date(o.shopifyCreatedAt || o.receivedAt).toLocaleString()}{o.shopifyCreatedAt ? null : <div className="text-[10px] text-slate-400">(time received)</div>}</td>
                  <td className="px-4 py-2.5"><span className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${BADGE[o.status] || ""}`}>{stageOf(o).now}</span>{stageOf(o).next && <div className="mt-1 text-[10px] text-slate-400">Next: {stageOf(o).next}</div>}{o.shopifyTracking && o.status === "New" && <div className="mt-1 text-[10px] font-bold text-sky-700">Shipped on Shopify: {o.shopifyCourier || "courier"} {o.shopifyTracking}</div>}{(o.pendingPush || (o.fulfillError && !o.fulfilledTracking)) && <div className="mt-1 text-[10px] font-bold text-rose-600">Not sent to Shopify yet</div>}</td>
                </tr>
                );
              })}
          </tbody>
        </table>
      </div>
      <Pagination currentPage={page} pageSize={pageSize} totalRecords={total} onPageChange={setPage} onPageSizeChange={(n) => { setPageSize(n); setPage(1); }} />

      {open && (
        <div className="fixed inset-0 z-50 bg-black/40 flex justify-end" onClick={() => setOpen(null)}>
          <div className="w-full max-w-lg bg-white h-full overflow-y-auto p-5 space-y-4" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center gap-2">
              <h2 className="text-lg font-extrabold text-slate-800">{open.orderNumber || open.shopifyOrderId}</h2>
              <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${BADGE[open.status] || ""}`}>{open.status}</span>
              <button onClick={() => setOpen(null)} className="ml-auto p-1 text-slate-500"><X size={18} /></button>
            </div>
            <div className="space-y-1.5">
              <Stepper o={open} />
              {!String(open.shopifyOrderId || "").startsWith("M-") && (
                <div className="flex flex-wrap items-center gap-2">
                  <button onClick={syncOne} disabled={syncing} className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50" title="Send what did not reach Shopify, then read Shopify's latest for this order">{syncing ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />} Sync with Shopify</button>
                  {(open.pendingPush || open.syncError || (open.fulfillError && !open.fulfilledTracking)) && <span className="text-[11px] font-semibold text-rose-600">{open.syncError || open.fulfillError || "A change is waiting to be sent to Shopify."}</span>}
                </div>
              )}
              {open.shopifyTracking && <div className="text-xs rounded-lg bg-sky-50 border border-sky-200 text-sky-800 px-2.5 py-1.5">Shopify has a shipment for this order: <b>{open.shopifyCourier || "courier"}</b> tracking <span className="font-mono">{open.shopifyTracking}</span>{open.shopifyShipStatus ? ` (${String(open.shopifyShipStatus).replace(/_/g, " ")})` : ""}. {open.status === "New" ? "It is taken over as this order's shipment when the order is accepted." : open.trackingId === open.shopifyTracking ? "IMS uses it as this order's shipment." : ""}</div>}
              {stageOf(open).next && <div className="text-xs text-slate-500">Now: <b className="text-slate-700">{stageOf(open).now}</b> · Next: <b className="text-slate-700">{stageOf(open).next}</b></div>}
            </div>
            <div className="text-sm space-y-1">
              <div><b>Customer:</b> {open.customerName || "-"} {open.customerPhone ? `· ${open.customerPhone}` : ""} {open.customerEmail ? `· ${open.customerEmail}` : ""}</div>
              <div><b>Payment:</b> {(open.paymentMethod || "-").toUpperCase()} {open.financialStatus ? `(${open.financialStatus})` : ""}</div>
              <div><b>Total:</b> {open.totalPrice != null ? `${open.currency || ""} ${open.totalPrice}` : "-"}
                {open.freightCharges != null && <> · <b>Freight:</b> {Number(open.freightCharges).toLocaleString("en-IN")}</>}
                {canProfit && profitOf(open) != null && <> · <b className={profitOf(open) >= 0 ? "text-emerald-700" : "text-rose-600"}>{profitOf(open) >= 0 ? "Profit" : "Loss"}: {Math.abs(profitOf(open)).toLocaleString("en-IN")}</b> <span className="text-[11px] text-slate-400">(total - cost {Number(open.costAmount).toLocaleString("en-IN")} - freight)</span></>}
              </div>
              {ship && <div><b>Ship to:</b> {[ship.name, ship.address1, ship.address2, ship.city, ship.state, ship.pincode].filter(Boolean).join(", ")}</div>}
              {(open.status === "New" || open.status === "Accepted") && !open.trackingId && !edit && <button onClick={startEdit} className="text-xs font-bold text-indigo-600 hover:underline">Edit address / mobile</button>}
              {edit && (
                <div className="mt-1 p-3 rounded-xl border border-indigo-200 bg-indigo-50/50 space-y-2">
                  <div className="grid grid-cols-2 gap-2">
                    {[["phone", "Mobile"], ["name", "Name"], ["address1", "Address line 1"], ["address2", "Address line 2"], ["city", "City"], ["state", "State"], ["pincode", "Pincode"]].map(([k, label]) => (
                      <div key={k} className={k === "address1" || k === "address2" ? "col-span-2" : ""}>
                        <label htmlFor={`ce-${k}`} className="block text-[10px] font-bold text-slate-500 mb-0.5">{label}</label>
                        <input id={`ce-${k}`} value={edit[k]} onChange={(e) => setEdit({ ...edit, [k]: e.target.value })} className="w-full px-2 py-1.5 text-sm border border-slate-300 rounded-lg bg-white" />
                      </div>
                    ))}
                  </div>
                  {!String(open.shopifyOrderId || "").startsWith("M-") && <label className="flex items-center gap-2 text-xs font-semibold text-slate-600"><input type="checkbox" checked={edit.push} onChange={(e) => setEdit({ ...edit, push: e.target.checked })} /> Also update it on Shopify</label>}
                  <div className="flex gap-2">
                    <button onClick={saveContact} disabled={savingContact} className="px-3 py-1.5 text-xs font-bold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-50">{savingContact ? "Saving..." : "Save"}</button>
                    <button onClick={() => setEdit(null)} className="px-3 py-1.5 text-xs font-bold text-slate-500 hover:bg-white rounded-lg">Cancel</button>
                  </div>
                </div>
              )}
              {open.note && <div><b>Customer note (Shopify):</b> {open.note}</div>}
              <div className="mt-1.5">
                <label htmlFor="sh-remarks" className="block text-[11px] font-bold text-slate-500 mb-1">Remarks (kept in IMS only)</label>
                <textarea id="sh-remarks" rows={2} value={remarks} onChange={(e) => setRemarksText(e.target.value)} placeholder="Add a note for the team..." className="w-full px-2.5 py-2 text-sm border border-slate-300 rounded-lg bg-white outline-none focus:ring-2 focus:ring-emerald-500" />
                <div className="flex items-center gap-2 mt-1">
                  <button onClick={saveRemarks} disabled={savingRemarks || remarks.trim() === String(open.remarks || "").trim()} className="px-3 py-1.5 text-xs font-bold text-white bg-emerald-600 rounded-lg hover:bg-emerald-700 disabled:opacity-40">{savingRemarks ? "Saving..." : "Save remarks"}</button>
                  {open.remarksBy && open.remarks && <span className="text-[11px] text-slate-400">by {open.remarksBy}{open.remarksAt ? `, ${new Date(open.remarksAt).toLocaleString()}` : ""}</span>}
                </div>
              </div>
              {open.status === "Accepted" && open.imsOrderGuid && detail && (
                <div className="mt-1 p-2 rounded-lg bg-slate-50 border border-slate-200 text-xs space-y-1">
                  {detail.fulfilledTracking
                    ? <div className="text-emerald-700"><b>Tracking sent to Shopify:</b> {detail.fulfilledTracking}</div>
                    : <div className="text-slate-600">Tracking goes to Shopify by itself once Dispatch has a tracking number{detail.fulfillError ? "." : "."}</div>}
                  {detail.fulfillError && !detail.fulfilledTracking && <div className="text-red-600">Last try failed: {detail.fulfillError}</div>}
                  <button onClick={sendTracking} className="px-2.5 py-1 border border-slate-300 rounded-lg hover:bg-white">Send to Shopify now</button>
                </div>
              )}
              {open.rejectReason && <div><b>Reject reason:</b> {open.rejectReason}</div>}
            </div>
            <table className="w-full text-sm border border-slate-200 rounded-lg overflow-hidden">
              <thead className="bg-slate-50 text-xs text-slate-500"><tr><th className="text-left p-2">Item</th><th className="p-2">Qty</th><th className="text-right p-2">Price</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {items.map((i, idx) => (
                  <tr key={idx}><td className="p-2">{i.title || "-"}<div className={i.sku ? "text-[11px] text-slate-400" : "text-[11px] font-bold text-amber-700 bg-amber-100 inline-block px-1.5 rounded"}>{i.sku ? `SKU: ${i.sku}` : "No SKU - matched by its name"}</div>
                    {open.status === "New" && detail && (picked[i.matchKey]
                      ? <div className="mt-1 text-[11px] text-emerald-700 flex items-center gap-1"><Check size={11} /> {picked[i.matchKey].itemName} - {picked[i.matchKey].variantName} <button onClick={() => setPicked((p) => { const n = { ...p }; delete n[i.matchKey]; return n; })} className="text-slate-400 hover:text-slate-700"><X size={11} /></button></div>
                      : i.itemVariantId
                        ? <div className="mt-1 text-[11px] text-emerald-700 flex items-center gap-1"><Check size={11} /> {i.mappedName} <button onClick={() => setDetail((d) => ({ ...d, items: d.items.map((x) => (x.matchKey === i.matchKey ? { ...x, itemVariantId: null, mappedName: null } : x)) }))} className="text-[10px] text-slate-400 underline">change</button></div>
                        : <div className="mt-1"><ItemPicker onPick={(v) => setPicked((p) => ({ ...p, [i.matchKey]: v }))} /></div>)}
                  </td><td className="p-2 text-center">{open.status === "New" && detail
                    ? <><input type="number" min={1} value={qtys[idx] ?? i.quantity} onChange={(e) => setQtys((q) => ({ ...q, [idx]: e.target.value }))} aria-label={`Quantity of ${i.title || "item"}`} className="w-16 px-1.5 py-1 text-center text-sm border border-slate-300 rounded-lg" />
                      {qtys[idx] !== undefined && String(qtys[idx]) !== String(i.quantity) && <div className="text-[10px] text-amber-700 font-semibold">Shopify: {i.quantity}</div>}</>
                    : i.quantity}</td><td className="p-2 text-right">{i.price ?? "-"}</td></tr>
                ))}
              </tbody>
            </table>
            {!open.imsOrderGuid && ["Accepted", "Dispatched", "Delivered"].includes(open.status) && parse(open.imsLines) && <ShopifyOrderWork order={open} onChanged={refreshOpen} />}
            <div className="flex gap-2">
              {open.status === "New" && <button onClick={() => reject(open)} className="flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-red-600 border border-red-200 rounded-lg hover:bg-red-50"><Ban size={14} /> Reject</button>}
              {(open.status === "New" || open.status === "Accepted" || open.status === "Dispatched") && <button onClick={() => cancelOrder(open)} className="flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-red-700 border border-red-300 rounded-lg hover:bg-red-50"><Ban size={14} /> Cancel order</button>}
              {open.status === "Rejected" && <button onClick={() => reopen(open)} className="flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50"><Undo2 size={14} /> Move back to New</button>}
              {open.status === "New" && (
                <button onClick={accept} disabled={!allLinked || accepting} className="ml-auto flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-emerald-600 rounded-lg hover:bg-emerald-700 disabled:opacity-50">
                  {accepting ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />} Accept order
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
