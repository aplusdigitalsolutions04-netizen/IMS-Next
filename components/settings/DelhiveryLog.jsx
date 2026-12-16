"use client";
import React, { useCallback, useEffect, useState } from "react";
import { Activity, Loader2, RefreshCw, Trash2, CheckCircle2, XCircle, Clock } from "lucide-react";
import Swal from "sweetalert2";
import api from "@/lib/client/apiClient";
import EmptyState from "@/components/common/EmptyState";
import { SkeletonRows } from "@/components/common/Skeleton";
import FilterChips from "@/components/common/FilterChips";

const errMsg = (err) => err?.response?.data?.message || err?.message || "Something went wrong";
const when = (v) => (v ? new Date(v).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit" }) : "-");

// Delhivery connection log (Admin): the latest calls IMS made to Delhivery, whether each worked, how long it took and why it failed.
export default function DelhiveryLog() {
  const [data, setData] = useState({ rows: [], summary: null });
  const [loading, setLoading] = useState(true);
  const [service, setService] = useState("");
  const [failedOnly, setFailedOnly] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await api.get("/courier-settings/delhivery-log", { params: { limit: 200, service: service || undefined, failed: failedOnly ? 1 : undefined } });
      setData(r.data);
    } catch (err) {
      setData({ rows: [], summary: null });
      Swal.fire("Could not load", errMsg(err), "error");
    } finally { setLoading(false); }
  }, [service, failedOnly]);
  useEffect(() => { const t = setTimeout(load, 0); return () => clearTimeout(t); }, [load]);

  const clear = async () => {
    const ok = await Swal.fire({ title: "Clear the log?", text: "All saved Delhivery calls of this company will be removed.", icon: "warning", showCancelButton: true, confirmButtonText: "Yes, clear" });
    if (!ok.isConfirmed) return;
    try { await api.delete("/courier-settings/delhivery-log"); load(); } catch (err) { Swal.fire("Error", errMsg(err), "error"); }
  };

  const s = data.summary;
  const rows = data.rows || [];
  const anyFilter = !!service || failedOnly;
  const stat = (label, value, tone) => (
    <div className={`rounded-xl border px-4 py-3 ${tone}`}><div className="text-[11px] font-bold uppercase tracking-wider opacity-70">{label}</div><div className="mt-0.5 text-xl font-extrabold">{value}</div></div>
  );

  return (
    <div className="bg-white rounded-2xl p-6 shadow-sm border border-slate-100">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="rounded-xl bg-indigo-50 p-2.5 text-indigo-600"><Activity size={22} /></div>
          <div>
            <h2 className="text-lg font-extrabold text-slate-800">Delhivery Connection Log</h2>
            <p className="text-xs text-slate-400">The latest calls to Delhivery (B2C and B2B): did they work, how long they took, and the error if not. Kept 30 days.</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={load} className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-bold text-slate-600 hover:bg-slate-50"><RefreshCw size={14} className={loading ? "animate-spin" : ""} /> Refresh</button>
          <button onClick={clear} className="flex items-center gap-1.5 rounded-xl border border-red-200 bg-white px-3 py-2 text-sm font-bold text-red-600 hover:bg-red-50"><Trash2 size={14} /> Clear</button>
        </div>
      </div>

      {s && (
        <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-4">
          {stat("Calls (7 days)", s.total, "border-slate-200 bg-slate-50 text-slate-700")}
          {stat("Worked", s.ok, "border-emerald-200 bg-emerald-50 text-emerald-700")}
          {stat("Failed", s.failed, s.failed ? "border-rose-200 bg-rose-50 text-rose-700" : "border-slate-200 bg-slate-50 text-slate-700")}
          {stat("Last worked", s.lastOk ? when(s.lastOk) : "never", "border-slate-200 bg-slate-50 text-slate-700")}
        </div>
      )}

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <select value={service} onChange={(e) => setService(e.target.value)} className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 outline-none focus:ring-2 focus:ring-indigo-100">
          <option value="">B2C and B2B</option>
          <option value="B2C">B2C (Express)</option>
          <option value="B2B">B2B (Freight)</option>
        </select>
        <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700">
          <input type="checkbox" checked={failedOnly} onChange={(e) => setFailedOnly(e.target.checked)} className="h-4 w-4 cursor-pointer" /> Failed only
        </label>
      </div>
      <FilterChips className="mb-3" onClearAll={() => { setService(""); setFailedOnly(false); }} chips={[
        service && { key: "service", label: "Service", value: service, onClear: () => setService("") },
        failedOnly && { key: "failed", label: "Show", value: "Failed only", onClear: () => setFailedOnly(false) },
      ].filter(Boolean)} />

      <div className="overflow-x-auto rounded-2xl border border-slate-200">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-xs font-bold uppercase tracking-wider text-slate-500">
              <th className="px-4 py-3">Time</th><th className="px-4 py-3">Service</th><th className="px-4 py-3">Call</th><th className="px-4 py-3">Result</th><th className="px-4 py-3">Time taken</th><th className="px-4 py-3">Error</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 ims-fade" key={`${service}-${failedOnly}`}>
            {loading && rows.length === 0 ? <SkeletonRows rows={6} cols={6} /> : rows.length === 0 ? (
              <tr><td colSpan={6} className="p-6"><EmptyState icon={loading ? Loader2 : Activity} title="No calls logged yet" hint={anyFilter ? "Try removing a filter" : "Calls appear here after Delhivery is used (pincode check, booking, tracking)."} actionLabel={anyFilter ? "Clear filters" : undefined} onAction={anyFilter ? () => { setService(""); setFailedOnly(false); } : undefined} /></td></tr>
            ) : rows.map((r) => (
              <tr key={r.id} className="hover:bg-indigo-50/30">
                <td className="whitespace-nowrap px-4 py-3 text-slate-600">{when(r.calledAt)}</td>
                <td className="px-4 py-3"><span className={`rounded-full px-2 py-0.5 text-xs font-bold ${r.service === "B2B" ? "bg-violet-50 text-violet-700" : "bg-sky-50 text-sky-700"}`}>{r.service}</span></td>
                <td className="px-4 py-3 font-mono text-xs text-slate-700"><span className="font-bold">{r.method}</span> {r.kind === "login" ? "login (token)" : r.path}</td>
                <td className="whitespace-nowrap px-4 py-3">
                  {r.ok ? <span className="inline-flex items-center gap-1 font-bold text-emerald-600"><CheckCircle2 size={14} /> {r.status}</span>
                    : <span className="inline-flex items-center gap-1 font-bold text-rose-600"><XCircle size={14} /> {r.status || "No answer"}</span>}
                </td>
                <td className="whitespace-nowrap px-4 py-3 text-slate-500"><span className="inline-flex items-center gap-1"><Clock size={12} /> {r.ms != null ? `${r.ms} ms` : "-"}</span></td>
                <td className="max-w-xs px-4 py-3 text-xs text-rose-600">{r.message || ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
