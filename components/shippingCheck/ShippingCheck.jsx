"use client";
import React, { useEffect, useState } from "react";
import { Calculator, CheckCircle, XCircle, Loader2, AlertCircle } from "lucide-react";
import api from "@/lib/client/apiClient";

const inputCls = "w-full border border-slate-200 p-2.5 rounded-xl text-sm focus:ring-2 focus:ring-indigo-500 outline-none bg-white";
const EMPTY = { from: "", pincode: "", weightKg: "", boxCount: "1", l: "", b: "", h: "", paymentMode: "Prepaid", codAmount: "", invoiceAmount: "" };

const errMsg = (e) => e?.response?.data?.message || e?.message || "Something went wrong";

export default function ShippingCheck() {
  const [f, setF] = useState(EMPTY);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [results, setResults] = useState(null);
  const [savedFrom, setSavedFrom] = useState("");
  const set = (k) => (e) => setF((p) => ({ ...p, [k]: e.target.value }));

  // The pickup pincode saved in Courier Settings is the starting value; it can be changed for any check.
  useEffect(() => {
    api.get("/shipping-check").then((r) => {
      const d = r.data.defaults || {};
      const first = d.delhivery_b2c || d.delhivery_b2b || d.indiapost || "";
      setSavedFrom(first);
      setF((p) => ({ ...p, from: p.from || first }));
    }).catch(() => { /* optional */ });
  }, []);

  const check = async (e) => {
    e?.preventDefault();
    setError("");
    if (f.from.trim() && !/^\d{6}$/.test(f.from.trim())) { setError("Pickup pincode must be 6 digits."); return; }
    if (!/^\d{6}$/.test(f.pincode.trim())) { setError("Delivery pincode must be 6 digits."); return; }
    if (!(Number(f.weightKg) > 0)) { setError("Enter the parcel weight in kg."); return; }
    setBusy(true);
    setResults(null);
    try {
      const r = await api.post("/shipping-check", {
        sourcePincode: f.from.trim() || undefined,
        pincode: f.pincode.trim(),
        weightGrams: Math.round(Number(f.weightKg) * 1000),
        boxCount: Number(f.boxCount) || 1,
        l: Number(f.l) || 0, b: Number(f.b) || 0, h: Number(f.h) || 0,
        paymentMode: f.paymentMode,
        codAmount: f.paymentMode === "COD" ? Number(f.codAmount) || 0 : 0,
        invoiceAmount: Number(f.invoiceAmount) || 0,
      });
      setResults(r.data.results || []);
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  };

  const fastest = results
    ? results.filter((r) => r.ok && r.serviceable !== false && r.etaMin != null).sort((a, b) => a.etaMin - b.etaMin || a.etaMax - b.etaMax)[0]?.id
    : null;
  const cheapest = results
    ? results.filter((r) => r.ok && r.serviceable !== false && r.freight != null).sort((a, b) => a.freight - b.freight)[0]?.id
    : null;

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight text-slate-800 flex items-center gap-2"><Calculator size={20} className="text-indigo-600" /> Freight &amp; Pincode Check</h1>
        <p className="text-sm text-slate-500 mt-1">See whether India Post and Delhivery deliver to a pincode, and what each would charge, before you choose a courier.</p>
      </div>

      <form onSubmit={check} className="bg-white border border-slate-200 rounded-2xl shadow-sm p-5 space-y-4">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1.5">Pickup pincode (from)</label>
            <input className={inputCls} inputMode="numeric" maxLength={6} placeholder="6 digits" value={f.from} onChange={set("from")} />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1.5">Delivery pincode (to) <span className="text-red-500">*</span></label>
            <input className={inputCls} inputMode="numeric" maxLength={6} placeholder="6 digits" value={f.pincode} onChange={set("pincode")} />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1.5">Weight (kg) <span className="text-red-500">*</span></label>
            <input className={inputCls} type="number" min="0" step="any" placeholder="e.g. 2.5" value={f.weightKg} onChange={set("weightKg")} />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1.5">Boxes</label>
            <input className={inputCls} type="number" min="1" step="1" value={f.boxCount} onChange={set("boxCount")} />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1.5">Invoice amount (₹) <span className="text-slate-400 font-normal">— needed for B2B</span></label>
            <input className={inputCls} type="number" min="0" step="any" value={f.invoiceAmount} onChange={set("invoiceAmount")} />
          </div>
          {[["l", "Length (cm)"], ["b", "Width (cm)"], ["h", "Height (cm)"]].map(([k, label]) => (
            <div key={k}>
              <label className="block text-xs font-semibold text-slate-600 mb-1.5">{label}</label>
              <input className={inputCls} type="number" min="0" step="any" value={f[k]} onChange={set(k)} />
            </div>
          ))}
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1.5">Payment</label>
            <select className={inputCls} value={f.paymentMode} onChange={set("paymentMode")}>
              <option value="Prepaid">Prepaid</option>
              <option value="COD">COD</option>
            </select>
          </div>
          {f.paymentMode === "COD" && (
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1.5">COD amount (₹)</label>
              <input className={inputCls} type="number" min="0" step="any" value={f.codAmount} onChange={set("codAmount")} />
            </div>
          )}
        </div>
        <div className="flex items-center gap-3 flex-wrap">
          <button type="submit" disabled={busy} className="px-5 py-2.5 rounded-xl text-sm font-bold bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50 flex items-center gap-2">
            {busy ? <Loader2 size={15} className="animate-spin" /> : <Calculator size={15} />} {busy ? "Checking..." : "Check all couriers"}
          </button>
          <button type="button" onClick={() => { setF({ ...EMPTY, from: savedFrom }); setResults(null); setError(""); }} className="px-4 py-2.5 rounded-xl text-sm font-semibold text-slate-600 hover:bg-slate-100">Clear</button>
          <span className="text-xs text-slate-400">Box size is optional, but the freight is more accurate with it. If the pickup pincode is empty, each courier uses its own sender pincode from Courier Settings.</span>
        </div>
        {error && <p className="text-sm text-red-600 flex items-center gap-1.5"><AlertCircle size={14} /> {error}</p>}
      </form>

      {results && (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {results.map((r) => (
            <div key={r.id} className={`bg-white border rounded-2xl shadow-sm p-4 space-y-2 ${r.id === cheapest ? "border-emerald-300 ring-1 ring-emerald-200" : "border-slate-200"}`}>
              <div className="flex items-start justify-between gap-2">
                <h3 className="text-sm font-bold text-slate-800">{r.label}</h3>
                <div className="flex flex-col items-end gap-1">
                  {r.id === cheapest && <span className="text-[10px] font-bold uppercase bg-emerald-50 text-emerald-700 px-2 py-0.5 rounded-full whitespace-nowrap">Cheapest</span>}
                  {r.id === fastest && <span className="text-[10px] font-bold uppercase bg-sky-50 text-sky-700 px-2 py-0.5 rounded-full whitespace-nowrap">Fastest</span>}
                </div>
              </div>
              {!r.ok ? (
                <p className="text-xs text-red-600 flex items-start gap-1.5"><XCircle size={14} className="shrink-0 mt-0.5" /> {r.error}</p>
              ) : (
                <>
                  <p className={`text-xs font-semibold flex items-center gap-1.5 ${r.serviceable === false ? "text-red-600" : r.serviceable ? "text-emerald-700" : "text-slate-500"}`}>
                    {r.serviceable === false ? <XCircle size={14} /> : <CheckCircle size={14} />}
                    {r.serviceable === false ? "Not serviceable" : r.serviceable ? "Serviceable" : "Serviceability not confirmed"}
                  </p>
                  <p className="text-2xl font-bold text-slate-800">{r.freight != null ? `₹${r.freight}` : "—"}</p>
                  {r.eta && (
                    <p className="text-sm font-bold text-slate-700">Time: {r.eta} <span className="block text-[11px] font-normal text-slate-400">{r.etaBasis}</span></p>
                  )}
                  {r.detail && <p className="text-[11px] text-slate-500 leading-relaxed">{r.detail}</p>}
                </>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
