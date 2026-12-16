"use client";
import React, { useEffect, useMemo, useState } from "react";
import { X, Loader2, Printer, Save, RefreshCw, Plus, Trash2, FileText } from "lucide-react";
import Swal from "sweetalert2";
import api from "@/lib/client/apiClient";
import { calcTotals, amountInWords, money } from "@/lib/challanCalc";
import { buildChallanHtml } from "@/lib/challanHtml";

// Click-to-edit text: looks like plain text on the paper, turns into a box on hover/focus.
const base = "w-full bg-transparent border border-transparent hover:border-slate-300 focus:border-indigo-400 focus:bg-indigo-50/40 rounded px-1 py-0.5 outline-none text-[12px] text-slate-900";
const F = ({ value, onChange, className = "", ...rest }) => (
  <input value={value ?? ""} onChange={(e) => onChange(e.target.value)} className={`${base} ${className}`} {...rest} />
);
const A = ({ value, onChange, rows = 2, className = "" }) => (
  <textarea rows={rows} value={value ?? ""} onChange={(e) => onChange(e.target.value)} className={`${base} resize-y ${className}`} />
);

export default function ChallanModal({ orderGuid, orderLabel, onClose, onSaved }) {
  const [data, setData] = useState(null);
  const [saved, setSaved] = useState(false); // a saved challan exists for this order
  const [dirty, setDirty] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = async (regenerate = false) => {
    setLoading(true);
    setError("");
    try {
      const res = await api.get(`/challan/${orderGuid}${regenerate ? "?regenerate=1" : ""}`);
      setData(res.data.data);
      setSaved(!!res.data.saved);
      setDirty(!!res.data.isDraft);
    } catch (e) {
      setError(e.response?.data?.message || e.message || "Could not load the challan");
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [orderGuid]);

  const t = useMemo(() => (data ? calcTotals(data) : null), [data]);

  const edit = (fn) => { setData((d) => { const n = structuredClone(d); fn(n); return n; }); setDirty(true); };
  const setTop = (k) => (v) => edit((d) => { d[k] = v; });
  const setIn = (sec, k) => (v) => edit((d) => { d[sec] = { ...(d[sec] || {}), [k]: v }; });
  const setItem = (i, k) => (v) => edit((d) => { d.items[i][k] = v; });

  const save = async () => {
    setBusy(true);
    try {
      const res = await api.post(`/challan/${orderGuid}`, { data });
      setData(res.data.data);
      setSaved(true);
      setDirty(false);
      if (res.data.docWarning) Swal.fire({ title: "Challan saved", text: res.data.docWarning, icon: "warning" });
      else Swal.fire({ title: "Challan saved", text: `${res.data.challanNo} - also added to the order's Challan document`, icon: "success", timer: 1800, showConfirmButton: false });
      onSaved?.();
    } catch (e) {
      Swal.fire("Could not save", e.response?.data?.message || e.message, "error");
    } finally {
      setBusy(false);
    }
  };

  const regenerate = async () => {
    const r = await Swal.fire({
      title: "Generate challan again?",
      text: "The challan is rebuilt from the current order and Company Master details. Your edits on this challan are discarded (the challan number stays). It is saved only when you click Save.",
      icon: "question", showCancelButton: true, confirmButtonText: "Generate again",
    });
    if (r.isConfirmed) load(true);
  };

  const print = () => {
    const w = window.open("", "_blank");
    if (!w) { Swal.fire("Popup blocked", "Please allow popups to print the challan.", "warning"); return; }
    w.document.open();
    w.document.write(buildChallanHtml(data, { autoPrint: true }));
    w.document.close();
  };

  const close = async () => {
    if (dirty && saved) {
      const r = await Swal.fire({ title: "Close without saving?", text: "You have unsaved changes on this challan.", icon: "warning", showCancelButton: true, confirmButtonText: "Close anyway" });
      if (!r.isConfirmed) return;
    }
    onClose();
  };

  const party = (sec, title) => (
    <div className="flex-1 p-2 space-y-0.5">
      <p className="text-[11px] font-bold text-slate-700">{title}</p>
      <F value={data[sec]?.name} onChange={setIn(sec, "name")} className="font-bold" placeholder="Name" />
      <A value={data[sec]?.address} onChange={setIn(sec, "address")} rows={2} />
      {[["pan", "Party PAN"], ["email", "Party E-Mail ID"], ["mobile", "Party Mobile No"], ["pincode", "Party Pincode"], ["gstin", "GSTIN / UIN"]].map(([k, lab]) => (
        <div key={k} className="flex items-center gap-1"><span className="text-[11px] text-slate-500 w-28 shrink-0">{lab} :</span><F value={data[sec]?.[k]} onChange={setIn(sec, k)} /></div>
      ))}
    </div>
  );

  return (
    <div className="fixed inset-0 z-[120] bg-slate-100 flex">
      <div className="bg-slate-100 w-full h-full flex flex-col overflow-hidden">
        {/* Top bar */}
        <div className="bg-white border-b border-slate-200 px-5 py-3 flex items-center gap-3 flex-wrap">
          <FileText size={18} className="text-indigo-600" />
          <div className="mr-auto">
            <h2 className="text-sm font-extrabold text-slate-800 leading-tight">Challan {data?.challanNo ? `· ${data.challanNo}` : ""}</h2>
            <p className="text-[11px] text-slate-500">Order {orderLabel || ""} · {saved ? (dirty ? "Saved — unsaved changes" : "Saved") : "Not saved yet — type your own challan no. or keep the suggested one"} · click any text to edit</p>
          </div>
          {data && (
            <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-600 cursor-pointer" title="Tax is taken out of the unit price; untick if GST is to be added on top of it">
              <input type="checkbox" checked={data.priceIncludesTax !== false} onChange={(e) => edit((d) => { d.priceIncludesTax = e.target.checked; })} />
              Unit price includes GST
            </label>
          )}
          <button onClick={regenerate} disabled={loading || busy} className="inline-flex items-center gap-1.5 text-xs font-bold px-3 py-2 rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-50"><RefreshCw size={13} /> {saved ? "Generate Again" : "Reset"}</button>
          <button onClick={print} disabled={loading || !data} className="inline-flex items-center gap-1.5 text-xs font-bold px-3 py-2 rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-50 disabled:opacity-50"><Printer size={13} /> Print / PDF</button>
          <button onClick={save} disabled={loading || busy || !data} className="inline-flex items-center gap-1.5 text-xs font-bold px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white disabled:opacity-50">
            {busy ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />} {saved ? "Save Changes" : "Save Challan"}
          </button>
          <button onClick={close} className="p-2 rounded-xl hover:bg-slate-100 text-slate-500"><X size={18} /></button>
        </div>

        <div className="flex-1 overflow-y-auto p-5">
          {loading && <div className="py-24 flex justify-center"><Loader2 className="animate-spin text-indigo-600" size={28} /></div>}
          {!loading && error && <div className="bg-white border border-rose-200 text-rose-600 rounded-xl p-6 text-sm font-semibold">{error}</div>}
          {!loading && data && t && (
            <div className="bg-white border border-slate-400 shadow-md mx-auto text-[12px] flex flex-col" style={{ width: "210mm", maxWidth: "100%", minHeight: "297mm" }}>
              <div className="flex justify-between items-center px-2 py-1">
                <span />
                <span className="text-slate-500">Original Copy</span>
              </div>
              <div className="relative text-center px-3 py-2 border-b border-slate-400 min-h-[70px]">
                {data.company?.logo
                  // eslint-disable-next-line @next/next/no-img-element
                  ? <img src={data.company.logo} alt="Company logo" className="absolute right-2 top-1/2 -translate-y-1/2 max-h-[56px] max-w-[150px] object-contain" />
                  : <p className="absolute right-2 top-2 text-[10px] text-slate-400 italic text-right w-32">No challan logo - add one in Company Master &gt; Challan details</p>}
                <p className="font-bold tracking-widest text-sm">Challan</p>
                <F value={data.company?.name} onChange={setIn("company", "name")} className="text-center text-lg font-extrabold" />
                <A value={data.company?.address} onChange={setIn("company", "address")} rows={2} className="text-center" />
                <div className="flex items-center justify-center gap-1"><span>PAN :</span><F value={data.company?.pan} onChange={setIn("company", "pan")} className="w-36" /><span className="ml-2">GSTIN :</span><F value={data.company?.gstin} onChange={setIn("company", "gstin")} className="w-44 font-bold" /></div>
                <div className="flex items-center justify-center gap-1"><span>Tel. :</span><F value={data.company?.phone} onChange={setIn("company", "phone")} className="w-44" /><span>email :</span><F value={data.company?.email} onChange={setIn("company", "email")} className="w-64" /></div>
              </div>

              <div className="flex border-b border-slate-400">
                <div className="flex-1 p-2 space-y-0.5">
                  <div className="flex items-center gap-1"><b className="w-24 shrink-0">Order No. :</b><F value={data.challanNo} onChange={setTop("challanNo")} className="font-semibold" placeholder="Challan no. (leave empty for automatic)" /></div>
                  <div className="flex items-center gap-1"><b className="w-24 shrink-0">Date :</b><input type="date" value={data.date || ""} onChange={(e) => setTop("date")(e.target.value)} className={base} /></div>
                  <div className="flex items-center gap-1"><b className="w-24 shrink-0">Transport :</b><F value={data.transport} onChange={setTop("transport")} /></div>
                </div>
                <div className="flex-1 p-2 space-y-0.5 border-l border-slate-400">
                  <div className="flex items-center gap-1"><b className="w-28 shrink-0">Vehicle No. :</b><F value={data.vehicleNo} onChange={setTop("vehicleNo")} placeholder="e.g. HR55AB1234" /></div>
                  <div className="flex items-center gap-1"><b className="w-28 shrink-0">Station :</b><F value={data.station} onChange={setTop("station")} /></div>
                  <div className="flex items-center gap-1"><b className="w-28 shrink-0">E-Way Bill No. :</b><F value={data.ewayBillNo} onChange={setTop("ewayBillNo")} /></div>
                </div>
              </div>

              <div className="flex border-b border-slate-400">
                {party("orderTo", "Billed to :")}
                <div className="border-l border-slate-400 flex-1 flex">{party("shippedTo", "Shipped to :")}</div>
              </div>

              <div className="px-2 py-1 border-b border-slate-400 flex items-center gap-2">
                <b className="shrink-0">Order ID :</b><F value={data.orderRef} onChange={setTop("orderRef")} className="max-w-[260px]" />
                <b className="shrink-0 ml-4">Order Date :</b><input type="date" value={data.orderDate || ""} onChange={(e) => setTop("orderDate")(e.target.value)} className={`${base} max-w-[150px]`} />
              </div>

              <div className="flex-1 flex flex-col min-h-0">
              <table className="w-full border-collapse h-full">
                <thead>
                  <tr className="bg-slate-100 text-[11px]">
                    {["S.N.", "Description of Goods", "HSN/SAC", "Qty.", "GST %", "Unit Price", "Amount (₹)", ""].map((h, i) => <th key={i} className="border border-slate-400 px-1 py-1">{h}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {t.lines.map((l, i) => (
                    <tr key={i}>
                      <td className="border-x border-slate-400 text-center align-top pt-1.5">{i + 1}</td>
                      <td className="border-x border-slate-400 p-0.5"><A value={data.items[i].desc} onChange={setItem(i, "desc")} rows={2} /></td>
                      <td className="border-x border-slate-400 p-0.5 w-24"><F value={data.items[i].hsn} onChange={setItem(i, "hsn")} className="text-center" /></td>
                      <td className="border-x border-slate-400 p-0.5 w-16"><F type="number" value={data.items[i].qty} onChange={setItem(i, "qty")} className="text-center" /></td>
                      <td className="border-x border-slate-400 p-0.5 w-16"><F type="number" value={data.items[i].taxRate} onChange={setItem(i, "taxRate")} className="text-center" /></td>
                      <td className="border-x border-slate-400 p-0.5 w-24"><F type="number" value={data.items[i].rate} onChange={setItem(i, "rate")} className="text-right" /></td>
                      <td className="border-x border-slate-400 px-1 text-right align-top pt-1.5 w-24">{money(l.amount)}</td>
                      <td className="border-x border-slate-400 w-8 text-center align-top pt-1">
                        <button type="button" title="Remove line" onClick={() => edit((d) => { d.items.splice(i, 1); })} className="text-rose-400 hover:text-rose-600"><Trash2 size={13} /></button>
                      </td>
                    </tr>
                  ))}
                  <tr style={{ height: "100%" }}>
                    {[0, 1, 2, 3, 4, 5, 6, 7].map((k) => <td key={k} className="border-x border-slate-400 p-0" />)}
                  </tr>
                  <tr>
                    <td colSpan={3} className="border border-slate-400 px-2 py-1 text-right font-bold">
                      <button type="button" onClick={() => edit((d) => { d.items.push({ desc: "", hsn: "", qty: 1, unit: "", rate: 0, taxRate: d.items[0]?.taxRate ?? 18 }); })} className="float-left inline-flex items-center gap-1 text-[11px] font-bold text-indigo-600 hover:underline"><Plus size={12} /> Add line</button>
                      Grand Total
                    </td>
                    <td className="border border-slate-400 text-center font-bold">{t.qty}</td>
                    <td className="border border-slate-400" /><td className="border border-slate-400" />
                    <td className="border border-slate-400 px-1 text-right font-bold">{money(t.grandTotal)}</td>
                    <td className="border border-slate-400" />
                  </tr>
                </tbody>
              </table>
              </div>

              <table className="w-full border-collapse">
                <thead><tr className="bg-slate-100 text-[11px]">{["HSN/SAC", "Tax Rate", "Taxable Amt.", "CGST Amt.", "SGST Amt.", "Total Tax"].map((h) => <th key={h} className="border border-slate-400 px-1 py-1">{h}</th>)}</tr></thead>
                <tbody>
                  {t.hsnRows.map((h, i) => (
                    <tr key={i}><td className="border border-slate-400 px-2 py-1">{h.hsn}</td><td className="border border-slate-400 px-2 text-center">{h.taxRate}%</td><td className="border border-slate-400 px-2 text-right">{money(h.taxable)}</td><td className="border border-slate-400 px-2 text-right">{money(h.cgst)}</td><td className="border border-slate-400 px-2 text-right">{money(h.sgst)}</td><td className="border border-slate-400 px-2 text-right">{money(h.tax)}</td></tr>
                  ))}
                  <tr className="font-bold"><td colSpan={2} className="border border-slate-400 px-2 py-1 text-right">Total</td><td className="border border-slate-400 px-2 text-right">{money(t.taxable)}</td><td className="border border-slate-400 px-2 text-right">{money(t.cgst)}</td><td className="border border-slate-400 px-2 text-right">{money(t.sgst)}</td><td className="border border-slate-400 px-2 text-right">{money(t.tax)}</td></tr>
                </tbody>
              </table>

              <p className="px-2 py-1.5 border-b border-slate-400 font-bold">{amountInWords(t.grandTotal)}</p>
              <div className="px-2 py-1.5 border-b border-slate-400 text-center"><b>Declaration</b><A className="text-center" value={data.company?.declaration} onChange={setIn("company", "declaration")} rows={2} /></div>
              <div className="px-2 py-1.5 border-b border-slate-400"><A value={data.company?.bankDetails} onChange={setIn("company", "bankDetails")} rows={2} /></div>
              <div className="flex">
                <div className="flex-1 p-2"><b>Terms &amp; Conditions</b><p>E.&amp; O.E.</p><A value={data.company?.terms} onChange={setIn("company", "terms")} rows={4} /></div>
                <div className="flex-1 p-2 border-l border-slate-400 text-right">For <b>{data.company?.name}</b><div className="h-14" />Authorised Signatory</div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
