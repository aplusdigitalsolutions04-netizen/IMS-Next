"use client";
import React, { useCallback, useEffect, useState } from "react";
import { ImagePlus, Loader2, Trash2, Save } from "lucide-react";
import Swal from "sweetalert2";
import api from "@/lib/client/apiClient";

// One full company letterhead (PDF / PNG / JPG) that the Quotation, the Warranty certificate and the Challan all use as the page
// background. Shown in Quotations > Settings and in the Warranty page; both edit the same thing. Only an Admin can change it.
const errMsg = (err, fb) => err?.response?.data?.message || err?.message || fb;
const inp = "w-full px-3 py-2 text-sm border border-slate-300 rounded-xl bg-white outline-none focus:ring-2 focus:ring-indigo-500";
const lbl = "block text-xs font-bold text-slate-500 mb-1";
const PT_PER_MM = 72 / 25.4;
const ptToMm = (pt) => (pt === null || pt === undefined || pt === "" ? "" : String(Math.round((Number(pt) / PT_PER_MM) * 10) / 10));
const mmToPt = (mm) => (mm === "" || mm === null || mm === undefined ? null : Math.round(Number(mm) * PT_PER_MM));

export default function LetterheadCard({ companyGuid, isAdmin = true, onChange }) {
  const url = `/companies/${companyGuid}/letterhead`;
  const [info, setInfo] = useState(null);
  const [busy, setBusy] = useState(false);
  const [topMm, setTopMm] = useState("");
  const [bottomMm, setBottomMm] = useState("");

  const apply = useCallback((m) => { setInfo(m); setTopMm(ptToMm(m.top)); setBottomMm(ptToMm(m.bottom)); }, []);
  useEffect(() => { api.get(url).then((r) => apply(r.data)).catch(() => setInfo({ has: false })); }, [apply, url]);

  const upload = (file) => {
    if (!file) return;
    if (!/^(image\/(png|jpeg)|application\/pdf)$/.test(file.type)) { Swal.fire("PDF, PNG or JPG only", "Choose the letterhead as a PDF, PNG or JPG file.", "info"); return; }
    if (file.size > 3 * 1024 * 1024) { Swal.fire("File too large", "Keep it under 3 MB.", "info"); return; }
    const reader = new FileReader();
    reader.onload = async () => {
      setBusy(true);
      try { const r = await api.put(url, { dataUrl: reader.result }); apply(r.data); onChange?.(); } catch (err) { Swal.fire("Could not upload", errMsg(err, "Failed."), "error"); } finally { setBusy(false); }
    };
    reader.readAsDataURL(file);
  };
  const saveMargins = async () => {
    setBusy(true);
    try { const r = await api.put(url, { top: mmToPt(topMm), bottom: mmToPt(bottomMm) }); apply(r.data); Swal.fire({ toast: true, position: "top-end", icon: "success", title: "Saved", showConfirmButton: false, timer: 1500 }); onChange?.(); } catch (err) { Swal.fire("Could not save", errMsg(err, "Failed."), "error"); } finally { setBusy(false); }
  };
  const remove = async () => {
    const ok = await Swal.fire({ title: "Remove the letterhead?", text: "Quotation, Warranty and Challan go back to their plain layout.", icon: "warning", showCancelButton: true, confirmButtonText: "Remove" });
    if (!ok.isConfirmed) return;
    setBusy(true);
    try { const r = await api.delete(url); apply(r.data); onChange?.(); } catch (err) { Swal.fire("Could not remove", errMsg(err, "Failed."), "error"); } finally { setBusy(false); }
  };
  const view = async () => {
    try { const r = await api.get(url, { params: { file: 1 }, responseType: "blob" }); window.open(window.URL.createObjectURL(r.data), "_blank"); } catch (err) { Swal.fire("Could not open", errMsg(err, "Failed."), "error"); }
  };

  if (!info) return null;
  return (
    <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
      <h2 className="font-black text-slate-800">Company letterhead (one file)</h2>
      <p className="text-xs text-slate-500">Upload your complete letterhead exactly as it is: a PDF (best), PNG or JPG, A4 size, one page. It is placed behind every page of the <b>Quotation</b>, the <b>Warranty certificate</b> and the <b>Challan</b>, so the logo, side strip, watermark, header and footer stay as designed. If one document needs a different letterhead, change it in that document&apos;s own setting (Quotation header/footer pictures, Warranty header); that one is then used for it.</p>
      <div className="flex flex-wrap items-center gap-2">
        {isAdmin && (
          <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-bold text-slate-700 hover:bg-slate-50 cursor-pointer">
            {busy ? <Loader2 size={14} className="animate-spin" /> : <ImagePlus size={14} />} {info.has ? "Replace letterhead" : "Upload letterhead"}
            <input type="file" accept="application/pdf,image/png,image/jpeg" className="hidden" aria-label="Upload company letterhead" onChange={(e) => { upload(e.target.files?.[0]); e.target.value = ""; }} />
          </label>
        )}
        {info.has ? (
          <>
            <span className="text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-2.5 py-1">Uploaded ({info.mime === "application/pdf" ? "PDF" : "picture"}, {Math.max(1, Math.round(info.bytes / 1024))} KB)</span>
            <button type="button" onClick={view} className="px-3 py-1.5 rounded-lg border border-indigo-200 text-xs font-bold text-indigo-700 hover:bg-indigo-50">View</button>
            {isAdmin && <button type="button" onClick={remove} disabled={busy} className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-bold text-rose-600 hover:bg-rose-50 disabled:opacity-50"><Trash2 size={13} /> Remove</button>}
          </>
        ) : <span className="text-xs text-slate-400">Not uploaded{isAdmin ? "" : " (an Admin can upload it)"}</span>}
      </div>
      {info.has && (
        <div className="grid gap-3 sm:grid-cols-3 max-w-2xl items-end">
          <div><label htmlFor="lh-top" className={lbl}>Empty space at the top of each page (mm)</label><input id="lh-top" type="number" min={0} max={140} step="1" value={topMm} disabled={!isAdmin} onChange={(e) => setTopMm(e.target.value)} className={inp} /></div>
          <div><label htmlFor="lh-bottom" className={lbl}>Empty space at the bottom (mm)</label><input id="lh-bottom" type="number" min={0} max={140} step="1" value={bottomMm} disabled={!isAdmin} onChange={(e) => setBottomMm(e.target.value)} className={inp} /></div>
          {isAdmin && <button type="button" onClick={saveMargins} disabled={busy} className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-700 disabled:opacity-50"><Save size={13} /> Save spaces</button>}
          <p className="sm:col-span-3 text-xs text-slate-500">Measured automatically from your letterhead: the text is written between these two spaces. If a document&apos;s text touches the header or footer, increase the number and save.</p>
        </div>
      )}
    </div>
  );
}
