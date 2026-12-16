"use client";
import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { BarChart3, Download, Loader2, AlertTriangle, Timer } from "lucide-react";
import api from "@/lib/client/apiClient";

const iso = (d) => d.toISOString().slice(0, 10);

// Where the time goes in the contract workflow: per stage (the slow ones), per employee (the load and the late ones), and the
// stages that are late right now. The period is by the day a stage started. "Download Excel" gives the same tables as a file.
export default function WorkflowReport() {
  const [from, setFrom] = useState(iso(new Date(Date.now() - 90 * 86400000)));
  const [to, setTo] = useState(iso(new Date()));
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setBusy(true); setError("");
    try {
      const r = await api.get("/contract-workflow/report", { params: { from, to } });
      setData(r.data);
    } catch (e) {
      setError(e?.response?.data?.message || e.message || "Could not load the report.");
    } finally { setBusy(false); }
  }, [from, to]);
  useEffect(() => { load(); }, [load]);

  const download = async () => {
    try {
      const r = await api.get("/contract-workflow/report", { params: { from, to, format: "xlsx" }, responseType: "blob" });
      const url = URL.createObjectURL(r.data);
      const a = document.createElement("a");
      a.href = url; a.download = `contract-workflow-report-${from}-to-${to}.xlsx`; a.click();
      URL.revokeObjectURL(url);
    } catch (e) { setError("Could not download the Excel file."); }
  };

  const input = "rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm outline-none focus:border-indigo-400";
  const Table = ({ title, rows, label }) => (
    <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      <p className="border-b border-slate-100 px-5 py-3 text-sm font-bold text-slate-800">{title}</p>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
            <tr><th className="px-4 py-2 text-left">{label}</th><th className="px-3 py-2 text-right">Started</th><th className="px-3 py-2 text-right">Finished</th><th className="px-3 py-2 text-right">Open now</th><th className="px-3 py-2 text-right">Late</th><th className="px-3 py-2 text-right">Average days</th></tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.length === 0 && <tr><td colSpan={6} className="px-4 py-6 text-center text-slate-400">Nothing in this period.</td></tr>}
            {rows.map((r) => (
              <tr key={r.key}>
                <td className="px-4 py-2 font-semibold text-slate-800">{r.name}</td>
                <td className="px-3 py-2 text-right">{r.total}</td>
                <td className="px-3 py-2 text-right">{r.finished}</td>
                <td className="px-3 py-2 text-right">{r.open}</td>
                <td className={`px-3 py-2 text-right font-bold ${r.late ? "text-rose-600" : "text-slate-400"}`}>{r.late}</td>
                <td className="px-3 py-2 text-right">{r.avgDays ?? "-"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );

  return (
    <div className="space-y-5 p-4 md:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-gradient-to-r from-indigo-600 to-violet-600 p-5 text-white shadow">
        <div className="flex items-center gap-3">
          <span className="rounded-xl bg-white/20 p-2.5"><BarChart3 size={20} /></span>
          <div>
            <h1 className="text-xl font-extrabold">Workflow Report</h1>
            <p className="text-xs text-white/80">Where the time goes: which stage is slow, who is loaded or late, what is late right now.</p>
          </div>
        </div>
        <Link href="/contractWorkflow" className="rounded-lg bg-white/15 px-3 py-1.5 text-xs font-bold hover:bg-white/25">Back to the board</Link>
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <label className="text-xs font-bold uppercase text-slate-500">From<br /><input type="date" className={input} value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="text-xs font-bold uppercase text-slate-500">To<br /><input type="date" className={input} value={to} onChange={(e) => setTo(e.target.value)} /></label>
        <button type="button" onClick={download} disabled={busy || !data} className="inline-flex items-center gap-2 rounded-lg border border-indigo-200 bg-white px-3 py-2 text-sm font-bold text-indigo-700 hover:bg-indigo-50 disabled:opacity-50"><Download size={14} /> Download Excel</button>
        {busy && <Loader2 size={16} className="mb-2 animate-spin text-slate-400" />}
      </div>

      {error && <p className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-700">{error}</p>}

      {data && (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><p className="text-[11px] font-bold uppercase text-slate-500">Contracts in period</p><p className="text-2xl font-extrabold text-slate-900">{Object.values(data.contracts).reduce((a, b) => a + b, 0)}</p></div>
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><p className="text-[11px] font-bold uppercase text-slate-500">Late right now</p><p className="text-2xl font-extrabold text-rose-600">{data.late.length}</p></div>
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm md:col-span-2"><p className="flex items-center gap-1 text-[11px] font-bold uppercase text-slate-500"><Timer size={12} /> Slowest stage</p><p className="text-lg font-extrabold text-slate-900">{data.slowestStage ? `${data.slowestStage.name} · ${data.slowestStage.avgDays} days on average` : "Not enough finished stages yet"}</p></div>
          </div>

          <Table title="By stage" rows={data.byStage} label="Stage" />
          <Table title="By employee" rows={data.byEmployee} label="Employee" />

          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <p className="flex items-center gap-2 border-b border-slate-100 px-5 py-3 text-sm font-bold text-slate-800"><AlertTriangle size={14} className="text-rose-500" /> Late right now</p>
            <div className="divide-y divide-slate-100">
              {data.late.length === 0 && <p className="px-5 py-6 text-center text-sm text-slate-400">Nothing is late.</p>}
              {data.late.map((l, i) => (
                <div key={i} className="flex flex-wrap items-center justify-between gap-2 px-5 py-2.5 text-sm">
                  <span><b className="text-slate-800">Contract #{l.contract}</b> · {l.stage} · {l.employee}</span>
                  <span className="font-bold text-rose-600">{l.daysLate} day{l.daysLate === 1 ? "" : "s"} late</span>
                </div>
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
