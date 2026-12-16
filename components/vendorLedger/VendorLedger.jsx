"use client";
import React, { useCallback, useEffect, useState } from "react";
import { Receipt, Loader2, Search, X, Download, Repeat2 } from "lucide-react";
import Swal from "sweetalert2";
import api from "@/lib/client/apiClient";
import Pagination from "@/components/common/Pagination";

const inp = "px-3 py-2 text-sm border border-slate-300 rounded-xl bg-white outline-none focus:ring-2 focus:ring-indigo-500";
// invoice dates arrive as YYYY-MM-DD text: build the date from its parts so no time zone shifts it
const day = (v) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v || "");
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "";
};
const money = (n) => Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 });
const EMPTY = { vendorId: "", q: "", from: "", to: "", repurchase: "" };

export default function VendorLedger() {
  const [data, setData] = useState({ summary: [], lines: [], totals: {}, total: 0, vendors: [] });
  const [loading, setLoading] = useState(true);
  const [view, setView] = useState("lines"); // lines | vendors
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [f, setF] = useState(EMPTY);
  const [applied, setApplied] = useState(EMPTY);
  const [exporting, setExporting] = useState(false);

  const query = useCallback(() => Object.fromEntries(Object.entries(applied).filter(([, v]) => v)), [applied]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get("/vendor-ledger", { params: { page, pageSize, ...query() } });
      setData(res.data);
    } catch (err) {
      Swal.fire("Could not load", err?.response?.data?.message || "Failed to load the vendor ledger.", "error");
    } finally {
      setLoading(false);
    }
  }, [page, pageSize, query]);
  useEffect(() => { load(); }, [load]);

  const apply = (e) => { e?.preventDefault(); setPage(1); setApplied(f); };
  const clear = () => { setF(EMPTY); setPage(1); setApplied(EMPTY); };
  const openVendor = (id) => { const next = { ...EMPTY, ...f, vendorId: id || "" }; setF(next); setApplied(next); setPage(1); setView("lines"); };

  const exportExcel = async () => {
    setExporting(true);
    try {
      const res = await api.get("/vendor-ledger/export", { params: query(), responseType: "blob", timeout: 120000 });
      const url = window.URL.createObjectURL(res.data);
      const a = document.createElement("a");
      a.href = url; a.download = `vendor_ledger_${new Date().toISOString().slice(0, 10)}.xlsx`;
      document.body.appendChild(a); a.click(); a.remove(); window.URL.revokeObjectURL(url);
    } catch (err) {
      Swal.fire("Could not export", err?.response?.data?.message || "Failed to export.", "error");
    } finally {
      setExporting(false);
    }
  };

  const t = data.totals || {};
  return (
    <div className="w-full p-4 md:p-6 space-y-5">
      <div className="flex flex-wrap items-center gap-4">
        <div className="bg-gradient-to-br from-emerald-500 to-teal-600 p-3.5 rounded-2xl shadow-md text-white"><Receipt size={24} /></div>
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-slate-800">Vendor Ledger</h1>
          <p className="text-sm font-medium text-slate-500">What was bought from which vendor, for how much, on which invoice date. Only finalized Stock Ins are counted.</p>
        </div>
        <button type="button" onClick={exportExcel} disabled={exporting} className="ml-auto inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-emerald-300 text-emerald-700 bg-white font-bold text-sm hover:bg-emerald-50 disabled:opacity-50">
          {exporting ? <Loader2 size={16} className="animate-spin" /> : <Download size={16} />} Download Excel
        </button>
      </div>

      <form onSubmit={apply} className="bg-white border border-slate-200 rounded-2xl p-4 flex flex-wrap items-end gap-3">
        <div>
          <label htmlFor="vl-vendor" className="block text-xs font-bold text-slate-500 mb-1">Vendor</label>
          <select id="vl-vendor" value={f.vendorId} onChange={(e) => setF({ ...f, vendorId: e.target.value })} className={`${inp} min-w-[200px]`}>
            <option value="">All vendors</option>
            {data.vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="vl-from" className="block text-xs font-bold text-slate-500 mb-1">Invoice date from</label>
          <input id="vl-from" type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} className={inp} />
        </div>
        <div>
          <label htmlFor="vl-to" className="block text-xs font-bold text-slate-500 mb-1">to</label>
          <input id="vl-to" type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} className={inp} />
        </div>
        <div className="flex-1 min-w-[180px]">
          <label htmlFor="vl-q" className="block text-xs font-bold text-slate-500 mb-1">Item / invoice no.</label>
          <div className="relative"><Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" /><input id="vl-q" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} placeholder="type to search" className={`${inp} w-full pl-9`} /></div>
        </div>
        <label htmlFor="vl-rep" className="flex items-center gap-2 text-sm font-semibold text-slate-600 pb-2">
          <input id="vl-rep" type="checkbox" checked={f.repurchase === "1"} onChange={(e) => setF({ ...f, repurchase: e.target.checked ? "1" : "" })} className="w-4 h-4" /> Only re-purchases
        </label>
        <button type="submit" className="px-4 py-2 rounded-xl bg-indigo-600 text-white text-sm font-bold hover:bg-indigo-700">Apply</button>
        {Object.values(applied).some(Boolean) && <button type="button" onClick={clear} className="px-3 py-2 rounded-xl text-slate-500 text-sm font-bold hover:bg-slate-100 inline-flex items-center gap-1"><X size={14} /> Clear</button>}
      </form>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {[["Vendors", t.vendors], ["Bills", t.bills], ["Quantity", t.qty], ["Total amount", `₹ ${money(t.amount)}`]].map(([label, value]) => (
          <div key={label} className="bg-white border border-slate-200 rounded-2xl px-4 py-3">
            <div className="text-xs font-bold text-slate-500">{label}</div>
            <div className="text-xl font-black text-slate-800">{value ?? "-"}</div>
          </div>
        ))}
      </div>
      {t.truncated && <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">Only the newest 50,000 lines are counted. Narrow the dates to see everything.</p>}

      <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1">
        <button type="button" onClick={() => setView("lines")} className={`px-4 py-2 rounded-lg text-sm font-bold ${view === "lines" ? "bg-indigo-600 text-white" : "text-slate-600 hover:bg-slate-50"}`}>Purchases</button>
        <button type="button" onClick={() => setView("vendors")} className={`px-4 py-2 rounded-lg text-sm font-bold ${view === "vendors" ? "bg-indigo-600 text-white" : "text-slate-600 hover:bg-slate-50"}`}>Vendor totals</button>
      </div>

      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="overflow-x-auto">
          {view === "lines" ? (
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                <tr><th className="px-4 py-3 w-12">#</th><th className="px-4 py-3">Invoice date</th><th className="px-4 py-3">Vendor</th><th className="px-4 py-3">Invoice no.</th><th className="px-4 py-3">Item</th><th className="px-4 py-3 text-right">Qty</th><th className="px-4 py-3 text-right">Rate</th><th className="px-4 py-3 text-right">Amount</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loading ? <tr><td colSpan={8} className="px-4 py-10 text-center"><Loader2 className="animate-spin inline text-slate-400" /></td></tr>
                  : data.lines.length === 0 ? <tr><td colSpan={8} className="px-4 py-10 text-center text-slate-400">No purchases found for these filters.</td></tr>
                  : data.lines.map((l, i) => (
                    <tr key={l.detailId} className="align-top hover:bg-slate-50/60">
                      <td className="px-4 py-3 text-xs font-bold text-slate-400 tabular-nums">{(page - 1) * pageSize + i + 1}</td>
                      <td className="px-4 py-3 whitespace-nowrap text-slate-700">{day(l.invoiceDate) || <span className="text-slate-300">-</span>}{l.isDue ? <span className="ml-2 text-[10px] font-black px-1.5 py-0.5 rounded bg-amber-100 text-amber-700">Due bill</span> : null}</td>
                      <td className="px-4 py-3 font-semibold text-slate-700">{l.vendor}</td>
                      <td className="px-4 py-3 text-slate-600">{l.invoiceNo || <span className="text-slate-300">-</span>}</td>
                      <td className="px-4 py-3 text-slate-700 max-w-[320px]">{l.item}
                        {l.repurchaseCount > 0 ? <span className="ml-2 inline-flex items-center gap-1 text-[10px] font-black px-1.5 py-0.5 rounded bg-violet-100 text-violet-700"><Repeat2 size={11} /> Re-purchase {l.repurchaseCount}{l.serialCount ? ` of ${l.serialCount}` : ""}</span> : null}
                      </td>
                      <td className="px-4 py-3 text-right font-mono">{l.qty}</td>
                      <td className="px-4 py-3 text-right font-mono">{money(l.rate)}</td>
                      <td className="px-4 py-3 text-right font-mono font-bold text-slate-800">{money(l.amount)}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          ) : (
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                <tr><th className="px-4 py-3 w-12">#</th><th className="px-4 py-3">Vendor</th><th className="px-4 py-3 text-right">Bills</th><th className="px-4 py-3 text-right">Lines</th><th className="px-4 py-3 text-right">Qty</th><th className="px-4 py-3 text-right">Amount</th><th className="px-4 py-3 text-right">Re-purchased</th><th className="px-4 py-3">Last invoice date</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loading ? <tr><td colSpan={8} className="px-4 py-10 text-center"><Loader2 className="animate-spin inline text-slate-400" /></td></tr>
                  : data.summary.length === 0 ? <tr><td colSpan={8} className="px-4 py-10 text-center text-slate-400">No purchases found for these filters.</td></tr>
                  : data.summary.map((s, i) => (
                    <tr key={s.vendorId || "none"} className="hover:bg-slate-50/60">
                      <td className="px-4 py-3 text-xs font-bold text-slate-400 tabular-nums">{i + 1}</td>
                      <td className="px-4 py-3"><button type="button" onClick={() => openVendor(s.vendorId)} className="font-bold text-indigo-700 hover:underline text-left">{s.vendor}</button></td>
                      <td className="px-4 py-3 text-right font-mono">{s.bills}{s.dueBills ? <span className="text-[10px] text-amber-700"> ({s.dueBills} due)</span> : null}</td>
                      <td className="px-4 py-3 text-right font-mono">{s.lines}</td>
                      <td className="px-4 py-3 text-right font-mono">{s.qty}</td>
                      <td className="px-4 py-3 text-right font-mono font-bold">{money(s.amount)}</td>
                      <td className="px-4 py-3 text-right font-mono">{s.repurchaseQty || ""}</td>
                      <td className="px-4 py-3 text-slate-600 whitespace-nowrap">{day(s.lastInvoiceDate)}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          )}
        </div>
        {view === "lines" && <Pagination currentPage={page} pageSize={pageSize} totalRecords={data.total || 0} onPageChange={setPage} onPageSizeChange={(n) => { setPageSize(n); setPage(1); }} />}
      </div>
      <p className="text-xs text-slate-400">The date is the invoice date. Amount = quantity × purchase rate. A bill saved as &quot;Due Purchase Bill&quot; has no invoice date until its details are added. What was paid to a vendor is not recorded in IMS, so no balance is shown.</p>
    </div>
  );
}
