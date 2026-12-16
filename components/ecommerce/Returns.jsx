"use client";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { RotateCcw, Loader2, Search, Plus, X, ExternalLink, Paperclip, Lock, Unlock, PackageCheck, AlertTriangle } from "lucide-react";
import Swal from "sweetalert2";
import { ecomOrderService } from "@/lib/services/ecomOrderService";
import { ecomCarrierStatusService } from "@/lib/services/ecomCarrierStatusService";
import { ecomSkuService } from "@/lib/services/ecomSkuService";
import Pagination from "@/components/common/Pagination";
import { canDeleteEcom, confirmSoftDelete, runAction, DeleteButton, DeletedToggle, RestoreButton, deletedNote } from "./softDelete";

const errMsg = (err, fallback) => err?.response?.data?.message || err?.message || fallback;
const when = (v) => (v ? new Date(v).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "-");

const CARDS = [
  { key: "dispatched", label: "Orders stocked out", status: "" },
  { key: "inTransit", label: "In transit", status: "Return In Transit" },
  { key: "received", label: "Received", status: "" },
  { key: "fullGood", label: "Fully good", status: "Fully Received — Good" },
  { key: "fullDamaged", label: "Fully damaged", status: "Fully Damaged" },
  { key: "partialDamaged", label: "Partially damaged", status: "Partially Damaged" },
  { key: "missing", label: "Missing items", status: "Missing Items" },
  { key: "pendingInspection", label: "Pending inspection", status: "Under Inspection" },
  { key: "wrong", label: "Wrong product", status: "Wrong Product Received" },
];

const STATUS_CLS = {
  "Return In Transit": "bg-sky-50 text-sky-700 border-sky-200",
  "Under Inspection": "bg-amber-50 text-amber-700 border-amber-200",
  "Wrong Product Received": "bg-red-50 text-red-700 border-red-200",
  "Partially Received": "bg-blue-50 text-blue-700 border-blue-200",
  "Missing Items": "bg-red-50 text-red-700 border-red-200",
  "Partially Damaged": "bg-orange-50 text-orange-700 border-orange-200",
  "Fully Damaged": "bg-red-50 text-red-700 border-red-200",
  "Partially Returned": "bg-slate-50 text-slate-700 border-slate-200",
  "Fully Received — Good": "bg-emerald-50 text-emerald-700 border-emerald-200",
};
// Tracking statuses come from the Return Status Master; until they load (or if one was switched off) the code is shown readably.
const FALLBACK_NAME = { registered: "Registered", in_transit: "In transit", delivered_to_us: "Delivered to us" };
function useCarrierStatuses() {
  const [state, setState] = useState({ data: [], all: {} });
  useEffect(() => {
    let alive = true;
    ecomCarrierStatusService.options().then((r) => { if (alive) setState({ data: r.data || [], all: r.all || {} }); }).catch(() => {});
    return () => { alive = false; };
  }, []);
  const nameOf = (code) => state.all[code] || FALLBACK_NAME[code] || String(code || "").replace(/_/g, " ");
  return { options: state.data, nameOf };
}

const StatusBadge = ({ status }) => (
  <span className={`inline-flex text-xs font-semibold border rounded-full px-2 py-0.5 whitespace-nowrap ${STATUS_CLS[status] || "bg-slate-50 text-slate-600 border-slate-200"}`}>{status}</span>
);

const inp = "w-full px-3 py-1.5 text-sm border border-slate-300 rounded-lg outline-none focus:ring-2 focus:ring-indigo-500";

