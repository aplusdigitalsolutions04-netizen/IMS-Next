"use client";
import React, { useCallback, useEffect, useState } from "react";
import { Package, Loader2, Search, AlertTriangle, CheckCircle2, Link2 } from "lucide-react";
import Swal from "sweetalert2";
import { ecomOrderService } from "@/lib/services/ecomOrderService";
import Pagination from "@/components/common/Pagination";
import OrderDetailModal from "./OrderDetailModal";
import { canDeleteOrders, deleteEcomOrder, restoreEcomOrder, DeleteButton, DeletedToggle, RestoreButton, deletedNote } from "./softDelete";

const errMsg = (err, fallback) => err?.response?.data?.message || err?.message || fallback;
const money = (v) => (v == null ? "-" : `₹${Number(v).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`);
const dateOnly = (v) => (v ? String(v).slice(0, 10) : "");

const FILTERS = [
  { key: "", label: "All", countKey: "total" },
  { key: "review", label: "Needs review", countKey: "review" },
  { key: "sku", label: "SKU needed", countKey: "sku" },
  { key: "ready", label: "Ready", countKey: "ready" },
  { key: "stocked", label: "Stocked out", countKey: "stocked" },
];

const STATE = {
  review: { label: "Needs review", cls: "bg-amber-50 text-amber-700 border-amber-200", Icon: AlertTriangle },
  sku: { label: "SKU needed", cls: "bg-orange-50 text-orange-700 border-orange-200", Icon: Link2 },
  ready: { label: "Ready", cls: "bg-emerald-50 text-emerald-700 border-emerald-200", Icon: CheckCircle2 },
  stocked: { label: "Stocked out", cls: "bg-indigo-50 text-indigo-700 border-indigo-200", Icon: CheckCircle2 },
};

function StateBadge({ state }) {
  const st = STATE[state] || STATE.review;
  return (
    <span className={`inline-flex items-center gap-1 text-xs font-semibold border rounded-full px-2 py-0.5 ${st.cls}`}>
      <st.Icon size={12} /> {st.label}
    </span>
  );
}

