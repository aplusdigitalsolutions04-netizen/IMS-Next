"use client";
import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { UploadCloud, Loader2, FileText, Download, ExternalLink, RefreshCw, CheckCircle2, AlertTriangle, XCircle, Copy } from "lucide-react";
import Swal from "sweetalert2";
import { ecomOrderService } from "@/lib/services/ecomOrderService";
import Pagination from "@/components/common/Pagination";
import { canDeleteEcom, confirmSoftDelete, runAction, DeleteButton, DeletedToggle, RestoreButton, deletedNote } from "./softDelete";

const errMsg = (err, fallback) => err?.response?.data?.message || err?.message || fallback;

const SCOPES = [
  { key: "active", label: "Within 48h" },
  { key: "today", label: "Today" },
  { key: "expired", label: "Expired" },
  { key: "all", label: "All" },
];

const STATUS_STYLE = {
  pending: { label: "Waiting", cls: "bg-slate-100 text-slate-600 border-slate-200", Icon: Loader2, spin: true },
  processing: { label: "Reading", cls: "bg-blue-50 text-blue-700 border-blue-200", Icon: Loader2, spin: true },
  processed: { label: "Processed", cls: "bg-emerald-50 text-emerald-700 border-emerald-200", Icon: CheckCircle2 },
  needs_review: { label: "Needs review", cls: "bg-amber-50 text-amber-700 border-amber-200", Icon: AlertTriangle },
  duplicate: { label: "Duplicate", cls: "bg-purple-50 text-purple-700 border-purple-200", Icon: Copy },
  failed: { label: "Failed", cls: "bg-red-50 text-red-700 border-red-200", Icon: XCircle },
};

export const formatRemaining = (secs) => {
  const s = Number(secs) || 0;
  if (s <= 0) return "Expired";
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h > 0 ? `${h}h ${m}m left` : `${m}m left`;
};

const formatDate = (v) => (v ? new Date(v).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "-");

