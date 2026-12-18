"use client";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { Receipt, Loader2, Search, X, CheckCircle2, AlertTriangle, ArrowRight, Link2, Clock, Pencil, Lock, Unlock } from "lucide-react";
import Swal from "sweetalert2";
import { ecomOrderService } from "@/lib/services/ecomOrderService";
import VariantPicker from "./VariantPicker";
import { formatRemaining } from "./Uploads";
import Pagination from "@/components/common/Pagination";
import { canDeleteOrders, deleteEcomOrder, restoreEcomOrder, DeleteButton, DeletedToggle, RestoreButton, deletedNote } from "./softDelete";
import { getStoredUser } from "@/lib/client/auth";

const errMsg = (err, fallback) => err?.response?.data?.message || err?.message || fallback;
const money = (v) => (v == null ? "-" : `₹${Number(v).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`);
const dateOnly = (v) => (v ? String(v).slice(0, 10) : "");

const TABS = [
  { key: "ready", label: "Ready", countKey: "ready" },
  { key: "stocked", label: "Stocked out", countKey: "stocked" },
  { key: "sku", label: "SKU needed", countKey: "sku" },
  { key: "", label: "All", countKey: "total" },
];

const STATE = {
  ready: { label: "Ready", cls: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  stocked: { label: "Stocked out", cls: "bg-indigo-50 text-indigo-700 border-indigo-200" },
  sku: { label: "SKU needed", cls: "bg-orange-50 text-orange-700 border-orange-200" },
  review: { label: "Needs review", cls: "bg-amber-50 text-amber-700 border-amber-200" },
};

// Pick the serial numbers for a serialized item: scan / type one and press Enter, or click from the list.
function SerialPicker({ variantId, qty, selected, onChange, extraOptions = [] }) {
  const [options, setOptions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState("");

  useEffect(() => {
    let alive = true;
    ecomOrderService.availableSerials(variantId)
      .then((rows) => {
        if (!alive) return;
        // In a correction, the serials this order already holds are not "available" any more but can stay picked.
        const have = new Set(rows.map((r) => r.serialId));
        setOptions([...extraOptions.filter((x) => !have.has(x.serialId)), ...rows]);
        setLoading(false);
      })
      .catch(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [variantId]);

  const isPicked = (id) => selected.some((s) => s.serialId === id);
  const toggle = (row) => {
    if (isPicked(row.serialId)) onChange(selected.filter((s) => s.serialId !== row.serialId));
    else if (selected.length < qty) onChange([...selected, row]);
  };
  const onEnter = (e) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    const hit = options.find((o) => o.serialNumber.toLowerCase() === q.trim().toLowerCase());
    if (!hit) { Swal.fire({ toast: true, position: "top-end", icon: "warning", title: "Serial not available for this item", showConfirmButton: false, timer: 1800 }); return; }
    if (!isPicked(hit.serialId)) toggle(hit);
    setQ("");
  };
  const shown = options.filter((o) => !q || o.serialNumber.toLowerCase().includes(q.toLowerCase())).slice(0, 60);

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <span className={`text-xs font-semibold ${selected.length === qty ? "text-emerald-700" : "text-orange-700"}`}>Serial numbers {selected.length}/{qty}</span>
        {loading && <Loader2 size={12} className="animate-spin text-slate-400" />}
      </div>
      {selected.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {selected.map((s) => (
            <span key={s.serialId} className="inline-flex items-center gap-1 text-xs font-mono bg-emerald-50 text-emerald-800 border border-emerald-200 rounded-full pl-2 pr-1 py-0.5">
              {s.serialNumber}
              <button type="button" onClick={() => toggle(s)} className="p-0.5 hover:text-red-600"><X size={11} /></button>
            </span>
          ))}
        </div>
      )}
      <input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={onEnter} placeholder="Scan or type a serial number and press Enter"
        className="w-full px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-lg outline-none focus:ring-2 focus:ring-indigo-500" />
      {!loading && options.length === 0 && <div className="text-xs text-red-600">No available serial numbers for this item.</div>}
      {shown.length > 0 && (
        <div className="max-h-32 overflow-y-auto border border-slate-100 rounded-lg flex flex-wrap gap-1 p-1.5">
          {shown.map((o) => (
            <button type="button" key={o.serialId} onClick={() => toggle(o)} disabled={!isPicked(o.serialId) && selected.length >= qty}
              className={`text-[11px] font-mono px-2 py-0.5 rounded-md border ${isPicked(o.serialId) ? "bg-emerald-600 text-white border-emerald-600" : "bg-white text-slate-600 border-slate-200 hover:bg-indigo-50 disabled:opacity-40"}`}>
              {o.serialNumber}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// A SKU like "Flair-WOODY-RED-P10x2" ends in "x2": two packs may go out for each ordered unit.
// Only a hint (the quantity is still set by hand): the SKU is not reliable enough to change the stock automatically.
const skuMultiple = (it) => {
  const m = /x(\d{1,3})$/i.exec(String(it.sku || ""));
  const n = m ? Number(m[1]) : 0;
  return n > 1 ? n : 0;
};

function StockOutModal({ order, reasons, mode = "stockout", onClose, onDone }) {
  const isCorrection = mode === "correct";
  // A correction starts from what was sent; a first Stock Out starts as "sent as ordered".
  const [lines, setLines] = useState(() => Object.fromEntries(order.items.map((it) => {
    if (!isCorrection) return [it.guid, { change: false, variant: null, qty: it.quantity, reasonGuid: "", remark: "", serials: [] }];
    return [it.guid, {
      change: !!it.sentVariantId, // a different item; a changed quantity alone is not a "different" product
      variant: it.sentVariantId ? { itemVariantId: it.sentVariantId, itemName: it.sentItemName, variantName: it.sentVariantName, isSerialized: !!it.sentIsSerialized, availablePCS: 0 } : null,
      qty: it.sentQty || it.quantity,
      reasonGuid: it.reasonGuid || "",
      remark: it.remark || "",
      serials: (it.sentSerials || []).map((x) => ({ serialId: x.stockInSerialId, serialNumber: x.serialNumber })),
    }];
  })));
  const [saving, setSaving] = useState(false);

  const patch = (guid, p) => setLines((all) => ({ ...all, [guid]: { ...all[guid], ...p } }));
  // A combo is saved under the internal item "SYSTEM_COMBOS"; its own name is the variant name.
  const itemLabel = (v) => (v.itemName === "SYSTEM_COMBOS" ? v.variantName : v.itemName);
  const ordered = (it) => ({ itemVariantId: it.itemVariantId, itemName: it.itemName, variantName: it.variantName, isSerialized: !!it.isSerialized, availablePCS: it.availablePCS ?? 0 });
  const sentOf = (it) => {
    const l = lines[it.guid];
    return {
      variant: l.change && l.variant ? l.variant : ordered(it),
      qty: Number(l.qty) || 0, // the quantity can be changed even when the same item is sent
    };
  };
  // A different item needs a reason; a different quantity only may carry one (optional).
  const itemChanged = (it) => sentOf(it).variant.itemVariantId !== it.itemVariantId;
  const isChanged = (it) => itemChanged(it) || sentOf(it).qty !== it.quantity;

  const submit = async () => {
    const payload = [];
    for (const it of order.items) {
      const l = lines[it.guid];
      const s = sentOf(it);
      const changed = isChanged(it);
      if (!Number.isInteger(s.qty) || s.qty < 1) return Swal.fire("Check the quantity", `Enter a valid quantity for "${it.description.slice(0, 40)}".`, "warning");
      if (itemChanged(it) && !l.reasonGuid) return Swal.fire("Reason needed", `Choose a reason for sending a different item for "${it.description.slice(0, 40)}".`, "warning");
      if (s.variant.isSerialized && l.serials.length !== s.qty) return Swal.fire("Serial numbers needed", `Pick ${s.qty} serial number(s) for ${s.variant.itemName}.`, "warning");
      if (!isCorrection && !s.variant.isSerialized && s.variant.availablePCS < s.qty) {
        const go = await Swal.fire({ title: "Low stock", text: `Only ${s.variant.availablePCS} of ${itemLabel(s.variant)} in stock, ${s.qty} needed. The Stock Out will be refused if stock is not enough.`, icon: "warning", showCancelButton: true, confirmButtonText: "Try anyway" });
        if (!go.isConfirmed) return;
      }
      payload.push({
        guid: it.guid,
        ...(s.variant.itemVariantId !== it.itemVariantId ? { sentVariantId: s.variant.itemVariantId } : {}),
        ...(s.qty !== it.quantity ? { sentQty: s.qty } : {}),
        ...(changed && l.reasonGuid ? { reasonGuid: l.reasonGuid } : {}),
        remark: l.remark,
        ...(s.variant.isSerialized ? { serialIds: l.serials.map((x) => x.serialId) } : {}),
      });
    }
    setSaving(true);
    try {
      if (isCorrection) await ecomOrderService.correctStockOut(order.guid, payload);
      else await ecomOrderService.stockOut(order.guid, payload);
      Swal.fire({ toast: true, position: "top-end", icon: "success", title: isCorrection ? "Stock out corrected" : "Stocked out", showConfirmButton: false, timer: 1800 });
      onDone();
    } catch (err) {
      Swal.fire(isCorrection ? "Correction failed" : "Stock Out failed", errMsg(err, "Could not save"), "error");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 p-4 overflow-y-auto">
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-6xl my-6">
        <div className="flex items-center justify-between px-5 py-3 border-b border-slate-100">
          <div>
            <h3 className="text-base font-bold text-slate-800">{isCorrection ? "Correct Stock Out" : "Stock Out"} · {order.orderId}</h3>
            <p className="text-xs text-slate-500">AWB {order.awb || "-"} · Invoice total {money(order.invoiceTotal)}</p>
          </div>
          <button onClick={onClose} className="p-1 text-slate-400 hover:text-slate-600"><X size={18} /></button>
        </div>
        <div className="p-5 space-y-4">
          {isCorrection ? (
            <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
              Change what was sent. The stock of the product sent before goes back automatically and the new product is taken out when you save.
              Time left to correct: <b>{formatRemaining(order.editRemainingSeconds)}</b>. Nothing changes if the new Stock Out cannot be done.
            </p>
          ) : (
            <p className="text-xs text-slate-500">Check the quantity and price of each product. Send it as ordered, or change what is actually being sent and give a reason. Stock goes out when you confirm.</p>
          )}
          {order.items.map((it) => {
            const l = lines[it.guid];
            const s = sentOf(it);
            const changed = isChanged(it);
            return (
              <div key={it.guid} className="border border-slate-200 rounded-xl">
                <div className="grid grid-cols-1 md:grid-cols-2">
                  <div className="p-4 bg-slate-50 border-b md:border-b-0 md:border-r border-slate-200 rounded-t-xl md:rounded-tr-none md:rounded-bl-none">
                    <div className="text-[10px] font-bold text-slate-400 uppercase mb-1">Ordered</div>
                    <div className="text-sm font-medium text-slate-700">{it.description}</div>
                    <div className="text-xs text-slate-500 mt-1">SKU <span className="font-mono">{it.sku}</span> · Qty {it.quantity} · {money(it.unitPrice)} each · Total {money(it.totalAmount)}</div>
                    {it.pickNote && <div className="mt-1.5 inline-block text-xs font-semibold text-indigo-700 bg-indigo-50 border border-indigo-100 rounded px-2 py-0.5">{it.pickNote}</div>}
                    <div className="text-xs text-slate-600 mt-1">{it.itemName === "SYSTEM_COMBOS" || it.itemName === it.variantName ? "Combo" : it.itemName} · {it.variantName} · {it.isSerialized ? "Serialized" : "Non-serialized"} · In stock {it.availablePCS ?? 0}</div>
                  </div>
                  <div className="p-4 space-y-3 md:min-h-[24rem]">
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-[10px] font-bold text-slate-400 uppercase">Sent</div>
                      <div className="inline-flex rounded-lg border border-slate-200 overflow-hidden text-xs font-semibold">
                        <button type="button" onClick={() => patch(it.guid, { change: false, variant: null, serials: [] })}
                          className={`px-3 py-1 ${!l.change ? "bg-emerald-600 text-white" : "bg-white text-slate-600 hover:bg-slate-50"}`}>As ordered</button>
                        <button type="button" onClick={() => patch(it.guid, { change: true })}
                          className={`px-3 py-1 border-l border-slate-200 ${l.change ? "bg-amber-500 text-white" : "bg-white text-slate-600 hover:bg-slate-50"}`}>Send different</button>
                      </div>
                    </div>
                    {!l.change ? (
                      <div className="flex items-center gap-1.5 text-sm text-emerald-700"><CheckCircle2 size={15} /> Same product as ordered</div>
                    ) : (
                      <div className="space-y-2">
                        <div className="rounded-lg border border-slate-200 bg-white px-3 py-2">
                          <div className="text-[10px] font-bold text-slate-400 uppercase">Sending</div>
                          <div className="text-sm font-semibold text-slate-800">{s.variant.itemName}</div>
                          <div className="text-xs text-slate-500">{s.variant.variantName}{l.variant ? ` · In stock ${s.variant.availablePCS ?? 0}` : " · same item as ordered, pick another below"}</div>
                        </div>
                        <VariantPicker onPick={(v) => patch(it.guid, { variant: v, serials: [] })} placeholder="Search a different item to send" />
                      </div>
                    )}
                    <label className="flex items-center gap-2 text-xs font-semibold text-slate-600">Qty sent
                      <input type="number" min={1} value={l.qty} onChange={(e) => patch(it.guid, { qty: e.target.value, serials: [] })} className="w-24 px-2 py-1 border border-slate-300 rounded-md text-sm" />
                      <span className="font-normal text-slate-400">ordered {it.quantity}</span>
                    </label>
                    {!itemChanged(it) && skuMultiple(it) > 0 && s.qty === it.quantity && (
                      <div className="flex flex-wrap items-center gap-2 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1.5">
                        <AlertTriangle size={13} className="shrink-0" />
                        <span>SKU ends in <b>x{skuMultiple(it)}</b>. Check if {skuMultiple(it)} should go out for each ordered unit ({it.quantity} × {skuMultiple(it)} = {it.quantity * skuMultiple(it)}).</span>
                        <button type="button" onClick={() => patch(it.guid, { qty: it.quantity * skuMultiple(it), serials: [] })} className="font-semibold underline">Set {it.quantity * skuMultiple(it)}</button>
                      </div>
                    )}
                    {itemChanged(it) ? (
                      <div className="flex items-center gap-1.5 text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1">
                        <ArrowRight size={12} /> A different item is being sent - choose a reason below
                      </div>
                    ) : changed && (
                      <div className="flex items-center gap-1.5 text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-2 py-1">
                        <ArrowRight size={12} /> Quantity differs from the order - a reason is optional
                      </div>
                    )}
                  </div>
                </div>
                <div className="p-3 border-t border-slate-100 space-y-2">
                  {!!s.variant.isSerialized && (
                    <SerialPicker key={s.variant.itemVariantId} variantId={s.variant.itemVariantId} qty={s.qty} selected={l.serials} onChange={(serials) => patch(it.guid, { serials })}
                      extraOptions={(it.sentSerials || []).filter(() => s.variant.itemVariantId === (it.sentVariantId || it.itemVariantId)).map((x) => ({ serialId: x.stockInSerialId, serialNumber: x.serialNumber }))} />
                  )}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {changed && (
                      <label className="text-xs font-semibold text-slate-600">Reason {itemChanged(it) ? <span className="text-red-500">*</span> : <span className="font-normal text-slate-400">(optional)</span>}
                        <select value={l.reasonGuid} onChange={(e) => patch(it.guid, { reasonGuid: e.target.value })} className="mt-1 w-full px-2 py-2 text-sm font-normal border border-slate-300 rounded-lg bg-white">
                          <option value="">— choose reason —</option>
                          {reasons.map((r) => <option key={r.guid} value={r.guid}>{r.name}</option>)}
                        </select>
                      </label>
                    )}
                    <label className={`text-xs font-semibold text-slate-600 ${changed ? "" : "sm:col-span-2"}`}>Remark
                      <input value={l.remark} onChange={(e) => patch(it.guid, { remark: e.target.value })} placeholder="Optional" maxLength={1000}
                        className="mt-1 w-full px-3 py-2 text-sm font-normal border border-slate-300 rounded-lg" />
                    </label>
                  </div>
                  {itemChanged(it) && reasons.length === 0 && <div className="text-xs text-red-600">No reasons are set up yet. Add them in E-commerce → Reason Master.</div>}
                </div>
              </div>
            );
          })}
          <div className="flex justify-end gap-2 pt-1">
            <button onClick={onClose} className="px-4 py-2 text-sm font-semibold text-slate-600 bg-slate-100 rounded-lg hover:bg-slate-200">Cancel</button>
            <button onClick={submit} disabled={saving} className="px-5 py-2 text-sm font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-50 flex items-center gap-1.5">
              {saving && <Loader2 size={14} className="animate-spin" />} {isCorrection ? "Save correction" : "Confirm Stock Out"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function StockOutQueue() {
  const [tab, setTab] = useState("ready");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [data, setData] = useState({ data: [], total: 0, pages: 1, counts: { total: 0, ready: 0, stocked: 0, sku: 0, review: 0 } });
  const [loading, setLoading] = useState(true);
  const [active, setActive] = useState(null); // { order, mode }
  const [reasons, setReasons] = useState([]);
  const isAdmin = getStoredUser()?.role?.toLowerCase() === "admin";
  const canDelete = canDeleteOrders();
  const [showDeleted, setShowDeleted] = useState(false);
  const [busyGuid, setBusyGuid] = useState(null);

  useEffect(() => {
    const t = setTimeout(() => {
      const p = new URLSearchParams(window.location.search).get("q");
      if (p) { setQ(p); setTab(""); } // coming from Scan: look in every state, not just Ready
    }, 0);
    return () => clearTimeout(t);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await ecomOrderService.listOrders({ q, status: tab, page, pageSize, deleted: showDeleted }));
    } catch (err) {
      Swal.fire("Error", errMsg(err, "Failed to load orders"), "error");
    } finally {
      setLoading(false);
    }
  }, [q, tab, page, pageSize, showDeleted]);

  useEffect(() => {
    const t = setTimeout(load, 250);
    return () => clearTimeout(t);
  }, [load]);

  useEffect(() => {
    ecomOrderService.reasonOptions().then(setReasons).catch(() => {});
  }, []);

  // Typing (or scanning) a full AWB / Order ID that finds exactly one order ready for Stock Out opens its Stock Out
  // drawer straight away. Once per search: closing the drawer does not reopen it while the search stays the same.
  const autoOpened = useRef("");
  useEffect(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) { autoOpened.current = ""; return; }
    if (showDeleted || active || loading) return;
    const rows = data.data || [];
    if (rows.length !== 1) return;
    const o = rows[0];
    const exact = [o.awb, o.orderId].some((v) => v && String(v).trim().toLowerCase() === needle);
    if (!exact || o.state !== "ready") return;
    const key = `${needle}|${o.guid}`;
    if (autoOpened.current === key) return;
    autoOpened.current = key;
    setActive({ order: o, mode: "stockout" });
  }, [data, q, showDeleted, active, loading]);

  const removeOrder = async (o) => {
    if (!(await deleteEcomOrder(o))) return;
    setBusyGuid(o.guid);
    await load();
    setBusyGuid(null);
  };
  const restoreOrder = async (o) => {
    setBusyGuid(o.guid);
    if (await restoreEcomOrder(o)) await load();
    setBusyGuid(null);
  };

  const reopen = async (o) => {
    const ok = await Swal.fire({ title: "Reopen correction?", text: `Order ${o.orderId} can be corrected for another 48 hours. This is recorded in its history.`, icon: "question", showCancelButton: true, confirmButtonText: "Reopen" });
    if (!ok.isConfirmed) return;
    try {
      await ecomOrderService.reopenWindow(o.guid);
      load();
    } catch (err) {
      Swal.fire("Error", errMsg(err, "Could not reopen"), "error");
    }
  };

  return (
    <div className="p-4 md:p-6 space-y-4">
      <div className="flex items-center gap-3">
        <div className="w-10 h-10 rounded-xl bg-indigo-100 flex items-center justify-center"><Receipt size={20} className="text-indigo-600" /></div>
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-slate-800">E-commerce Stock Out</h1>
          <p className="text-xs text-slate-500">Orders read from the label PDFs whose SKUs are linked. Confirm each order to take its stock out; change the product sent if it differs from the order.</p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative w-full sm:w-80">
          <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
          <input value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} placeholder="Search Order ID, AWB, product, SKU"
            className="w-full pl-8 pr-3 py-2 text-sm border border-slate-300 rounded-lg outline-none focus:ring-2 focus:ring-indigo-500" />
        </div>
        <div className={`flex flex-wrap gap-1.5 ${showDeleted ? "opacity-40 pointer-events-none" : ""}`}>
          {TABS.map((t) => (
            <button key={t.key} onClick={() => { setTab(t.key); setPage(1); }}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors ${tab === t.key ? "bg-indigo-600 text-white border-indigo-600" : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50"}`}>
              {t.label} ({data.counts[t.countKey] || 0})
            </button>
          ))}
        </div>
        {(canDelete || data.counts.deleted > 0) && (
          <DeletedToggle active={showDeleted} count={data.counts.deleted} onChange={(v) => { setShowDeleted(v); setPage(1); }} />
        )}
      </div>

      <div className="border border-slate-200 rounded-2xl overflow-hidden bg-white shadow-sm">
        <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-xs text-slate-500 uppercase">
            <tr>
              <th className="py-2.5 px-3 text-xs font-bold text-slate-500 uppercase tracking-wider text-center w-14">#</th>
              <th className="text-left px-3 py-2.5">Order ID / AWB</th>
              <th className="text-left px-3 py-2.5">Date</th>
              <th className="text-left px-3 py-2.5">Ordered → Sent</th>
              <th className="text-right px-3 py-2.5">Invoice total</th>
              <th className="text-left px-3 py-2.5">Status</th>
              <th className="text-right px-3 py-2.5"> </th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={7} className="px-3 py-10 text-center text-slate-400"><Loader2 className="inline animate-spin" size={18} /></td></tr>
            ) : data.data.length === 0 ? (
              <tr><td colSpan={7} className="px-3 py-10 text-center text-slate-400">{showDeleted ? "No deleted orders." : tab === "ready" ? "No orders are ready. Upload label PDFs and link their SKUs." : "No orders here."}</td></tr>
            ) : data.data.map((o, idx) => {
              const st = STATE[o.state] || STATE.review;
              return (
                <tr key={o.guid} className="border-t border-slate-100 align-top">
                  <td className="px-3 py-2.5 text-xs font-semibold text-slate-400 text-center">{(page - 1) * pageSize + idx + 1}</td>
                  <td className="px-3 py-2.5 font-mono text-xs">
                    <div className="font-semibold text-slate-700">{o.orderId || "-"}</div>
                    <div className="text-slate-400">{o.awb || "no AWB"}</div>
                  </td>
                  <td className="px-3 py-2.5 text-xs text-slate-500 whitespace-nowrap">{dateOnly(o.dispatchDate) || "-"}</td>
                  <td className="px-3 py-2.5 max-w-md">
                    {o.items.map((it) => (
                      <div key={it.guid} className="text-xs text-slate-600 mb-1">
                        <div className="truncate" title={it.description}>{it.description}</div>
                        <div className="text-slate-400">Qty {it.quantity} · {it.sku || "no SKU"}</div>
                        {o.state === "stocked" && (it.sentVariantId || it.sentQty) && (
                          <div className="text-amber-700 flex items-center gap-1"><ArrowRight size={11} /> Sent {it.sentItemName || it.itemName} · {it.sentVariantName || it.variantName} × {it.sentQty || it.quantity}{it.reasonName ? ` (${it.reasonName})` : ""}</div>
                        )}
                        {o.state === "stocked" && it.sentSerials?.length > 0 && <div className="font-mono text-[10px] text-slate-400">{it.sentSerials.map((x) => x.serialNumber).join(", ")}</div>}
                        {o.state === "stocked" && it.remark && <div className="text-slate-400 italic">“{it.remark}”</div>}
                      </div>
                    ))}
                  </td>
                  <td className="px-3 py-2.5 text-right text-xs text-slate-600 whitespace-nowrap">{money(o.invoiceTotal)}</td>
                  <td className="px-3 py-2.5">
                    <span className={`inline-flex items-center gap-1 text-xs font-semibold border rounded-full px-2 py-0.5 ${st.cls}`}>
                      {o.state === "sku" ? <Link2 size={12} /> : o.state === "review" ? <AlertTriangle size={12} /> : <CheckCircle2 size={12} />} {st.label}
                    </span>
                    {o.state === "stocked" && (
                      <div className="text-[11px] text-slate-400 mt-1 flex items-center gap-1"><Clock size={11} /> {o.editRemainingSeconds > 0 ? `Editable ${formatRemaining(o.editRemainingSeconds)}` : "Locked"}</div>
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-right">
                    {showDeleted ? (
                      <div className="flex flex-col items-end gap-1">
                        <span className="text-[11px] text-slate-400">{deletedNote(o)}</span>
                        {canDelete && <RestoreButton busy={busyGuid === o.guid} onClick={() => restoreOrder(o)} />}
                      </div>
                    ) : (<div className="flex items-center justify-end gap-1.5">
                    {o.state === "ready" && (
                      <button onClick={() => setActive({ order: o, mode: "stockout" })} className="px-3 py-1.5 text-xs font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700">Stock out</button>
                    )}
                    {o.state === "stocked" && o.editRemainingSeconds > 0 && (
                      <button onClick={() => setActive({ order: o, mode: "correct" })} className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-lg hover:bg-amber-100"><Pencil size={12} /> Correct</button>
                    )}
                    {o.state === "stocked" && o.editRemainingSeconds <= 0 && (
                      isAdmin ? (
                        <button onClick={() => reopen(o)} title="Open the correction window again" className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-slate-600 bg-slate-50 border border-slate-200 rounded-lg hover:bg-slate-100"><Unlock size={12} /> Reopen</button>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-xs text-slate-400"><Lock size={12} /> Locked</span>
                      )
                    )}
                    {canDelete && <DeleteButton busy={busyGuid === o.guid} onClick={() => removeOrder(o)} title={o.state === "stocked" ? "Delete order (stock goes back)" : "Delete order"} />}
                    </div>)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        </div>
        <Pagination currentPage={page} pageSize={pageSize} totalRecords={data.total} onPageChange={setPage} onPageSizeChange={(n) => { setPageSize(n); setPage(1); }} />
      </div>

      {active && <StockOutModal key={`${active.mode}-${active.order.guid}`} order={active.order} mode={active.mode} reasons={reasons} onClose={() => setActive(null)} onDone={() => { setActive(null); load(); }} />}
    </div>
  );
}
