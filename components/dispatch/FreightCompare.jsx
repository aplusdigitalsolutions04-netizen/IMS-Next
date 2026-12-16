"use client";
import React, { useEffect, useRef, useState } from "react";
import { Loader2, Scale, BadgeIndianRupee, Clock } from "lucide-react";
import api from "@/lib/client/apiClient";

// What this order would cost to send with each courier (India Post Speed Post and Business Parcel, Delhivery B2C and B2B), worked out
// by the couriers' own rate calls as soon as the delivery pincode and the parcel weight are known. "Use" puts a rate into Freight Charges.
// The weight and pincode start from the order (weight from Item Master) and can be changed here; nothing is booked from this box.
export default function FreightCompare({ pincode, weightGrams, weightFromMaster, dims, invoiceAmount, onUse, disabled }) {
  const [pin, setPin] = useState("");
  const [weight, setWeight] = useState("");
  const touched = useRef({ pin: false, weight: false });
  const [state, setState] = useState({ busy: false, results: null, error: "" });

  // follow the order until the person types their own value
  useEffect(() => { if (!touched.current.pin) setPin(pincode || ""); }, [pincode]);
  useEffect(() => { if (!touched.current.weight) setWeight(weightGrams > 0 ? String(weightGrams) : ""); }, [weightGrams]);
  // a different order starts fresh
  useEffect(() => { touched.current = { pin: false, weight: false }; }, [pincode]);

  const grams = Math.round(Number(weight));
  const ready = /^\d{6}$/.test(pin) && grams > 0;
  const dimKey = dims ? `${dims.l}|${dims.b}|${dims.h}` : "";

  useEffect(() => {
    if (!ready || disabled) { setState({ busy: false, results: null, error: "" }); return undefined; }
    let alive = true;
    setState((s) => ({ ...s, busy: true, error: "" }));
    const t = setTimeout(async () => {
      try {
        const r = await api.post("/shipping-check", {
          pincode: pin, weightGrams: grams, l: dims?.l || 0, b: dims?.b || 0, h: dims?.h || 0, paymentMode: "Prepaid", invoiceAmount: Number(invoiceAmount) || 0,
        });
        if (alive) setState({ busy: false, results: r.data?.results || [], error: "" });
      } catch (err) {
        if (alive) setState({ busy: false, results: null, error: err?.response?.data?.message || err.message || "Could not get the rates." });
      }
    }, 700);
    return () => { alive = false; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pin, grams, dimKey, invoiceAmount, disabled]);

  const rates = (state.results || []).filter((r) => r.ok && r.freight != null && r.serviceable !== false).map((r) => r.freight);
  const cheapest = rates.length ? Math.min(...rates) : null;
  const usable = (state.results || []).filter((r) => r.ok && r.serviceable !== false && r.etaMin != null);
  const fastestId = usable.length ? [...usable].sort((a, b) => a.etaMin - b.etaMin || a.etaMax - b.etaMax)[0].id : null;
  const input = "w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100";

  return (
    <div className="rounded-2xl border border-emerald-100 bg-emerald-50/40 p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-emerald-800"><BadgeIndianRupee size={14} /> Freight by courier (estimate)</p>
        {state.busy && <span className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-500"><Loader2 size={12} className="animate-spin" /> Checking the rates…</span>}
      </div>

      <div className="mb-3 grid grid-cols-2 gap-3 md:max-w-md">
        <div>
          <label className="mb-1 block text-[10px] font-bold uppercase text-slate-500">Delivery pincode</label>
          <input className={input} inputMode="numeric" maxLength={6} value={pin} onChange={(e) => { touched.current.pin = true; setPin(e.target.value.replace(/\D/g, "")); }} placeholder="6 digits" />
        </div>
        <div>
          <label className="mb-1 flex items-center gap-1 text-[10px] font-bold uppercase text-slate-500"><Scale size={11} /> Weight (g)</label>
          <input className={input} inputMode="numeric" value={weight} onChange={(e) => { touched.current.weight = true; setWeight(e.target.value.replace(/[^\d]/g, "")); }} placeholder="e.g. 750" />
        </div>
      </div>

      {!ready ? (
        <p className="text-xs font-medium text-slate-500">
          {!/^\d{6}$/.test(pin) ? "No delivery pincode found in the address: type it above. " : ""}
          {!(grams > 0) ? "The Item Master has no weight for this item: type the parcel weight above." : ""}
        </p>
      ) : state.error ? (
        <p className="text-xs font-semibold text-rose-600">{state.error}</p>
      ) : state.results ? (
        <ul className="divide-y divide-emerald-100 overflow-hidden rounded-xl border border-emerald-100 bg-white">
          {state.results.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5">
              <div className="min-w-0">
                <p className="flex items-center gap-2 text-sm font-bold text-slate-800">
                  {r.label}
                  {r.ok && r.freight != null && r.freight === cheapest && rates.length > 1 && <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold uppercase text-emerald-700">Cheapest</span>}
                  {r.id === fastestId && usable.length > 1 && <span className="rounded-full bg-sky-100 px-2 py-0.5 text-[10px] font-bold uppercase text-sky-700">Fastest</span>}
                </p>
                {r.ok && r.eta && r.serviceable !== false && (
                  <p className="mt-0.5 flex items-center gap-1 text-xs font-bold text-slate-700" title={r.etaBasis}><Clock size={12} className="text-slate-400" /> {r.eta} <span className="font-normal text-slate-400">&middot; {r.etaBasis}</span></p>
                )}
                <p className="truncate text-[11px] text-slate-400">
                  {!r.ok ? r.error : r.serviceable === false ? "Does not deliver to this pincode" : r.detail || ""}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <span className={`text-sm font-extrabold ${r.ok && r.freight != null && r.serviceable !== false ? "text-slate-900" : "text-slate-300"}`}>
                  {r.ok && r.freight != null && r.serviceable !== false ? `₹${Number(r.freight).toLocaleString("en-IN")}` : "-"}
                </span>
                {onUse && r.ok && r.freight != null && r.serviceable !== false && (
                  <button type="button" onClick={() => onUse(r.freight, r.label, r.id)} className="rounded-lg border border-emerald-200 px-2.5 py-1 text-[11px] font-bold text-emerald-700 hover:bg-emerald-50">Use</button>
                )}
              </div>
            </li>
          ))}
        </ul>
      ) : null}
      <p className="mt-2 text-[11px] text-slate-400">
        For {grams > 0 ? `${grams} g` : "the weight above"}{weightFromMaster ? " (from Item Master)" : ""}. Rates are the couriers&apos; own estimates; the final charge is known after booking.
      </p>
    </div>
  );
}