// ---------------------------------------------------------------- register a return
function RegisterModal({ onClose, onDone }) {
  const [q, setQ] = useState("");
  const [orders, setOrders] = useState([]);
  const [busy, setBusy] = useState(false);
  const [order, setOrder] = useState(null);
  const [itemGuid, setItemGuid] = useState("");
  const [awb, setAwb] = useState("");
  const [qty, setQty] = useState(1);
  const [saving, setSaving] = useState(false);
  const [recent, setRecent] = useState(null); // latest stocked-out orders, shown until something is typed
  const timer = useRef(null);

  // Show the latest stocked-out orders straight away, so an order can be picked without typing anything.
  useEffect(() => {
    let alive = true;
    ecomOrderService.listOrders({ status: "stocked", pageSize: 10 }).then((r) => { if (alive) setRecent(r.data); }).catch(() => { if (alive) setRecent([]); });
    return () => { alive = false; };
  }, []);

  const search = (value) => {
    setQ(value);
    clearTimeout(timer.current);
    if (value.trim().length < 3) { setOrders([]); return; }
    timer.current = setTimeout(async () => {
      setBusy(true);
      try { setOrders((await ecomOrderService.listOrders({ q: value.trim(), status: "stocked", pageSize: 8 })).data); } catch { setOrders([]); } finally { setBusy(false); }
    }, 300);
  };
  const sentQty = (it) => it.sentQty || it.quantity;
  const choose = (o) => { setOrder(o); setItemGuid(o.items[0]?.guid || ""); setQty(sentQty(o.items[0] || { quantity: 1 })); };

  const submit = async () => {
    setSaving(true);
    try {
      await ecomOrderService.registerReturn({ itemGuid, returnAwb: awb, expectedQty: Number(qty) });
      Swal.fire({ toast: true, position: "top-end", icon: "success", title: "Return registered", showConfirmButton: false, timer: 1600 });
      onDone();
    } catch (err) {
      Swal.fire("Could not register", errMsg(err, "Failed"), "error");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 p-4 overflow-y-auto">
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-2xl my-10 p-5 space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-base font-bold text-slate-800">Register a return</h3>
            <p className="text-xs text-slate-500">Choose the order that is coming back, then enter the return AWB of the parcel. Only orders that were stocked out can be returned.</p>
          </div>
          <button onClick={onClose} className="p-1 text-slate-400 hover:text-slate-600"><X size={18} /></button>
        </div>
        {!order ? (
          <>
            <div className="relative">
              <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input value={q} onChange={(e) => search(e.target.value)} autoFocus placeholder="Find the stocked-out order: Order ID, AWB or product" className={`${inp} pl-8`} />
              {busy && <Loader2 size={14} className="absolute right-2.5 top-1/2 -translate-y-1/2 animate-spin text-slate-400" />}
            </div>
            {(() => {
              const searching = q.trim().length >= 3;
              const list = searching ? orders : recent || [];
              return (
                <div className="border border-slate-200 rounded-xl overflow-hidden">
                  <div className="px-3 py-1.5 bg-slate-50 text-[11px] font-bold text-slate-500 uppercase tracking-wide">
                    {searching ? "Matching orders" : q.trim() ? "Type at least 3 characters" : "Recently stocked out"}
                  </div>
                  <div className="divide-y divide-slate-100 max-h-80 overflow-y-auto">
                    {recent === null && !searching && <div className="p-4 text-center text-slate-400"><Loader2 size={16} className="inline animate-spin" /></div>}
                    {list.map((o) => (
                      <button key={o.guid} onClick={() => choose(o)} className="w-full text-left px-3 py-2.5 hover:bg-indigo-50">
                        <div className="flex items-center justify-between gap-3">
                          <div className="font-mono text-xs font-semibold text-slate-700">{o.orderId} <span className="text-slate-400 font-normal">· {o.awb || "no AWB"}</span></div>
                          <div className="text-[11px] text-slate-400 whitespace-nowrap">{o.stockedOutAt ? `Stocked out ${when(o.stockedOutAt)}` : ""}</div>
                        </div>
                        <div className="text-xs text-slate-600 truncate">{o.items.map((i) => `${i.sentItemName || i.itemName || i.description} × ${sentQty(i)}`).join(" · ")}</div>
                      </button>
                    ))}
                    {list.length === 0 && !busy && (searching || recent !== null) && (
                      <div className="p-5 text-center text-xs text-slate-400">{searching ? "No stocked-out order found for this. Only orders that were stocked out can be returned." : "No order has been stocked out yet."}</div>
                    )}
                  </div>
                </div>
              );
            })()}
          </>
        ) : (
          <div className="space-y-3">
            <div className="flex items-center justify-between text-sm">
              <span className="font-mono font-semibold text-slate-700">{order.orderId}</span>
              <button onClick={() => setOrder(null)} className="text-xs text-indigo-600 hover:underline">change order</button>
            </div>
            <label className="block text-xs font-semibold text-slate-600">Product being returned
              <select value={itemGuid} onChange={(e) => { setItemGuid(e.target.value); setQty(sentQty(order.items.find((i) => i.guid === e.target.value))); }} className={`${inp} mt-1`}>
                {order.items.map((i) => <option key={i.guid} value={i.guid}>{(i.sentItemName || i.itemName || i.description).slice(0, 60)} · sent {sentQty(i)}</option>)}
              </select>
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="text-xs font-semibold text-slate-600">Return AWB
                <input value={awb} onChange={(e) => setAwb(e.target.value)} placeholder="Scan or type" className={`${inp} mt-1 font-mono uppercase`} />
              </label>
              <label className="text-xs font-semibold text-slate-600">Units expected back
                <input type="number" min={1} value={qty} onChange={(e) => setQty(e.target.value)} className={`${inp} mt-1`} />
              </label>
            </div>
            <div className="flex justify-end gap-2">
              <button onClick={onClose} className="px-4 py-2 text-sm font-semibold text-slate-600 bg-slate-100 rounded-lg hover:bg-slate-200">Cancel</button>
              <button onClick={submit} disabled={saving || !awb.trim()} className="px-4 py-2 text-sm font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-50 flex items-center gap-1.5">
                {saving && <Loader2 size={14} className="animate-spin" />} Register return
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- the product that came back
/** Search Item Master and pick the product that actually arrived; calls onPick({ id, label }). */
function ReceivedProductPicker({ onPick }) {
  const [q, setQ] = useState("");
  const [rows, setRows] = useState([]);
  const [busy, setBusy] = useState(false);
  const timer = useRef(null);
  const type = (v) => {
    setQ(v);
    clearTimeout(timer.current);
    if (v.trim().length < 2) { setRows([]); return; }
    timer.current = setTimeout(async () => {
      setBusy(true);
      try { setRows(await ecomSkuService.searchVariants(v.trim())); } catch { setRows([]); } finally { setBusy(false); }
    }, 300);
  };
  return (
    <div className="relative">
      <div className="relative">
        <Search size={15} className="absolute left-3 top-3 text-slate-400" />
        <input value={q} onChange={(e) => type(e.target.value)} placeholder="Search the product that came back (type 2 letters)..." className={`${inp} pl-9`} />
        {busy && <Loader2 size={15} className="absolute right-3 top-3 animate-spin text-slate-400" />}
      </div>
      {rows.length > 0 && (
        <div className="absolute z-30 mt-1 w-full max-h-72 overflow-y-auto bg-white border border-slate-200 rounded-xl shadow-xl py-1">
          {rows.map((r) => (
            <button key={r.itemVariantId} type="button" onClick={() => { onPick({ id: r.itemVariantId, label: `${r.itemName} ${r.variantName}` }); setQ(""); setRows([]); }} className="w-full text-left px-3 py-2.5 text-sm hover:bg-indigo-50 border-b border-slate-50 last:border-0">
              <b>{r.itemName}</b> <span className="text-slate-500">{r.variantName}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- inspection of one receipt
function InspectionForm({ receipt, isSerialized, onSaved }) {
  const qty = receipt.qtyReceived;
  const saved = receipt.inspected;
  const [counts, setCounts] = useState({ qtyGood: saved ? receipt.qtyGood : 0, qtyDamaged: saved ? receipt.qtyDamaged : 0, qtyWrong: saved ? receipt.qtyWrong : 0 });
  const [serials, setSerials] = useState(() => Array.from({ length: qty }, (_, n) => {
    const s = receipt.serials?.[n];
    return { serialNumber: s?.serialNumber || "", result: s?.result === "damaged" ? "damaged" : "good" };
  }));
  const [remarks, setRemarks] = useState(receipt.remarks || "");
  const [saving, setSaving] = useState(false);

  const different = !!receipt.differentProduct;
  const save = async () => {
    setSaving(true);
    try {
      const payload = different ? { remarks } : isSerialized ? { serials, remarks } : { ...counts, remarks };
      const res = await ecomOrderService.inspectReceipt(receipt.guid, payload);
      Swal.fire({ toast: true, position: "top-end", icon: "success", title: `Saved · ${res.status}`, showConfirmButton: false, timer: 1800 });
      onSaved();
    } catch (err) {
      Swal.fire("Inspection not saved", errMsg(err, "Failed"), "error");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mt-2 space-y-2 bg-slate-50 rounded-lg p-3">
      {different ? (
        <div className="text-sm text-orange-800 bg-orange-50 border border-orange-200 rounded-lg px-3 py-2">A different product came back, so all <b>{qty}</b> unit(s) count as <b>Wrong product</b> and nothing is added back to stock. Add a remark if needed and save.</div>
      ) : isSerialized ? (
        <div className="space-y-1.5">
          <div className="text-xs text-slate-500">Enter the serial number of every unit received. A serial that was not sent counts as <b>Wrong</b>.</div>
          {serials.map((s, n) => (
            <div key={n} className="flex gap-2">
              <input value={s.serialNumber} onChange={(e) => setSerials((all) => all.map((x, i) => (i === n ? { ...x, serialNumber: e.target.value } : x)))} placeholder={`Serial ${n + 1}`} className={`${inp} font-mono`} />
              <select value={s.result} onChange={(e) => setSerials((all) => all.map((x, i) => (i === n ? { ...x, result: e.target.value } : x)))} className="px-2 py-1.5 text-sm border border-slate-300 rounded-lg">
                <option value="good">Good</option>
                <option value="damaged">Damaged</option>
              </select>
            </div>
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-3 gap-2">
          {[["qtyGood", "Good (back in stock)"], ["qtyDamaged", "Damaged"], ["qtyWrong", "Wrong product"]].map(([k, label]) => (
            <label key={k} className="text-[11px] font-semibold text-slate-600">{label}
              <input type="number" min={0} max={qty} value={counts[k]} onChange={(e) => setCounts({ ...counts, [k]: e.target.value })} className={`${inp} mt-1`} />
            </label>
          ))}
          <div className="col-span-3 text-[11px] text-slate-400">{qty} unit(s) received. Damaged and wrong units are not added back to stock.</div>
        </div>
      )}
      <input value={remarks} onChange={(e) => setRemarks(e.target.value)} placeholder="Inspection remarks" maxLength={2000} className={inp} />
      <button onClick={save} disabled={saving} className="px-4 py-1.5 text-sm font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-50 flex items-center gap-1.5">
        {saving && <Loader2 size={13} className="animate-spin" />} {saved ? "Revise inspection" : "Save inspection"}
      </button>
    </div>
  );
}

// ---------------------------------------------------------------- one return
function ReturnDetail({ guid, onClose, onChanged }) {
  const carrier = useCarrierStatuses();
  const [d, setD] = useState(null);
  const [recv, setRecv] = useState({ qtyReceived: 1, receivedBy: "", packagingCondition: "", productCondition: "" });
  // The product that came back: the one that was sent, unless "different product" is ticked.
  const [diff, setDiff] = useState({ on: false, variantId: "", label: "", note: "" });
  const [openInspect, setOpenInspect] = useState(null);
  const [saving, setSaving] = useState(false);
  const fileRef = useRef(null);
  // One key per receipt form: a double click or a retry sends the same key, so the receipt is counted once.
  const [firstKey] = useState(() => (typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : String(Date.now())));
  const keyRef = useRef(firstKey);

  const load = useCallback(async () => {
    try { setD(await ecomOrderService.getReturn(guid)); } catch (err) { Swal.fire("Error", errMsg(err, "Failed to load the return"), "error"); onClose(); }
  }, [guid, onClose]);
  useEffect(() => { const t = setTimeout(load, 0); return () => clearTimeout(t); }, [load]);

  const run = async (fn, okText) => {
    setSaving(true);
    try {
      await fn();
      if (okText) Swal.fire({ toast: true, position: "top-end", icon: "success", title: okText, showConfirmButton: false, timer: 1500 });
      await load();
      onChanged();
    } catch (err) {
      Swal.fire("Error", errMsg(err, "Failed"), "error");
    } finally {
      setSaving(false);
    }
  };

  const addReceipt = () => run(async () => {
    if (diff.on && !diff.variantId && !diff.note.trim()) throw new Error("Choose the product that came back, or write what it is.");
    await ecomOrderService.receiveReturn(guid, {
      ...recv, qtyReceived: Number(recv.qtyReceived), idempotencyKey: keyRef.current,
      ...(diff.on ? { receivedVariantId: diff.variantId || undefined, receivedProductNote: diff.note.trim() || undefined } : {}),
    });
    keyRef.current = crypto.randomUUID ? crypto.randomUUID() : String(Date.now());
    setRecv({ qtyReceived: 1, receivedBy: "", packagingCondition: "", productCondition: "" });
    setDiff({ on: false, variantId: "", label: "", note: "" });
  }, "Receipt recorded");

  const upload = (e, receiptGuid) => {
    const files = [...(e.target.files || [])];
    e.target.value = "";
    if (files.length) run(() => ecomOrderService.attachToReturn(guid, files, receiptGuid), "Attached");
  };

  if (!d) return <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40"><Loader2 className="animate-spin text-white" size={28} /></div>;
  const r = d.return;
  const stillExpected = Math.max(0, r.expectedQty - d.calc.received);

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 p-4 overflow-y-auto">
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-6xl my-6">
        <div className="flex items-start justify-between px-5 py-3 border-b border-slate-100">
          <div>
            <h3 className="text-base font-bold text-slate-800 font-mono">{r.returnAwb}</h3>
            <p className="text-xs text-slate-500">Order {r.orderId} · outbound AWB {r.outboundAwb || "-"} · {r.itemName} · {r.variantName}</p>
          </div>
          <button onClick={onClose} className="p-1 text-slate-400 hover:text-slate-600"><X size={18} /></button>
        </div>
        <div className="p-5 space-y-5">
          <div className="flex flex-wrap items-center gap-3">
            <StatusBadge status={d.calc.returnStatus} />
            <span className="text-xs text-slate-500">Sent {r.sentQty || r.quantity} · expected back {r.expectedQty} · received {d.calc.received} · good {d.calc.good} · damaged {d.calc.damaged} · wrong {d.calc.wrong}{d.calc.missing ? ` · missing ${d.calc.missing}` : ""}</span>
            <select value={r.carrierStatus} onChange={(e) => run(() => ecomOrderService.updateReturn(guid, { carrierStatus: e.target.value }))} className="ml-auto px-2 py-1 text-xs border border-slate-300 rounded-lg">
              {carrier.options.map((o) => <option key={o.code} value={o.code}>{o.name}</option>)}
              {!carrier.options.some((o) => o.code === r.carrierStatus) && <option value={r.carrierStatus}>{carrier.nameOf(r.carrierStatus)}</option>}
            </select>
            <button onClick={() => run(() => ecomOrderService.updateReturn(guid, { closed: !r.closed }), r.closed ? "Reopened" : "Closed")}
              title={r.closed ? "Reopen" : "Close: units that never came back count as missing"} className="inline-flex items-center gap-1 px-3 py-1 text-xs font-semibold border border-slate-200 rounded-lg hover:bg-slate-50">
              {r.closed ? <Unlock size={12} /> : <Lock size={12} />} {r.closed ? "Reopen" : "Close return"}
            </button>
          </div>

          <section>
            <h4 className="text-xs font-bold text-slate-500 uppercase mb-2">Received</h4>
            <div className="space-y-2">
              {d.receipts.length === 0 && <div className="text-sm text-slate-400">Nothing received yet.</div>}
              {d.receipts.map((x) => (
                <div key={x.guid} className="border border-slate-200 rounded-xl p-3">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                    <PackageCheck size={15} className="text-slate-400" />
                    <b>{x.qtyReceived} unit(s)</b>
                    <span className="text-slate-700">{x.differentProduct ? (x.receivedItemName ? `${x.receivedItemName} ${x.receivedVariantName || ""}` : x.receivedProductNote || "Different product") : `${r.itemName} ${r.variantName || ""}`}</span>
                    {x.differentProduct && <span className="text-[11px] font-bold text-orange-700 bg-orange-50 border border-orange-200 rounded-md px-1.5 py-0.5">Different product</span>}
                    <span className="text-xs text-slate-500">{when(x.receivedAt)} · {x.receivedBy}{x.packagingCondition ? ` · packaging: ${x.packagingCondition}` : ""}{x.productCondition ? ` · ${x.productCondition}` : ""}</span>
                    <span className="ml-auto flex items-center gap-2">
                      {x.inspected
                        ? <span className="text-xs text-emerald-700">Inspected: {x.qtyGood} good · {x.qtyDamaged} damaged · {x.qtyWrong} wrong</span>
                        : <span className="text-xs font-semibold text-amber-700 inline-flex items-center gap-1"><AlertTriangle size={12} /> Not inspected</span>}
                      <button onClick={() => setOpenInspect(openInspect === x.guid ? null : x.guid)} className="text-xs font-semibold text-indigo-600 hover:underline">{x.inspected ? "Revise" : "Inspect"}</button>
                      <label className="cursor-pointer text-slate-400 hover:text-indigo-600" title="Attach a photo"><Paperclip size={15} /><input type="file" multiple accept="image/png,image/jpeg,image/webp,application/pdf" className="hidden" onChange={(e) => upload(e, x.guid)} /></label>
                    </span>
                  </div>
                  {x.differentProduct && <div className="text-xs text-orange-700 mt-1">Sent: {r.itemName} {r.variantName}{x.receivedItemName && x.receivedProductNote ? ` · note: ${x.receivedProductNote}` : ""}</div>}
                  {x.inspected && x.remarks && <div className="text-xs text-slate-500 mt-1 italic">“{x.remarks}”</div>}
                  {x.inspected && x.serials?.length > 0 && <div className="mt-1 flex flex-wrap gap-1">{x.serials.map((s, n) => <span key={n} className={`text-[11px] font-mono px-1.5 py-0.5 rounded border ${s.result === "wrong" ? "bg-red-50 text-red-700 border-red-200" : s.result === "damaged" ? "bg-orange-50 text-orange-700 border-orange-200" : "bg-emerald-50 text-emerald-700 border-emerald-200"}`}>{s.serialNumber} · {s.result}</span>)}</div>}
                  {openInspect === x.guid && <InspectionForm key={`${x.guid}-${x.inspectedAt}`} receipt={x} isSerialized={!!r.isSerialized} onSaved={() => { setOpenInspect(null); load(); onChanged(); }} />}
                </div>
              ))}
            </div>
            {!r.closed && stillExpected > 0 && (
              <div className="mt-3 border border-slate-200 rounded-xl p-3 bg-slate-50/60">
                <div className="mb-3">
                  <div className="text-[11px] font-semibold text-slate-600 mb-1">Product that came back</div>
                  {!diff.on ? (
                    <div className="flex flex-wrap items-center gap-3">
                      <span className="text-sm font-semibold text-slate-800 bg-white border border-slate-200 rounded-lg px-3 py-1.5">{r.itemName} <span className="text-slate-500 font-normal">{r.variantName}</span></span>
                      <span className="text-xs text-slate-500">(the product that was sent)</span>
                      <button type="button" onClick={() => setDiff({ ...diff, on: true })} className="text-xs font-semibold text-orange-700 hover:underline">A different product came back</button>
                    </div>
                  ) : (
                    <div className="space-y-2 bg-orange-50/60 border border-orange-200 rounded-lg p-3">
                      <div className="flex items-center justify-between text-xs text-orange-800"><b>Different product came back</b><button type="button" onClick={() => setDiff({ on: false, variantId: "", label: "", note: "" })} className="font-semibold hover:underline">Same as sent</button></div>
                      {diff.variantId ? (
                        <div className="flex items-center gap-2 text-sm"><span className="font-semibold text-slate-800">{diff.label}</span><button type="button" onClick={() => setDiff({ ...diff, variantId: "", label: "" })} className="text-xs text-indigo-600 hover:underline">change</button></div>
                      ) : <ReceivedProductPicker onPick={(p) => setDiff({ ...diff, variantId: p.id, label: p.label })} />}
                      <input value={diff.note} onChange={(e) => setDiff({ ...diff, note: e.target.value })} maxLength={255} placeholder="What it is (use this when the product is not in Item Master)" className={inp} />
                      <p className="text-[11px] text-orange-800">All units of this receipt will count as Wrong product, and nothing goes back into stock.</p>
                    </div>
                  )}
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 items-end">
                <label className="text-[11px] font-semibold text-slate-600">Quantity received (max {stillExpected})
                  <input type="number" min={1} max={stillExpected} value={recv.qtyReceived} onChange={(e) => setRecv({ ...recv, qtyReceived: e.target.value })} className={`${inp} mt-1`} />
                </label>
                <label className="text-[11px] font-semibold text-slate-600">Received by
                  <input value={recv.receivedBy} onChange={(e) => setRecv({ ...recv, receivedBy: e.target.value })} placeholder="(you)" className={`${inp} mt-1`} />
                </label>
                <label className="text-[11px] font-semibold text-slate-600">Packaging
                  <input value={recv.packagingCondition} onChange={(e) => setRecv({ ...recv, packagingCondition: e.target.value })} placeholder="e.g. box torn" className={`${inp} mt-1`} />
                </label>
                <button onClick={addReceipt} disabled={saving} className="px-3 py-1.5 text-sm font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-50 flex items-center justify-center gap-1.5">
                  {saving ? <Loader2 size={13} className="animate-spin" /> : <Plus size={14} />} Record receipt
                </button>
                </div>
              </div>
            )}
          </section>

          <section>
            <div className="flex items-center justify-between mb-2">
              <h4 className="text-xs font-bold text-slate-500 uppercase">Photos &amp; documents</h4>
              <label className="cursor-pointer text-xs font-semibold text-indigo-600 hover:underline inline-flex items-center gap-1"><Paperclip size={13} /> Add
                <input ref={fileRef} type="file" multiple accept="image/png,image/jpeg,image/webp,application/pdf" className="hidden" onChange={(e) => upload(e, null)} />
              </label>
            </div>
            {d.attachments.length === 0 ? <div className="text-sm text-slate-400">None. Photos of damaged or wrong items are kept permanently.</div> : (
              <div className="flex flex-wrap gap-2">
                {d.attachments.map((a) => (
                  <button key={a.guid} onClick={() => ecomOrderService.openAttachment(a.guid).catch((err) => Swal.fire("Error", errMsg(err, "Could not open"), "error"))}
                    className="inline-flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-indigo-50"><ExternalLink size={12} /> {a.originalName.slice(0, 28)}</button>
                ))}
              </div>
            )}
          </section>

          <section>
            <h4 className="text-xs font-bold text-slate-500 uppercase mb-2">History</h4>
            <div className="max-h-44 overflow-y-auto border border-slate-100 rounded-lg divide-y divide-slate-50">
              {d.history.map((h, i) => (
                <div key={i} className="px-3 py-1.5 text-xs text-slate-600 flex flex-wrap gap-x-3">
                  <span className="font-semibold">{h.action.replace(/_/g, " ")}</span>
                  {(h.oldValue || h.newValue) && <span className="text-slate-500">{h.oldValue ? `${h.oldValue} → ` : ""}{h.newValue || ""}</span>}
                  <span className="ml-auto text-slate-400">{h.actedBy} · {when(h.actedAt)}</span>
                </div>
              ))}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- the screen
export default function Returns() {
  const carrier = useCarrierStatuses();
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [data, setData] = useState({ data: [], total: 0, pages: 1, cards: {} });
  const [loading, setLoading] = useState(true);
  const [showRegister, setShowRegister] = useState(false);
  const [openGuid, setOpenGuid] = useState(null);
  const [showDeleted, setShowDeleted] = useState(false);
  const [busyGuid, setBusyGuid] = useState(null);
  const canDelete = canDeleteEcom("ecomReturns");

  const load = useCallback(async () => {
    setLoading(true);
    try { setData(await ecomOrderService.listReturns({ q, status, page, pageSize, deleted: showDeleted })); } catch (err) { Swal.fire("Error", errMsg(err, "Failed to load returns"), "error"); } finally { setLoading(false); }
  }, [q, status, page, pageSize, showDeleted]);
  useEffect(() => { const t = setTimeout(load, 250); return () => clearTimeout(t); }, [load]);
  useEffect(() => {
    const t = setTimeout(() => { const p = new URLSearchParams(window.location.search).get("q"); if (p) setQ(p); }, 0);
    return () => clearTimeout(t);
  }, []);

  const removeReturn = async (r) => {
    if (!(await confirmSoftDelete({ title: `Delete return ${r.returnAwb}?`, text: "It is hidden and no longer counts against the quantity that can be returned. Not possible once goods were received. You can restore it from Deleted." }))) return;
    setBusyGuid(r.guid);
    await runAction(() => ecomOrderService.deleteReturn(r.guid), { ok: "Return deleted", failTitle: "Could not delete the return" });
    setBusyGuid(null);
    load();
  };
  const restoreReturn = async (r) => {
    setBusyGuid(r.guid);
    await runAction(() => ecomOrderService.restoreReturn(r.guid), { ok: "Return restored", failTitle: "Could not restore the return" });
    setBusyGuid(null);
    load();
  };

  return (
    <div className="p-4 md:p-6 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-indigo-100 flex items-center justify-center"><RotateCcw size={20} className="text-indigo-600" /></div>
          <div>
            <h1 className="text-2xl font-extrabold tracking-tight text-slate-800">E-commerce Returns</h1>
            <p className="text-xs text-slate-500">Register a return AWB, record what arrived, inspect it. Good units go back into stock; the sent serials are checked one by one.</p>
          </div>
        </div>
        <button onClick={() => setShowRegister(true)} className="flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700"><Plus size={16} /> Register return</button>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
        {CARDS.map((c) => (
          <button key={c.key} onClick={() => { setStatus(c.status === status ? "" : c.status); setPage(1); }} disabled={!c.status}
            className={`text-left rounded-xl border px-3 py-2 transition-colors ${c.status && c.status === status ? "bg-indigo-600 border-indigo-600 text-white" : "bg-white border-slate-200 hover:bg-slate-50"} ${!c.status ? "cursor-default" : ""}`}>
            <div className="text-xl font-bold">{data.cards?.[c.key] ?? 0}</div>
            <div className={`text-[11px] ${c.status && c.status === status ? "text-indigo-100" : "text-slate-500"}`}>{c.label}</div>
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative w-full sm:w-80">
          <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
          <input value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} placeholder="Search return AWB, Order ID, outbound AWB, SKU" className={`${inp} pl-8 py-2`} />
        </div>
        {(canDelete || data.deletedCount > 0) && <DeletedToggle active={showDeleted} count={data.deletedCount} onChange={(v) => { setShowDeleted(v); setStatus(""); setPage(1); }} />}
      </div>

      <div className="border border-slate-200 rounded-2xl overflow-hidden bg-white shadow-sm">
        <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-xs text-slate-500 uppercase">
            <tr>
              <th className="py-2.5 px-3 text-xs font-bold text-slate-500 uppercase tracking-wider text-center w-14">#</th>
              <th className="text-left px-3 py-2.5">Return AWB</th>
              <th className="text-left px-3 py-2.5">Order</th>
              <th className="text-left px-3 py-2.5">Product</th>
              <th className="text-right px-3 py-2.5">Expected / received</th>
              <th className="text-left px-3 py-2.5">Status</th>
              <th className="text-left px-3 py-2.5">Carrier</th>
              <th className="text-right px-3 py-2.5 w-28">Actions</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={8} className="px-3 py-10 text-center text-slate-400"><Loader2 className="inline animate-spin" size={18} /></td></tr>
            ) : data.data.length === 0 ? (
              <tr><td colSpan={8} className="px-3 py-10 text-center text-slate-400">{showDeleted ? "No deleted returns." : "No returns yet. Use Register return when a parcel is on its way back."}</td></tr>
            ) : data.data.map((r, idx) => (
              <tr key={r.guid} onClick={() => !showDeleted && setOpenGuid(r.guid)} className={`border-t border-slate-100 align-top ${showDeleted ? "bg-red-50/30" : "hover:bg-indigo-50/40 cursor-pointer"}`}>
                <td className="px-3 py-2.5 text-xs font-semibold text-slate-400 text-center">{(page - 1) * pageSize + idx + 1}</td>
                <td className="px-3 py-2.5 font-mono text-xs font-semibold text-slate-700">{r.returnAwb}{r.closed && <span className="ml-1.5 text-[10px] font-sans text-slate-400">closed</span>}</td>
                <td className="px-3 py-2.5 font-mono text-xs"><div>{r.orderId}</div><div className="text-slate-400">{r.outboundAwb || ""}</div></td>
                <td className="px-3 py-2.5 text-xs text-slate-600 max-w-xs"><div className="truncate">{r.itemName || r.description}</div><div className="text-slate-400 truncate">{r.variantName}</div></td>
                <td className="px-3 py-2.5 text-right text-xs text-slate-600">{r.expectedQty} / {r.received}</td>
                <td className="px-3 py-2.5"><StatusBadge status={r.returnStatus} /></td>
                <td className="px-3 py-2.5 text-xs text-slate-500">{carrier.nameOf(r.carrierStatus)}</td>
                <td className="px-3 py-2.5 text-right whitespace-nowrap">
                  {showDeleted ? (
                    <div className="flex flex-col items-end gap-1">
                      <span className="text-[11px] text-slate-400">{deletedNote(r)}</span>
                      {canDelete && <RestoreButton busy={busyGuid === r.guid} onClick={() => restoreReturn(r)} />}
                    </div>
                  ) : canDelete ? <DeleteButton busy={busyGuid === r.guid} onClick={() => removeReturn(r)} title="Delete return" /> : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
        <Pagination currentPage={page} pageSize={pageSize} totalRecords={data.total} onPageChange={setPage} onPageSizeChange={(n) => { setPageSize(n); setPage(1); }} />
      </div>

      {showRegister && <RegisterModal onClose={() => setShowRegister(false)} onDone={() => { setShowRegister(false); load(); }} />}
      {openGuid && <ReturnDetail guid={openGuid} onClose={() => setOpenGuid(null)} onChanged={load} />}
    </div>
  );
}
