"use client";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { Loader2, X, AlertTriangle, CheckCircle2, ExternalLink, Save, Link2, Trash2, Printer, Download, FileText, Plus } from "lucide-react";
import Swal from "sweetalert2";
import { ecomOrderService } from "@/lib/services/ecomOrderService";
import { getStoredUser } from "@/lib/client/auth";
import { deleteEcomOrder, canDeleteOrders } from "./softDelete";
import { formatRemaining } from "./Uploads";

const errMsg = (err, fallback) => err?.response?.data?.message || err?.message || fallback;
const money = (v) => (v == null ? "-" : `₹${Number(v).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`);
const dateOnly = (v) => (v ? String(v).slice(0, 10) : "");
const inp = "w-full px-3 py-2 text-sm border border-slate-300 rounded-lg outline-none focus:ring-2 focus:ring-indigo-500";

// The order's own pages (label + invoice) shown next to the form, so a missing Order ID, AWB or product can be
// typed in while looking at the label.
function DocumentPanel({ guid }) {
  const [docs, setDocs] = useState(null);
  const [active, setActive] = useState(0);
  const [view, setView] = useState({ url: null, mime: null, loading: false });
  const frame = useRef(null);

  useEffect(() => {
    let alive = true;
    ecomOrderService.orderDocs(guid).then((d) => { if (alive) setDocs(d); }).catch(() => { if (alive) setDocs([]); });
    return () => { alive = false; };
  }, [guid]);

  const doc = docs?.[active];
  useEffect(() => {
    if (!doc) return undefined;
    let alive = true;
    let url = null;
    const t = setTimeout(() => setView({ url: null, mime: null, loading: true }), 0);
    ecomOrderService.orderDocBlob(doc.guid)
      .then((b) => { url = b.url; if (alive) setView({ url: b.url, mime: b.mime, loading: false }); else URL.revokeObjectURL(b.url); })
      .catch(() => { if (alive) setView({ url: null, mime: null, loading: false }); });
    return () => { alive = false; clearTimeout(t); if (url) URL.revokeObjectURL(url); };
  }, [doc]);

  if (docs === null) return <div className="p-10 text-center text-slate-400"><Loader2 className="inline animate-spin" size={18} /></div>;
  if (docs.length === 0) {
    return (
      <div className="p-6 text-center text-sm text-slate-400 border border-dashed border-slate-200 rounded-xl">
        <FileText size={28} className="mx-auto mb-2 text-slate-300" />
        No document for this order. It was read before documents were saved and its uploaded file has expired.
      </div>
    );
  }

  const print = () => { try { frame.current?.contentWindow?.focus(); frame.current?.contentWindow?.print(); } catch { if (view.url) window.open(view.url, "_blank"); } };
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex gap-1 flex-wrap">
          {docs.map((d, n) => (
            <button key={d.guid} onClick={() => setActive(n)} className={`px-2.5 py-1 text-xs font-semibold rounded-lg border ${active === n ? "bg-indigo-600 text-white border-indigo-600" : "bg-white text-slate-600 border-slate-200"}`}>
              Document {docs.length > 1 ? n + 1 : ""} · page{d.pages.length > 1 ? "s" : ""} {d.pages.join(", ")}
            </button>
          ))}
        </div>
        <div className="ml-auto flex gap-1">
          <button onClick={() => view.url && window.open(view.url, "_blank")} disabled={!view.url} title="Open in a new tab" className="p-1.5 rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50 disabled:opacity-40"><ExternalLink size={15} /></button>
          <button onClick={print} disabled={!view.url} title="Print" className="p-1.5 rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50 disabled:opacity-40"><Printer size={15} /></button>
          <a href={view.url || undefined} download={doc?.originalName} title="Download" className={`p-1.5 rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50 ${view.url ? "" : "opacity-40 pointer-events-none"}`}><Download size={15} /></a>
        </div>
      </div>
      <div className="border border-slate-200 rounded-xl overflow-hidden bg-slate-100 h-[70vh] lg:h-[calc(100vh-14rem)] min-h-[420px]">
        {view.loading ? (
          <div className="h-full flex items-center justify-center text-slate-400"><Loader2 className="animate-spin" size={22} /></div>
        ) : !view.url ? (
          <div className="h-full flex items-center justify-center text-sm text-slate-400">The document could not be loaded.</div>
        ) : view.mime === "application/pdf" ? (
          <iframe ref={frame} src={view.url} title="Order document" className="w-full h-full bg-white" />
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={view.url} alt="Order document" className="w-full h-full object-contain bg-white" />
        )}
      </div>
    </div>
  );
}