export default function Uploads() {
  const fileInput = useRef(null);
  const [scope, setScope] = useState("active");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [data, setData] = useState({ data: [], total: 0, pages: 1 });
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [busyGuid, setBusyGuid] = useState(null);
  const canDelete = canDeleteEcom("ecomUploads");

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      setData(await ecomOrderService.listUploads({ scope, page, pageSize }));
    } catch (err) {
      if (!silent) Swal.fire("Error", errMsg(err, "Failed to load uploads"), "error");
    } finally {
      if (!silent) setLoading(false);
    }
  }, [scope, page, pageSize]);

  useEffect(() => { load(); }, [load]);

  // While any file is still being read, refresh every 3 seconds so progress and new orders show up by themselves.
  const reading = data.data.some((f) => f.status === "pending" || f.status === "processing");
  useEffect(() => {
    if (!reading) return undefined;
    const t = setInterval(() => load(true), 3000);
    return () => clearInterval(t);
  }, [reading, load]);

  const onUpload = async (e) => {
    const files = [...(e.target.files || [])];
    e.target.value = "";
    if (!files.length) return;
    setUploading(true);
    try {
      const results = await ecomOrderService.uploadFiles(files);
      const problems = results.filter((r) => r.error).map((r) => r.error);
      if (problems.length) Swal.fire("Some files were not uploaded", problems.join("\n"), "warning");
      setScope("active");
      setPage(1);
      await load(true);
    } catch (err) {
      Swal.fire("Error", errMsg(err, "Upload failed"), "error");
    } finally {
      setUploading(false);
    }
  };

  const remove = async (f) => {
    if (!(await confirmSoftDelete({
      title: "Delete this file?",
      text: "The file entry and the orders read from it that are not stocked out are hidden. Orders already stocked out stay. You can restore it from Deleted.",
    }))) return;
    setBusyGuid(f.guid);
    await runAction(() => ecomOrderService.deleteUpload(f.guid), {
      ok: (r) => `File deleted · ${r.ordersDeleted} order(s) hidden${r.ordersKept ? `, ${r.ordersKept} kept (already stocked out)` : ""}`, failTitle: "Could not delete the file",
    });
    setBusyGuid(null);
    load(true);
  };

  const restore = async (f) => {
    setBusyGuid(f.guid);
    await runAction(() => ecomOrderService.restoreUpload(f.guid), { ok: (r) => `File restored · ${r.ordersRestored} order(s) back`, failTitle: "Could not restore the file" });
    setBusyGuid(null);
    load(true);
  };

  const open = async (guid, download) => {
    try { await ecomOrderService.openFile(guid, { download }); }
    catch (err) {
      let msg = errMsg(err, "Could not open the file");
      if (err?.response?.data instanceof Blob) {
        try { msg = JSON.parse(await err.response.data.text()).message || msg; } catch { /* keep default */ }
      }
      Swal.fire("Cannot open file", msg, "info");
    }
  };

  return (
    <div className="p-4 md:p-6 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-indigo-100 flex items-center justify-center"><UploadCloud size={20} className="text-indigo-600" /></div>
          <div>
            <h1 className="text-2xl font-extrabold tracking-tight text-slate-800">E-commerce Daily Uploads</h1>
            <p className="text-xs text-slate-500">Upload Amazon label / invoice PDFs. Each page is read for the AWB, Order ID and product, and the orders appear in Shipments. Files can be opened for 48 hours.</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={() => load()} title="Refresh" className="p-2 rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50"><RefreshCw size={16} /></button>
          <input ref={fileInput} type="file" multiple accept="application/pdf,image/png,image/jpeg" onChange={onUpload} className="hidden" />
          <button onClick={() => fileInput.current?.click()} disabled={uploading}
            className="flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-50">
            {uploading ? <Loader2 size={16} className="animate-spin" /> : <UploadCloud size={16} />} Upload files
          </button>
        </div>
      </div>

      <div className="flex gap-1.5">
        {SCOPES.map((s) => (
          <button key={s.key} onClick={() => { setScope(s.key); setPage(1); }}
            className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors ${scope === s.key ? "bg-indigo-600 text-white border-indigo-600" : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50"}`}>
            {s.label}
          </button>
        ))}
        {(canDelete || data.deletedCount > 0) && <DeletedToggle active={scope === "deleted"} count={data.deletedCount} onChange={(v) => { setScope(v ? "deleted" : "active"); setPage(1); }} />}
        <span className="text-xs text-slate-500 ml-auto self-center">{data.total} file{data.total === 1 ? "" : "s"}</span>
      </div>

      <div className="border border-slate-200 rounded-2xl overflow-hidden bg-white shadow-sm">
        <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-xs text-slate-500 uppercase">
            <tr>
              <th className="py-2.5 px-3 text-xs font-bold text-slate-500 uppercase tracking-wider text-center w-14">#</th>
              <th className="text-left px-3 py-2.5">File</th>
              <th className="text-left px-3 py-2.5">Uploaded</th>
              <th className="text-left px-3 py-2.5">Status</th>
              <th className="text-left px-3 py-2.5">Orders</th>
              <th className="text-left px-3 py-2.5">Time left</th>
              <th className="text-right px-3 py-2.5">File</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={7} className="px-3 py-10 text-center text-slate-400"><Loader2 className="inline animate-spin" size={18} /></td></tr>
            ) : data.data.length === 0 ? (
              <tr><td colSpan={7} className="px-3 py-10 text-center text-slate-400">No files here. Use Upload files to add label PDFs.</td></tr>
            ) : data.data.map((f, idx) => {
              const st = STATUS_STYLE[f.status] || STATUS_STYLE.pending;
              const progress = f.pagesTotal ? ` ${f.pagesDone}/${f.pagesTotal}` : "";
              return (
                <tr key={f.guid} className="border-t border-slate-100 hover:bg-slate-50/60 align-top">
                  <td className="px-3 py-2.5 text-xs font-semibold text-slate-400 text-center">{(page - 1) * pageSize + idx + 1}</td>
                  <td className="px-3 py-2.5 max-w-[16rem]">
                    <div className="flex items-start gap-2">
                      <FileText size={16} className="text-slate-400 mt-0.5 shrink-0" />
                      <div className="min-w-0">
                        <div className="text-slate-700 font-medium truncate" title={f.originalName}>{f.originalName}</div>
                        <div className="text-[11px] text-slate-400">{(f.sizeBytes / 1024).toFixed(0)} KB · {f.uploadedBy || "-"}</div>
                      </div>
                    </div>
                  </td>
                  <td className="px-3 py-2.5 text-xs text-slate-500 whitespace-nowrap">{formatDate(f.uploadedAt)}</td>
                  <td className="px-3 py-2.5">
                    <span className={`inline-flex items-center gap-1 text-xs font-semibold border rounded-full px-2 py-0.5 ${st.cls}`}>
                      <st.Icon size={12} className={st.spin ? "animate-spin" : ""} /> {st.label}{f.status === "processing" ? progress : ""}
                    </span>
                    {f.message && <div className="text-[11px] text-slate-500 mt-1 max-w-[18rem]">{f.message}</div>}
                  </td>
                  <td className="px-3 py-2.5 text-xs whitespace-nowrap">
                    {f.orderCount > 0 && !f.deletedAt ? (
                      <Link href={`/ecomShipments?upload=${f.guid}`} title="Show these orders in Shipments" className="font-semibold text-indigo-600 hover:text-indigo-800 hover:underline">
                        {f.orderCount} order{f.orderCount === 1 ? "" : "s"}
                      </Link>
                    ) : (
                      <span className="text-slate-400">{f.orderCount > 0 ? `${f.orderCount} order${f.orderCount === 1 ? "" : "s"}` : "-"}</span>
                    )}
                  </td>
                  <td className={`px-3 py-2.5 text-xs whitespace-nowrap ${f.available ? "text-emerald-700" : "text-slate-400"}`}>{f.available ? formatRemaining(f.remainingSeconds) : "Expired"}</td>
                  <td className="px-3 py-2.5">
                    {f.deletedAt ? (
                      <div className="flex justify-end items-center gap-2">
                        <span className="text-[11px] text-slate-400">{deletedNote(f)}</span>
                        {canDelete && <RestoreButton busy={busyGuid === f.guid} onClick={() => restore(f)} />}
                      </div>
                    ) : (
                    <div className="flex justify-end gap-1">
                      <button disabled={!f.available} onClick={() => open(f.guid, false)} title="Open" className="p-1.5 rounded-lg text-slate-500 hover:bg-indigo-50 hover:text-indigo-600 disabled:opacity-30"><ExternalLink size={15} /></button>
                      <button disabled={!f.available} onClick={() => open(f.guid, true)} title="Download" className="p-1.5 rounded-lg text-slate-500 hover:bg-indigo-50 hover:text-indigo-600 disabled:opacity-30"><Download size={15} /></button>
                      {canDelete && <DeleteButton busy={busyGuid === f.guid} onClick={() => remove(f)} />}
                    </div>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        </div>
        <Pagination currentPage={page} pageSize={pageSize} totalRecords={data.total} onPageChange={setPage} onPageSizeChange={(n) => { setPageSize(n); setPage(1); }} />
      </div>
    </div>
  );
}
