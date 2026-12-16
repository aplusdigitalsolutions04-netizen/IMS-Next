"use client";
import React, { useCallback, useEffect, useState } from "react";
import { History, Loader2, Search, X, Hash, Boxes } from "lucide-react";
import Swal from "sweetalert2";
import api from "@/lib/client/apiClient";
import Pagination from "@/components/common/Pagination";
import ChangesList from "./ChangesList";

const inp = "px-3 py-2 text-sm border border-slate-300 rounded-xl bg-white outline-none focus:ring-2 focus:ring-indigo-500";
const when = (v) => (v ? new Date(v).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "-");
const money = (n) => (n === null || n === undefined ? "" : Number(n).toLocaleString("en-IN"));

const SERIAL_ACTIONS = ["Stock In", "Added", "Re-purchase", "Dispatched", "Returned", "InStock", "Sold", "Damaged", "FBF", "Deleted", "Restored", "ReassignedIn", "ReassignedOut", "Update Serial", "Delete Serial"];
const NON_ACTIONS = ["Stock In", "Stock Out", "Stock Transfer", "Stock added (Item Master)", "Stock batch edited", "Item rate / name changed", "Stock In reverted", "Variant moved to another item", "Low stock level changed"];
const EMPTY = { q: "", action: "", user: "", from: "", to: "" };

