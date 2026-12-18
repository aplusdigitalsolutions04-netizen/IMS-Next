"use client";
import React, { useState } from "react";
import { Package } from "lucide-react";

const num = (v) => Number(String(v ?? "").replace(/[^\d.]/g, ""));
const inp = "w-full border border-slate-200 bg-white p-2.5 rounded-xl text-sm focus:ring-2 focus:ring-indigo-500 outline-none";

/**
 * Asks for the parcel weight (grams) and size (length x breadth x height, cm) when the Item Master does not have them.
 * One form for both, instead of two browser prompts. Weight is required; the size is optional but must be all three or none.
 * onSubmit({ weightGrams, dims }) - dims is undefined when the size was left empty.
 */
export default function ParcelDetailsModal({ open, needWeight = true, needSize = true, weight = "", dims = null, maxGrams = 35000, maxNote = "", onSubmit, onCancel }) {
  const [w, setW] = useState(String(weight || ""));
  const [l, setL] = useState(String(dims?.l || ""));
  const [b, setB] = useState(String(dims?.b || ""));
  const [h, setH] = useState(String(dims?.h || ""));
  const [err, setErr] = useState("");
  if (!open) return null;

  const submit = () => {
    const grams = Math.round(num(w));
    if (needWeight && !(grams >= 1 && grams <= maxGrams)) { setErr(`Enter the parcel weight in grams (1 to ${maxGrams}).`); return; }
    const sizes = [l, b, h].map((x) => String(x).trim()).filter(Boolean);
    if (needSize && sizes.length && sizes.length !== 3) { setErr("Enter all three of length, breadth and height, or leave all three empty."); return; }
    if (sizes.length === 3 && !sizes.every((x) => num(x) > 0)) { setErr("Length, breadth and height must be numbers above 0."); return; }
    onSubmit?.({ weightGrams: grams || 0, dims: needSize && sizes.length === 3 ? { l: num(l), b: num(b), h: num(h) } : undefined });
  };

  return (
    <div className="fixed inset-0 z-[110] flex items-center justify-center bg-slate-900/50 p-4" onClick={onCancel}>
      <div className="w-full max-w-md bg-white rounded-2xl shadow-xl p-6 space-y-4" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2">
          <Package size={18} className="text-indigo-600" />
          <h3 className="text-base font-bold text-slate-800">Parcel weight and size</h3>
        </div>
        <p className="text-xs text-slate-500">
          Item Master has no {needWeight && needSize ? "weight or size" : needWeight ? "weight" : "size"} for this order. Enter it for this booking
          {needWeight ? "; you will be asked if you want to keep it in Item Master for next time" : ""}.
        </p>

        {needWeight && (
          <div>
            <label className="text-[11px] font-bold text-slate-600 block mb-1">Weight (grams) *</label>
            <input autoFocus className={inp} inputMode="numeric" value={w} onChange={(e) => { setW(e.target.value); setErr(""); }} onKeyDown={(e) => e.key === "Enter" && submit()} placeholder="e.g. 750" />
            {maxNote && <p className="text-[11px] text-amber-700 mt-1">{maxNote}</p>}
          </div>
        )}

        {needSize && (
          <div>
            <label className="text-[11px] font-bold text-slate-600 block mb-1">Size in cm (optional)</label>
            <div className="grid grid-cols-3 gap-2">
              <input className={inp} inputMode="decimal" value={l} onChange={(e) => { setL(e.target.value); setErr(""); }} placeholder="Length" />
              <input className={inp} inputMode="decimal" value={b} onChange={(e) => { setB(e.target.value); setErr(""); }} placeholder="Breadth" />
              <input className={inp} inputMode="decimal" value={h} onChange={(e) => { setH(e.target.value); setErr(""); }} onKeyDown={(e) => e.key === "Enter" && submit()} placeholder="Height" />
            </div>
            <p className="text-[11px] text-slate-400 mt-1">With the size the freight rate is more accurate. Leave all three empty to skip.</p>
          </div>
        )}

        {err && <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg p-2">{err}</p>}

        <div className="flex justify-end gap-2">
          <button type="button" onClick={onCancel} className="px-4 py-2 rounded-xl text-sm font-semibold text-slate-600 hover:bg-slate-100">Cancel</button>
          <button type="button" onClick={submit} className="px-4 py-2 rounded-xl text-sm font-bold bg-indigo-600 text-white hover:bg-indigo-700">Continue</button>
        </div>
      </div>
    </div>
  );
}
