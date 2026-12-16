"use client";
import React, { useCallback, useEffect, useState } from "react";
import { Search, Loader2, PackageSearch, ImageOff, X } from "lucide-react";
import api from "@/lib/client/apiClient";
import Pagination from "@/components/common/Pagination";
import { inr } from "@/lib/quotationMath";

const STATUS = {
  in: { label: "In stock", cls: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  low: { label: "Low stock", cls: "bg-amber-50 text-amber-700 border-amber-200" },
  out: { label: "Out of stock", cls: "bg-rose-50 text-rose-700 border-rose-200" },
};
const sel = "px-3 py-2 text-sm font-medium rounded-xl border border-slate-200 bg-white outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-400";

// Stock Check: look a model up and see if it is in stock. What is shown (which models, the exact stock or a status, a price with or
// without tax, or no price) is set by the Admin; the server only sends what this person may see.
export default function StockCheck({ embedded = false }) {
  const [q, setQ] = useState("");
  const [applied, setApplied] = useState("");
  const [brandId, setBrandId] = useState("all");
  const [categoryId, setCategoryId] = useState("all");
  const [inStock, setInStock] = useState(false);
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(24);
  const [res, setRes] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [filters, setFilters] = useState({ brands: [], categories: [] });

  useEffect(() => { api.get("/stock-check/filters").then((r) => setFilters(r.data)).catch(() => {}); }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setRes((await api.get("/stock-check", { params: { q: applied, brandId, categoryId, inStock: inStock ? 1 : 0, page, limit } })).data);
    } catch (err) {
      setError(err?.response?.data?.message || err.message || "Could not load the stock.");
    } finally { setLoading(false); }
  }, [applied, brandId, categoryId, inStock, page, limit]);
  useEffect(() => { load(); }, [load]);

  const submit = (e) => { e.preventDefault(); setPage(1); setApplied(q.trim()); };
  const clear = () => { setQ(""); setApplied(""); setBrandId("all"); setCategoryId("all"); setInStock(false); setPage(1); };
  const filtered = !!applied || brandId !== "all" || categoryId !== "all" || inStock;

  return (
    <div className="w-full p-4 md:p-6 space-y-5">
      <div className={`flex flex-wrap items-center gap-4 ${embedded ? "hidden" : ""}`}>
        <div className="bg-gradient-to-br from-emerald-500 to-teal-600 p-3.5 rounded-2xl shadow-md text-white"><PackageSearch size={24} /></div>
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-slate-800">Stock Check</h1>
          <p className="text-sm font-medium text-slate-500">Search a model to see whether it is in stock.</p>
        </div>
      </div>

      <form onSubmit={submit} className="bg-white border border-slate-200 rounded-2xl p-4 flex flex-wrap items-end gap-3">
        <div className="flex-1 min-w-[220px]">
          <label htmlFor="sc-q" className="block text-xs font-bold text-slate-500 mb-1">Model, brand or code</label>
          <div className="relative"><Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" /><input id="sc-q" value={q} onChange={(e) => setQ(e.target.value)} placeholder="e.g. HP 440, printer, cartridge…" className={`${sel} w-full pl-9`} /></div>
        </div>
        <div><label htmlFor="sc-brand" className="block text-xs font-bold text-slate-500 mb-1">Brand</label>
          <select id="sc-brand" value={brandId} onChange={(e) => { setBrandId(e.target.value); setPage(1); }} className={sel}><option value="all">All brands</option>{filters.brands.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></div>
        <div><label htmlFor="sc-cat" className="block text-xs font-bold text-slate-500 mb-1">Category</label>
          <select id="sc-cat" value={categoryId} onChange={(e) => { setCategoryId(e.target.value); setPage(1); }} className={sel}><option value="all">All categories</option>{filters.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>
        <label className="flex items-center gap-2 text-sm font-semibold text-slate-600 pb-2"><input type="checkbox" className="w-4 h-4" checked={inStock} onChange={(e) => { setInStock(e.target.checked); setPage(1); }} /> Only what is in stock</label>
        <button type="submit" className="px-5 py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-bold hover:bg-indigo-700">Search</button>
        {filtered && <button type="button" onClick={clear} className="inline-flex items-center gap-1 px-3 py-2.5 rounded-xl text-slate-500 text-sm font-bold hover:bg-slate-100"><X size={14} /> Clear</button>}
      </form>

      {error && <div className="bg-rose-50 border border-rose-200 text-rose-700 rounded-2xl p-4 text-sm font-semibold" role="alert">{error}</div>}

      {loading && !res ? (
        <div className="p-12 text-center"><Loader2 className="animate-spin inline text-slate-400" /></div>
      ) : res && res.data.length === 0 ? (
        <div className="bg-white border border-dashed border-slate-200 rounded-2xl p-12 text-center text-slate-400 text-sm">{filtered ? "No model matches your search." : "Nothing has been made available to check yet. Please ask the Admin."}</div>
      ) : res && (
        <div className="space-y-4">
          <div className={`grid gap-3 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5 ${loading ? "opacity-60" : ""}`}>
            {res.data.map((m) => {
              const st = STATUS[m.status];
              return (
                <article key={m.itemVariantId} className="border border-slate-200 rounded-2xl bg-white p-3 flex flex-col gap-2 text-center">
                  <div className="relative w-full aspect-square max-h-44 rounded-xl border border-slate-100 bg-slate-50 flex items-center justify-center overflow-hidden">
                    {m.image
                      // eslint-disable-next-line @next/next/no-img-element
                      ? <img src={`/uploads/${encodeURIComponent(m.image)}`} alt={m.name} loading="lazy" className="w-full h-full object-contain" />
                      : <ImageOff size={32} className="text-slate-300" aria-label="No picture" />}
                  </div>
                  <h2 className="text-sm font-bold text-slate-800 leading-snug line-clamp-2 min-h-[2.6rem]" title={m.name}>{m.name}</h2>
                  <p className="text-[11px] text-slate-500">{[m.brand, m.category].filter(Boolean).join(" · ")}</p>
                  {res.priceMode !== "none" && (m.priceEx != null || m.priceInc != null
                    ? <div className="leading-tight">
                      {m.priceEx != null && <p className="text-sm font-bold text-red-700">{inr(m.priceEx)} <span className="text-[10px] font-semibold text-slate-400">excl. GST</span></p>}
                      {m.priceInc != null && <p className="text-sm font-bold text-emerald-700">{inr(m.priceInc)} <span className="text-[10px] font-semibold text-slate-400">incl. GST</span></p>}
                    </div>
                    : <p className="text-xs font-semibold text-slate-400">{m.priceNote}</p>)}
                  <div className="mt-auto flex flex-wrap items-center justify-center gap-2 pt-1 border-t border-slate-100">
                    <span className={`px-2.5 py-1 rounded-full border text-xs font-bold ${st.cls}`}>{st.label}</span>
                    {m.qty !== undefined && <span className="text-xs font-bold text-slate-600">{m.qty} {m.unit || "pcs"}</span>}
                    {m.visible === false && <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-500 text-[10px] font-bold">Hidden from others</span>}
                  </div>
                </article>
              );
            })}
          </div>
          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
            <Pagination currentPage={res.page} pageSize={res.limit} totalRecords={res.total} onPageChange={setPage} onPageSizeChange={(n) => { setLimit(n); setPage(1); }} pageSizes={[12, 24, 48, 96]} />
          </div>
        </div>
      )}
    </div>
  );
}