export default function Shipments() {
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [data, setData] = useState({ data: [], total: 0, pages: 1, counts: { total: 0, review: 0, sku: 0, ready: 0, stocked: 0 } });
  const [loading, setLoading] = useState(true);
  const [openGuid, setOpenGuid] = useState(null);
  const [skuOptions, setSkuOptions] = useState([]);
  const [showDeleted, setShowDeleted] = useState(false);
  const [uploadFilter, setUploadFilter] = useState("");
  const [busyGuid, setBusyGuid] = useState(null);
  const canDelete = canDeleteOrders();

  useEffect(() => {
    const t = setTimeout(() => { const sp = new URLSearchParams(window.location.search); const p = sp.get("q"); if (p) setQ(p); const u = sp.get("upload"); if (u) setUploadFilter(u); }, 0);
    return () => clearTimeout(t);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await ecomOrderService.listOrders({ q, status, page, pageSize, deleted: showDeleted, upload: uploadFilter }));
    } catch (err) {
      Swal.fire("Error", errMsg(err, "Failed to load orders"), "error");
    } finally {
      setLoading(false);
    }
  }, [q, status, page, pageSize, showDeleted, uploadFilter]);

  useEffect(() => {
    const t = setTimeout(load, 250);
    return () => clearTimeout(t);
  }, [load]);

  // The Uploads screen reads files in the background, so new orders can appear while this page is open.
  useEffect(() => {
    const t = setInterval(() => { if (!document.hidden && !openGuid) load(); }, 15000);
    return () => clearInterval(t);
  }, [load, openGuid]);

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

  const refreshSkus = useCallback(() => ecomOrderService.skuOptions().then(setSkuOptions).catch(() => {}), []);
  useEffect(() => { refreshSkus(); }, [refreshSkus]);

  return (
    <div className="p-4 md:p-6 space-y-4">
      <div className="flex items-center gap-3">
        <div className="w-10 h-10 rounded-xl bg-indigo-100 flex items-center justify-center"><Package size={20} className="text-indigo-600" /></div>
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-slate-800">E-commerce Shipments</h1>
          <p className="text-xs text-slate-500">Orders read from the uploaded label PDFs. An order is Ready when every product is linked to an Item Master item.</p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative w-full sm:w-80">
          <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
          <input value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} placeholder="Search Order ID, AWB, product, SKU, ASIN"
            className="w-full pl-8 pr-3 py-2 text-sm border border-slate-300 rounded-lg outline-none focus:ring-2 focus:ring-indigo-500" />
        </div>
        <div className={`flex flex-wrap gap-1.5 ${showDeleted ? "opacity-40 pointer-events-none" : ""}`}>
          {FILTERS.map((f) => (
            <button key={f.key} onClick={() => { setStatus(f.key); setPage(1); }}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors ${status === f.key ? "bg-indigo-600 text-white border-indigo-600" : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50"}`}>
              {f.label} ({data.counts[f.countKey] || 0})
            </button>
          ))}
        </div>
        {(canDelete || data.counts.deleted > 0) && (
          <DeletedToggle active={showDeleted} count={data.counts.deleted} onChange={(v) => { setShowDeleted(v); setPage(1); }} />
        )}
      </div>

      {uploadFilter && (
        <div className="flex items-center justify-between gap-2 text-sm text-indigo-800 bg-indigo-50 border border-indigo-200 rounded-xl px-4 py-2">
          <span>Showing only the orders read from one uploaded file.</span>
          <button onClick={() => { setUploadFilter(""); setPage(1); }} className="text-xs font-semibold underline">Show all orders</button>
        </div>
      )}

      <div className="border border-slate-200 rounded-2xl overflow-hidden bg-white shadow-sm">
        <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-xs text-slate-500 uppercase">
            <tr>
              <th className="py-2.5 px-3 text-xs font-bold text-slate-500 uppercase tracking-wider text-center w-14">#</th>
              <th className="text-left px-3 py-2.5">Order ID / AWB</th>
              <th className="text-left px-3 py-2.5">Date</th>
              <th className="text-left px-3 py-2.5">Products</th>
              <th className="text-right px-3 py-2.5">Invoice total</th>
              <th className="text-left px-3 py-2.5">Status</th>
              <th className="text-right px-3 py-2.5 w-28">Actions</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={7} className="px-3 py-10 text-center text-slate-400"><Loader2 className="inline animate-spin" size={18} /></td></tr>
            ) : data.data.length === 0 ? (
              <tr><td colSpan={7} className="px-3 py-10 text-center text-slate-400">{showDeleted ? "No deleted orders." : "No orders yet. Upload label PDFs in Daily Uploads."}</td></tr>
            ) : data.data.map((o, idx) => (
              <tr key={o.guid} onClick={() => !showDeleted && setOpenGuid(o.guid)} className={`border-t border-slate-100 align-top ${showDeleted ? "bg-red-50/30" : "hover:bg-indigo-50/40 cursor-pointer"}`}>
                <td className="px-3 py-2.5 text-xs font-semibold text-slate-400 text-center">{(page - 1) * pageSize + idx + 1}</td>
                <td className="px-3 py-2.5 font-mono text-xs">
                  <div className="font-semibold text-slate-700">{o.orderId || <span className="text-amber-600">Order ID missing</span>}</div>
                  <div className="text-slate-400">{o.awb || "no AWB"}</div>
                </td>
                <td className="px-3 py-2.5 text-xs text-slate-500 whitespace-nowrap">{dateOnly(o.dispatchDate) || "-"}</td>
                <td className="px-3 py-2.5 max-w-sm">
                  {o.items.length === 0 ? <span className="text-xs text-slate-400">No product read</span> : o.items.map((it) => (
                    <div key={it.guid} className="flex items-start gap-1.5 mb-0.5">
                      <span className={`mt-1 w-1.5 h-1.5 rounded-full shrink-0 ${it.linked ? "bg-emerald-500" : "bg-orange-400"}`} />
                      <div className="min-w-0 text-xs text-slate-600"><span className="truncate block" title={it.description}>{it.description}</span>
                        <span className="text-slate-400">Qty {it.quantity} · {it.sku || "no SKU"}</span></div>
                    </div>
                  ))}
                </td>
                <td className="px-3 py-2.5 text-right text-xs text-slate-600 whitespace-nowrap">{money(o.invoiceTotal)}</td>
                <td className="px-3 py-2.5"><StateBadge state={o.state} /></td>
                <td className="px-3 py-2.5 text-right whitespace-nowrap">
                  {showDeleted ? (
                    <div className="flex flex-col items-end gap-1">
                      <span className="text-[11px] text-slate-400">{deletedNote(o)}</span>
                      {canDelete && <RestoreButton busy={busyGuid === o.guid} onClick={() => restoreOrder(o)} />}
                    </div>
                  ) : canDelete ? <DeleteButton busy={busyGuid === o.guid} onClick={() => removeOrder(o)} title="Delete order" /> : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
        <Pagination currentPage={page} pageSize={pageSize} totalRecords={data.total} onPageChange={setPage} onPageSizeChange={(n) => { setPageSize(n); setPage(1); }} />
      </div>

      {openGuid && (
        <OrderDetailModal guid={openGuid} skuOptions={skuOptions} onClose={() => setOpenGuid(null)} onChanged={() => { load(); refreshSkus(); }} />
      )}
    </div>
  );
}