export default function StockAudit() {
  const [tab, setTab] = useState("serial"); // serial | nonserial
  const [rows, setRows] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [f, setF] = useState(EMPTY);
  const [applied, setApplied] = useState(EMPTY);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await api.get("/stock-audit", { params: { type: tab, page, pageSize, ...Object.fromEntries(Object.entries(applied).filter(([, v]) => v)) } });
      setRows(data.rows || []);
      setTotal(data.total || 0);
    } catch (err) {
      Swal.fire("Could not load", err?.response?.data?.message || "Failed to load the stock audit.", "error");
    } finally {
      setLoading(false);
    }
  }, [tab, page, pageSize, applied]);
  useEffect(() => { load(); }, [load]);

  const switchTab = (t) => { setTab(t); setPage(1); setF(EMPTY); setApplied(EMPTY); setRows([]); };
  const apply = (e) => { e?.preventDefault(); setPage(1); setApplied(f); };
  const clear = () => { setF(EMPTY); setPage(1); setApplied(EMPTY); };
  const serial = tab === "serial";

  return (
    <div className="w-full p-4 md:p-6 space-y-5">
      <div className="flex flex-wrap items-center gap-4">
        <div className="bg-gradient-to-br from-sky-500 to-indigo-600 p-3.5 rounded-2xl shadow-md text-white"><History size={24} /></div>
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-slate-800">Stock Audit</h1>
          <p className="text-sm font-medium text-slate-500">Every change of serial numbers and of non-serialized stock: what happened, by whom, and when. Newest first (active company).</p>
        </div>
      </div>

      <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1">
        <button type="button" onClick={() => switchTab("serial")} className={`px-4 py-2 rounded-lg text-sm font-bold inline-flex items-center gap-2 ${serial ? "bg-indigo-600 text-white" : "text-slate-600 hover:bg-slate-50"}`}><Hash size={15} /> Serial numbers</button>
        <button type="button" onClick={() => switchTab("nonserial")} className={`px-4 py-2 rounded-lg text-sm font-bold inline-flex items-center gap-2 ${!serial ? "bg-indigo-600 text-white" : "text-slate-600 hover:bg-slate-50"}`}><Boxes size={15} /> Non-serialized items</button>
      </div>

      <form onSubmit={apply} className="bg-white border border-slate-200 rounded-2xl p-4 flex flex-wrap items-end gap-3">
        <div className="flex-1 min-w-[200px]">
          <label htmlFor="sa-q" className="block text-xs font-bold text-slate-500 mb-1">{serial ? "Serial no. / order / invoice" : "Item / invoice / vendor"}</label>
          <div className="relative"><Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" /><input id="sa-q" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} placeholder="type to search" className={`${inp} w-full pl-9`} /></div>
        </div>
        <div>
          <label htmlFor="sa-action" className="block text-xs font-bold text-slate-500 mb-1">What happened</label>
          <select id="sa-action" value={f.action} onChange={(e) => setF({ ...f, action: e.target.value })} className={`${inp} min-w-[180px]`}>
            <option value="">All</option>
            {(serial ? SERIAL_ACTIONS : NON_ACTIONS).map((a) => <option key={a} value={a}>{a}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="sa-user" className="block text-xs font-bold text-slate-500 mb-1">Done by</label>
          <input id="sa-user" value={f.user} onChange={(e) => setF({ ...f, user: e.target.value })} placeholder="name" className={`${inp} w-32`} />
        </div>
        <div>
          <label htmlFor="sa-from" className="block text-xs font-bold text-slate-500 mb-1">From</label>
          <input id="sa-from" type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} className={inp} />
        </div>
        <div>
          <label htmlFor="sa-to" className="block text-xs font-bold text-slate-500 mb-1">To</label>
          <input id="sa-to" type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} className={inp} />
        </div>
        <button type="submit" className="px-4 py-2 rounded-xl bg-indigo-600 text-white text-sm font-bold hover:bg-indigo-700">Apply</button>
        {Object.values(applied).some(Boolean) && <button type="button" onClick={clear} className="px-3 py-2 rounded-xl text-slate-500 text-sm font-bold hover:bg-slate-100 inline-flex items-center gap-1"><X size={14} /> Clear</button>}
      </form>

      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
              {serial
                ? <tr><th className="px-4 py-3 w-12">#</th><th className="px-4 py-3">When</th><th className="px-4 py-3">Serial no.</th><th className="px-4 py-3">Item</th><th className="px-4 py-3">What happened</th><th className="px-4 py-3">Order / invoice</th><th className="px-4 py-3">By</th><th className="px-4 py-3">Notes</th></tr>
                : <tr><th className="px-4 py-3 w-12">#</th><th className="px-4 py-3">When</th><th className="px-4 py-3">Item</th><th className="px-4 py-3">What happened</th><th className="px-4 py-3 text-right">Qty</th><th className="px-4 py-3 text-right">Rate</th><th className="px-4 py-3">Reference</th><th className="px-4 py-3">By</th><th className="px-4 py-3">Details</th></tr>}
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? <tr><td colSpan={9} className="px-4 py-10 text-center"><Loader2 className="animate-spin inline text-slate-400" /></td></tr>
                : rows.length === 0 ? <tr><td colSpan={9} className="px-4 py-10 text-center text-slate-400">Nothing found for these filters.</td></tr>
                : rows.map((r, i) => serial ? (
                  <tr key={r.key} className="align-top hover:bg-slate-50/60">
                    <td className="px-4 py-3 text-xs font-bold text-slate-400 tabular-nums">{(page - 1) * pageSize + i + 1}</td>
                    <td className="px-4 py-3 whitespace-nowrap text-slate-600">{when(r.when)}</td>
                    <td className="px-4 py-3 font-mono font-bold text-slate-700">{r.serialNumber || "-"}</td>
                    <td className="px-4 py-3 text-slate-600 max-w-[220px]">{r.item || "-"}</td>
                    <td className="px-4 py-3"><span className="inline-block text-[11px] font-black px-2 py-0.5 rounded-full border bg-indigo-50 text-indigo-700 border-indigo-200">{r.action}</span>{r.status ? <div className="text-xs text-slate-400 mt-0.5">{r.status}</div> : null}</td>
                    <td className="px-4 py-3 text-xs text-slate-600 max-w-[200px]">{r.ref || "-"}</td>
                    <td className="px-4 py-3 text-slate-700 whitespace-nowrap">{r.by || "-"}</td>
                    <td className="px-4 py-3 text-xs text-slate-500 max-w-[240px]">{r.notes}{r.changes && r.changes.length ? <ChangesList changes={r.changes} /> : null}</td>
                  </tr>
                ) : (
                  <tr key={r.key} className="align-top hover:bg-slate-50/60">
                    <td className="px-4 py-3 text-xs font-bold text-slate-400 tabular-nums">{(page - 1) * pageSize + i + 1}</td>
                    <td className="px-4 py-3 whitespace-nowrap text-slate-600">{when(r.when)}</td>
                    <td className="px-4 py-3 text-slate-700 max-w-[240px] font-semibold">{r.item || "-"}</td>
                    <td className="px-4 py-3"><span className="inline-block text-[11px] font-black px-2 py-0.5 rounded-full border bg-sky-50 text-sky-700 border-sky-200">{r.action}</span></td>
                    <td className={`px-4 py-3 text-right font-mono font-bold ${r.qty < 0 ? "text-rose-600" : "text-emerald-700"}`}>{r.qty === null ? "" : (r.qty > 0 ? "+" : "") + r.qty}</td>
                    <td className="px-4 py-3 text-right font-mono text-slate-600">{money(r.rate)}</td>
                    <td className="px-4 py-3 text-xs text-slate-600 max-w-[220px]">{r.ref || "-"}</td>
                    <td className="px-4 py-3 text-slate-700 whitespace-nowrap">{r.by || "-"}</td>
                    <td className="px-4 py-3 text-xs text-slate-500 max-w-[260px]">{r.notes}{r.changes && r.changes.length ? <ChangesList changes={r.changes} /> : null}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
        <Pagination currentPage={page} pageSize={pageSize} totalRecords={total} onPageChange={setPage} onPageSizeChange={(n) => { setPageSize(n); setPage(1); }} />
      </div>
      <p className="text-xs text-slate-400">
        Serial numbers: every stock, dispatch, return, sale and delete of a serial, plus serials typed in or edited by hand. Non-serialized items: Stock In and Stock Out lines, plus changes made from now on
        (stock added in Item Master, edited batches, rate changes, reverted Stock In, low stock levels).
      </p>
    </div>
  );
}