export default function OrderDetailModal({ guid, skuOptions, onClose, onChanged }) {
  const currentUser = getStoredUser();
  const canDelete = canDeleteOrders();
  const [detail, setDetail] = useState(null);
  const [form, setForm] = useState({ orderId: "", awb: "", dispatchDate: "", customerName: "" });
  const [newItem, setNewItem] = useState({ description: "", quantity: 1 });
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const d = await ecomOrderService.getOrder(guid);
      setDetail(d);
      setForm({ orderId: d.order.orderId || "", awb: d.order.awb || "", dispatchDate: dateOnly(d.order.dispatchDate), customerName: d.order.customerName || "" });
    } catch (err) {
      Swal.fire("Error", errMsg(err, "Failed to load the order"), "error");
      onClose();
    }
  }, [guid, onClose]);

  useEffect(() => { const t = setTimeout(load, 0); return () => clearTimeout(t); }, [load]);

  const save = async (payload, okText) => {
    setSaving(true);
    try {
      await ecomOrderService.updateOrder(guid, payload);
      if (okText) Swal.fire({ toast: true, position: "top-end", icon: "success", title: okText, showConfirmButton: false, timer: 1500 });
      await load();
      onChanged();
    } catch (err) {
      Swal.fire("Error", errMsg(err, "Could not save"), "error");
    } finally {
      setSaving(false);
    }
  };

  const addProduct = async () => {
    if (!newItem.description.trim()) return Swal.fire("Product name needed", "Type the product name from the invoice.", "info");
    await save({ addItem: { description: newItem.description, quantity: Number(newItem.quantity) || 1 } }, "Product added");
    setNewItem({ description: "", quantity: 1 });
  };

  const removeOrder = async () => {
    if (!(await deleteEcomOrder({ guid, orderId: detail.order.orderId, isStocked: !!detail.order.stockOutId }))) return;
    onChanged();
    onClose();
  };

  const openFile = async (fileGuid) => {
    try { await ecomOrderService.openFile(fileGuid); } catch (err) { Swal.fire("Cannot open file", errMsg(err, "The file is no longer available"), "info"); }
  };

  const o = detail?.order;
  const missing = detail ? [!o.orderId && "Order ID", !o.awb && "AWB", detail.items.length === 0 && "Product"].filter(Boolean) : [];
  const stocked = !!o?.stockOutId;

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 p-4 overflow-y-auto">
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-7xl my-6">
        <div className="flex items-center justify-between px-5 py-3 border-b border-slate-100">
          <h3 className="text-base font-bold text-slate-800">Order {o?.orderId || "(Order ID not read)"}</h3>
          <div className="flex items-center gap-2">
            {detail && canDelete && (
              <button onClick={removeOrder} className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-red-600 border border-red-200 rounded-lg hover:bg-red-50"><Trash2 size={13} /> Delete order</button>
            )}
            <button onClick={onClose} className="p-1 text-slate-400 hover:text-slate-600"><X size={18} /></button>
          </div>
        </div>
        {!detail ? (
          <div className="p-10 text-center text-slate-400"><Loader2 className="inline animate-spin" size={20} /></div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-5 p-5">
            <div className="space-y-5 min-w-0">
              {missing.length > 0 && !stocked && (
                <div className="flex items-start gap-2 text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-4 py-3">
                  <AlertTriangle size={18} className="shrink-0 mt-0.5" />
                  <div>
                    <b>Could not read: {missing.join(", ")}.</b>
                    <div className="text-xs mt-0.5">Look at the document on the right and type them in. The order leaves review as soon as it has an Order ID, an AWB and a product.</div>
                  </div>
                </div>
              )}

              <section>
                <h4 className="text-xs font-bold text-slate-500 uppercase mb-2">Order details</h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="text-xs font-semibold text-slate-600">Order ID
                    <input value={form.orderId} onChange={(e) => setForm({ ...form, orderId: e.target.value })} disabled={stocked} className={`${inp} mt-1 font-mono ${!form.orderId ? "border-amber-300 bg-amber-50/40" : ""}`} placeholder="404-1234567-1234567" />
                  </label>
                  <label className="text-xs font-semibold text-slate-600">AWB
                    <input value={form.awb} onChange={(e) => setForm({ ...form, awb: e.target.value })} disabled={stocked} className={`${inp} mt-1 font-mono uppercase ${!form.awb ? "border-amber-300 bg-amber-50/40" : ""}`} />
                  </label>
                  <label className="text-xs font-semibold text-slate-600">Dispatch date
                    <input type="date" value={form.dispatchDate} onChange={(e) => setForm({ ...form, dispatchDate: e.target.value })} disabled={stocked} className={`${inp} mt-1`} />
                  </label>
                  <label className="text-xs font-semibold text-slate-600">Customer name
                    <input value={form.customerName} onChange={(e) => setForm({ ...form, customerName: e.target.value })} disabled={stocked} className={`${inp} mt-1`} />
                  </label>
                </div>
                <div className="flex items-center justify-between mt-3">
                  <div className="text-xs text-slate-500">Invoice total {money(o.invoiceTotal)} · Shipping {money(o.shippingCharges)}</div>
                  {!stocked && (
                    <button disabled={saving} onClick={() => save(form, "Order saved")}
                      className="flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-50">
                      {saving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />} Save details
                    </button>
                  )}
                </div>
              </section>

              <section>
                <h4 className="text-xs font-bold text-slate-500 uppercase mb-2">Items ordered</h4>
                <div className="space-y-2">
                  {detail.items.length === 0 && <div className="text-sm text-slate-400">No product was read for this order. Add it below.</div>}
                  {detail.items.map((it) => (
                    <div key={it.guid} className="border border-slate-200 rounded-xl p-3 space-y-2">
                      <div className="text-sm font-medium text-slate-700">{it.description}</div>
                      <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500">
                        <span>ASIN <span className="font-mono">{it.asin || "-"}</span></span>
                        <span>Total {money(it.totalAmount)}</span>
                        <label className="flex items-center gap-1">Qty
                          <input type="number" min={1} defaultValue={it.quantity} disabled={stocked}
                            onBlur={(e) => Number(e.target.value) !== it.quantity && save({ item: { guid: it.guid, quantity: e.target.value } }, "Quantity saved")}
                            className="w-16 px-2 py-1 border border-slate-300 rounded-md text-xs" />
                        </label>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <select value={it.skuGuid || ""} disabled={stocked} onChange={(e) => e.target.value && save({ item: { guid: it.guid, skuGuid: e.target.value } }, "SKU linked")}
                          className="px-2 py-1.5 text-xs border border-slate-300 rounded-lg max-w-xs">
                          <option value="">— choose SKU —</option>
                          {skuOptions.map((s) => <option key={s.guid} value={s.guid}>{s.sku} · {s.productName.slice(0, 40)}</option>)}
                        </select>
                        {it.linked ? (
                          <span className="inline-flex items-center gap-1 text-xs text-emerald-700"><CheckCircle2 size={13} /> {it.itemName} · {it.variantName}</span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-xs font-semibold text-orange-700 bg-orange-50 border border-orange-200 rounded-full px-2 py-0.5">
                            <Link2 size={12} /> {it.skuGuid ? "SKU not linked to an item (SKU Master)" : "SKU needed"}
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                  {!stocked && (
                    <div className="flex flex-wrap items-end gap-2 border border-dashed border-slate-300 rounded-xl p-3">
                      <label className="flex-1 min-w-[12rem] text-[11px] font-semibold text-slate-600">Add a product
                        <input value={newItem.description} onChange={(e) => setNewItem({ ...newItem, description: e.target.value })} placeholder="Product name as on the invoice" className={`${inp} mt-1`} />
                      </label>
                      <label className="w-20 text-[11px] font-semibold text-slate-600">Qty
                        <input type="number" min={1} value={newItem.quantity} onChange={(e) => setNewItem({ ...newItem, quantity: e.target.value })} className={`${inp} mt-1`} />
                      </label>
                      <button onClick={addProduct} disabled={saving} className="flex items-center gap-1.5 px-3 py-2 text-sm font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-lg hover:bg-indigo-100 disabled:opacity-50"><Plus size={14} /> Add</button>
                    </div>
                  )}
                </div>
              </section>

              {detail.files.length > 0 && (
                <section>
                  <h4 className="text-xs font-bold text-slate-500 uppercase mb-2">Uploaded files</h4>
                  <div className="space-y-1">
                    {detail.files.map((f) => (
                      <div key={`${f.guid}-${f.pageNo}`} className="flex items-center justify-between text-sm border border-slate-100 rounded-lg px-3 py-1.5">
                        <span className="truncate text-slate-600">{f.originalName} · page {f.pageNo}</span>
                        <span className="flex items-center gap-2 shrink-0">
                          <span className="text-xs text-slate-400">{f.available ? formatRemaining(f.remainingSeconds) : "Expired"}</span>
                          <button disabled={!f.available} onClick={() => openFile(f.guid)} className="p-1 text-slate-500 hover:text-indigo-600 disabled:opacity-30"><ExternalLink size={14} /></button>
                        </span>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              <section>
                <h4 className="text-xs font-bold text-slate-500 uppercase mb-2">History</h4>
                <div className="max-h-48 overflow-y-auto border border-slate-100 rounded-lg divide-y divide-slate-50">
                  {detail.history.map((h, i) => (
                    <div key={i} className="px-3 py-1.5 text-xs text-slate-600 flex flex-wrap gap-x-3">
                      <span className="font-semibold">{h.action.replace(/_/g, " ")}</span>
                      {(h.oldValue || h.newValue) && <span className="text-slate-500">{h.oldValue ? `${h.oldValue} → ` : ""}{h.newValue || ""}</span>}
                      <span className="ml-auto text-slate-400">{h.actedBy} · {new Date(h.actedAt).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}</span>
                    </div>
                  ))}
                </div>
              </section>
            </div>

            <div className="min-w-0 lg:sticky lg:top-4 self-start">
              <h4 className="text-xs font-bold text-slate-500 uppercase mb-2">Order document</h4>
              <DocumentPanel guid={guid} />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
