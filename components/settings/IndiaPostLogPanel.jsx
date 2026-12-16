"use client";
import React, { useCallback, useEffect, useState } from "react";
import { Loader2, Download, Trash2, FlaskConical, RefreshCw, CheckCircle, AlertCircle } from "lucide-react";
import Swal from "sweetalert2";
import api from "@/lib/client/apiClient";

const errMsg = (err) => err?.response?.data?.message || err.message;

// India Post API log + UAT test (Admin). The UAT test calls every India Post API once with sample data on the test server; the answers are
// kept in the log and can be downloaded as a report to send to India Post for UAT verification.
export default function IndiaPostLogPanel({ accountGuid }) {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(false);
  const [running, setRunning] = useState(false);
  const [steps, setSteps] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    try { setRows((await api.get("/courier-settings/india-post-log", { params: { limit: 40 } })).data.rows || []); } catch { setRows([]); } finally { setLoading(false); }
  }, []);
  useEffect(() => { const t = setTimeout(load, 0); return () => clearTimeout(t); }, [load]);

  const runUat = async () => {
    const ok = await Swal.fire({ title: "Run the UAT test?", text: "This books one Speed Post and one Business Parcel sample shipment on the India Post TEST server (it refuses to run on the production server) and calls every other India Post API once.", icon: "question", showCancelButton: true, confirmButtonText: "Run test" });
    if (!ok.isConfirmed) return;
    setRunning(true); setSteps(null);
    try { setSteps((await api.post("/courier-settings/india-post-uat", { accountGuid: accountGuid && accountGuid !== "new" ? accountGuid : undefined })).data.steps); await load(); }
    catch (err) { Swal.fire("The test could not run", errMsg(err), "error"); } finally { setRunning(false); }
  };
  const download = async (mode, format) => {
    try {
      const r = await api.get("/courier-settings/india-post-log/export", { params: { mode, format }, responseType: "blob" });
      const url = window.URL.createObjectURL(r.data);
      const a = document.createElement("a"); a.href = url; a.download = `india-post-uat-test-responses-${new Date().toISOString().slice(0, 10)}.${format}`; document.body.appendChild(a); a.click(); a.remove(); window.URL.revokeObjectURL(url);
    } catch (err) { Swal.fire("Could not download", errMsg(err), "error"); }
  };
  const clear = async () => {
    const ok = await Swal.fire({ title: "Clear the API log?", icon: "warning", showCancelButton: true, confirmButtonText: "Clear" });
    if (!ok.isConfirmed) return;
    try { await api.delete("/courier-settings/india-post-log"); setSteps(null); await load(); } catch (err) { Swal.fire("Could not clear", errMsg(err), "error"); }
  };

  return (
    <div className="mt-5 bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-black text-slate-800 text-sm mr-auto">India Post API log and UAT test</h3>
        <button type="button" onClick={runUat} disabled={running} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-700 disabled:opacity-50">{running ? <Loader2 size={13} className="animate-spin" /> : <FlaskConical size={13} />} Run UAT test</button>
        <button type="button" onClick={() => download("latest", "txt")} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-bold text-slate-700 hover:bg-slate-50"><Download size={13} /> Report (latest of each API)</button>
        <button type="button" onClick={() => download("all", "json")} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-bold text-slate-700 hover:bg-slate-50"><Download size={13} /> All calls (JSON)</button>
        <button type="button" onClick={load} aria-label="Refresh the log" className="p-1.5 rounded-lg border border-slate-300 text-slate-600 hover:bg-slate-50"><RefreshCw size={13} className={loading ? "animate-spin" : ""} /></button>
        <button type="button" onClick={clear} className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold text-rose-600 hover:bg-rose-50"><Trash2 size={13} /> Clear</button>
      </div>
      <p className="text-xs text-slate-500">Every call to India Post is written here with India Post&apos;s answer (passwords, tokens and the Authorization header are never stored). Send the downloaded report to India Post for UAT verification. The automatic background tracking refresh is not logged.</p>
      {steps && (
        <ul className="space-y-1">
          {steps.map((s, i) => (
            <li key={i} className={`flex items-start gap-2 text-xs ${s.ok ? "text-emerald-700" : "text-red-600"}`}>
              {s.ok ? <CheckCircle size={14} className="mt-0.5 shrink-0" /> : <AlertCircle size={14} className="mt-0.5 shrink-0" />}
              <span><b>{s.step}</b>: {s.detail}</span>
            </li>
          ))}
        </ul>
      )}
      <div className="overflow-x-auto">
        <table className="w-full text-xs"><thead className="bg-slate-50 text-slate-500"><tr><th className="text-left px-3 py-2">Time</th><th className="text-left px-3">API</th><th className="text-left px-3">Request</th><th className="text-right px-3">HTTP</th><th className="text-right px-3">ms</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-t border-slate-100">
                <td className="px-3 py-1.5 whitespace-nowrap">{new Date(r.calledAt).toLocaleString("en-IN")}</td>
                <td className="px-3 font-semibold whitespace-nowrap">{r.api}</td>
                <td className="px-3 max-w-[360px] truncate font-mono" title={r.url}>{r.method} {r.url.replace(/^https?:\/\/[^/]+/, "")}</td>
                <td className={`px-3 text-right font-bold ${r.ok ? "text-emerald-600" : "text-red-600"}`}>{r.status ?? "-"}</td>
                <td className="px-3 text-right tabular-nums">{r.ms ?? ""}</td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={5} className="px-3 py-6 text-center text-slate-400">{loading ? "Loading..." : "No India Post calls logged yet."}</td></tr>}
          </tbody></table>
      </div>
    </div>
  );
}
