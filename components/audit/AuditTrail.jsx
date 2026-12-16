"use client";
import React, { useCallback, useEffect, useState } from "react";
import { ShieldCheck, Loader2, Search, X } from "lucide-react";
import Swal from "sweetalert2";
import api from "@/lib/client/apiClient";
import Pagination from "@/components/common/Pagination";
import ChangesList from "./ChangesList";

const inp = "px-3 py-2 text-sm border border-slate-300 rounded-xl bg-white outline-none focus:ring-2 focus:ring-indigo-500";
const when = (v) => (v ? new Date(v).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "-");
// the actions that matter most for security stand out
const hot = (a) => /ADMIN|RESTORED|deleted/i.test(a || "");

export default function AuditTrail() {
  const [rows, setRows] = useState([]);
  const [total, setTotal] = useState(0);
  const [actions, setActions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [f, setF] = useState({ q: "", action: "", actor: "", from: "", to: "" });
  const [applied, setApplied] = useState(f);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await api.get("/audit-trail", { params: { page, pageSize, ...Object.fromEntries(Object.entries(applied).filter(([, v]) => v)) } });
      setRows(data.data || []);
      setTotal(data.total || 0);
      setActions(data.actions || []);
    } catch (err) {
      Swal.fire("Could not load", err?.response?.data?.message || "Failed to load the audit trail.", "error");
    } finally {
      setLoading(false);
    }
  }, [page, pageSize, applied]);
  useEffect(() => { load(); }, [load]);

  const apply = (e) => { e?.preventDefault(); setPage(1); setApplied(f); };
  const clear = () => { const empty = { q: "", action: "", actor: "", from: "", to: "" }; setF(empty); setPage(1); setApplied(empty); };

  return (
    <div className="w-full p-4 md:p-6 space-y-5">
      <div className="flex flex-wrap items-center gap-4">
        <div className="bg-gradient-to-br from-rose-500 to-indigo-600 p-3.5 rounded-2xl shadow-md text-white"><ShieldCheck size={24} /></div>
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-slate-800">Audit Trail</h1>
          <p className="text-sm font-medium text-slate-500">Who changed roles, permissions, users, settings and backups, and what the value was before and after. Newest first.</p>
        </div>
      </div>

      <form onSubmit={apply} className="bg-white border border-slate-200 rounded-2xl p-4 flex flex-wrap items-end gap-3">
        <div className="flex-1 min-w-[200px]">
          <label htmlFor="at-q" className="block text-xs font-bold text-slate-500 mb-1">Search</label>
          <div className="relative"><Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" /><input id="at-q" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} placeholder="role, user, setting, text..." className={`${inp} w-full pl-9`} /></div>
        </div>
        <div>
          <label htmlFor="at-action" className="block text-xs font-bold text-slate-500 mb-1">What happened</label>
          <select id="at-action" value={f.action} onChange={(e) => setF({ ...f, action: e.target.value })} className={`${inp} min-w-[190px]`}>
            <option value="">All actions</option>
            {actions.map((a) => <option key={a} value={a}>{a}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="at-actor" className="block text-xs font-bold text-slate-500 mb-1">Done by</label>
          <input id="at-actor" value={f.actor} onChange={(e) => setF({ ...f, actor: e.target.value })} placeholder="name" className={`${inp} w-36`} />
        </div>
        <div>
          <label htmlFor="at-from" className="block text-xs font-bold text-slate-500 mb-1">From</label>
          <input id="at-from" type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} className={inp} />
        </div>
        <div>
          <label htmlFor="at-to" className="block text-xs font-bold text-slate-500 mb-1">To</label>
          <input id="at-to" type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} className={inp} />
        </div>
        <button type="submit" className="px-4 py-2 rounded-xl bg-indigo-600 text-white text-sm font-bold hover:bg-indigo-700">Apply</button>
        {Object.values(applied).some(Boolean) && <button type="button" onClick={clear} className="px-3 py-2 rounded-xl text-slate-500 text-sm font-bold hover:bg-slate-100 inline-flex items-center gap-1"><X size={14} /> Clear</button>}
      </form>

      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
              <tr><th className="px-4 py-3 w-12">#</th><th className="px-4 py-3">When</th><th className="px-4 py-3">Who</th><th className="px-4 py-3">What happened</th><th className="px-4 py-3">Details (before to after)</th><th className="px-4 py-3">IP</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? <tr><td colSpan={6} className="px-4 py-10 text-center"><Loader2 className="animate-spin inline text-slate-400" /></td></tr>
                : rows.length === 0 ? <tr><td colSpan={6} className="px-4 py-10 text-center text-slate-400">Nothing recorded yet. Changes made from now on appear here.</td></tr>
                : rows.map((r, i) => (
                  <tr key={r.guid} className="align-top hover:bg-slate-50/60">
                    <td className="px-4 py-3 text-xs font-bold text-slate-400 tabular-nums">{(page - 1) * pageSize + i + 1}</td>
                    <td className="px-4 py-3 whitespace-nowrap text-slate-600">{when(r.createdAt)}</td>
                    <td className="px-4 py-3"><div className="font-bold text-slate-700">{r.actorName || "-"}</div><div className="text-xs text-slate-400">{r.actorRole || ""}</div></td>
                    <td className="px-4 py-3">
                      <span className={`inline-block text-[11px] font-black px-2 py-0.5 rounded-full border ${hot(r.action) ? "bg-rose-50 text-rose-700 border-rose-200" : "bg-indigo-50 text-indigo-700 border-indigo-200"}`}>{r.action}</span>
                      {r.entityName ? <div className="font-semibold text-slate-700 mt-1">{r.entityName}</div> : null}
                      {r.summary ? <div className="text-xs text-slate-500 mt-0.5 max-w-[320px]">{r.summary}</div> : null}
                    </td>
                    <td className="px-4 py-3"><ChangesList changes={r.changes} /></td>
                    <td className="px-4 py-3 text-xs text-slate-400 whitespace-nowrap">{r.ipAddress || ""}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
        <Pagination currentPage={page} pageSize={pageSize} totalRecords={total} onPageChange={setPage} onPageSizeChange={(n) => { setPageSize(n); setPage(1); }} />
      </div>
    </div>
  );
}
