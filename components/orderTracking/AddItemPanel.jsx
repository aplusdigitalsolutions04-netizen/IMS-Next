"use client";
// "Add Item" panel for the order edit screen: add one or many non-serialized items (stationery, cables, consumables -
// anything without serial numbers) to an existing order. Search by name, click items to put them in the list below,
// set quantity and price for each, then add them all in one go (all or none).
import React, { useEffect, useRef, useState } from "react";
import { Search, Loader2, Check, X, Box, Plus, Trash2 } from "lucide-react";
import { inventoryService } from "@/lib/services/inventoryService";

export default function AddItemPanel({ busy, onAdd, onClose }) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [chosen, setChosen] = useState([]); // [{ id, name, stock, qty, price }]
  const [error, setError] = useState("");
  const inputRef = useRef(null);
  const reqId = useRef(0);

  useEffect(() => { inputRef.current?.focus(); }, []);

  useEffect(() => {
    const id = ++reqId.current;
    const t = setTimeout(async () => {
      setSearching(true);
      try {
        const res = await inventoryService.getCurrentStock({ search: query.trim() || undefined, limit: 60 });
        if (id !== reqId.current) return;
        const rows = Array.isArray(res?.data) ? res.data : [];
        setResults(rows.filter((r) => !r.isTrackable));
      } catch {
        if (id === reqId.current) setResults([]);
      } finally {
        if (id === reqId.current) setSearching(false);
      }
    }, 250);
    return () => clearTimeout(t);
  }, [query]);

  const isChosen = (r) => chosen.some((c) => c.id === r.itemVariantId);
  const pick = (r) => {
    if (isChosen(r)) return;
    setError("");
    setChosen((prev) => [...prev, {
      id: r.itemVariantId,
      name: r.variantName,
      stock: Number(r.availablePCS) || 0,
      qty: 1,
      price: r.avgPurchaseRate ? String(Math.round(Number(r.avgPurchaseRate) * 100) / 100) : "",
    }]);
  };
  const patch = (id, field, value) => setChosen((prev) => prev.map((c) => (c.id === id ? { ...c, [field]: value } : c)));
  const drop = (id) => setChosen((prev) => prev.filter((c) => c.id !== id));

  const submit = async () => {
    if (chosen.length === 0) { setError("Pick at least one item"); return; }
    for (const c of chosen) {
      const q = Math.floor(Number(c.qty));
      if (!(q > 0)) { setError(`Quantity for ${c.name} must be 1 or more`); return; }
      if (q > c.stock) { setError(`${c.name}: only ${c.stock} in stock`); return; }
    }
    setError("");
    const ok = await onAdd(chosen.map((c) => ({ itemVariantId: c.id, quantity: Math.floor(Number(c.qty)), sellingPrice: c.price })));
    if (ok) onClose();
  };

  return (
    <div className="bg-sky-50/60 border-b border-sky-200 px-3 py-3 space-y-2.5">
      <div className="relative">
        <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
        <input
          ref={inputRef}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search item by name (stationery, cable, mouse...) and click to add"
          className="w-full border border-slate-300 rounded-md pl-8 pr-8 py-2 text-xs outline-none focus:ring-2 focus:ring-sky-500 bg-white"
        />
        {searching && <Loader2 size={13} className="absolute right-3 top-1/2 -translate-y-1/2 animate-spin text-slate-400" />}
      </div>

      <div className="max-h-44 overflow-y-auto rounded-md border border-slate-200 bg-white divide-y divide-slate-100">
        {results.length === 0 ? (
          <div className="px-3 py-4 text-center text-[11px] text-slate-400">
            {searching ? "Searching..." : "No non-serialized item found. Items that have serial numbers are added with Add Serial."}
          </div>
        ) : results.map((r) => {
          const out = (Number(r.availablePCS) || 0) <= 0;
          const done = isChosen(r);
          return (
            <button
              type="button"
              key={r.itemVariantId}
              onClick={() => !out && pick(r)}
              disabled={out || done}
              className="w-full text-left px-3 py-2 flex items-center justify-between gap-3 hover:bg-sky-50 disabled:cursor-not-allowed"
            >
              <span className={"min-w-0 " + (out ? "opacity-50" : "")}>
                <span className="block truncate text-xs font-semibold text-slate-700">{r.variantName}</span>
                <span className="block truncate text-[10px] text-slate-400">{[r.itemName, r.brandName].filter(Boolean).join(" · ")}</span>
              </span>
              <span className="flex items-center gap-2 shrink-0">
                <span className={"text-[10px] font-bold rounded px-1.5 py-0.5 " + (out ? "bg-red-50 text-red-600" : "bg-emerald-50 text-emerald-700")}>
                  {out ? "Out of stock" : `${r.availablePCS} in stock`}
                </span>
                {done ? <Check size={14} className="text-sky-600" /> : !out ? <Plus size={14} className="text-slate-400" /> : null}
              </span>
            </button>
          );
        })}
      </div>

      {chosen.length > 0 && (
        <div className="rounded-md border border-sky-200 bg-white">
          <div className="px-3 py-1.5 border-b border-sky-100 text-[10px] font-bold uppercase text-slate-500">{chosen.length} item{chosen.length === 1 ? "" : "s"} to add</div>
          <div className="divide-y divide-slate-100">
            {chosen.map((c) => (
              <div key={c.id} className="px-3 py-2 flex flex-wrap items-center gap-2">
                <Box size={14} className="text-sky-600 shrink-0" />
                <div className="min-w-[160px] flex-1">
                  <div className="truncate text-xs font-semibold text-slate-700">{c.name}</div>
                  <div className="text-[10px] text-emerald-700 font-semibold">{c.stock} in stock</div>
                </div>
                <label className="text-[10px] font-bold text-slate-500 uppercase">Qty
                  <input type="number" min={1} max={c.stock} value={c.qty} onChange={(e) => patch(c.id, "qty", e.target.value)} className="ml-1.5 w-16 border border-slate-300 rounded-md px-2 py-1.5 text-xs normal-case outline-none focus:ring-2 focus:ring-sky-500" />
                </label>
                <label className="text-[10px] font-bold text-slate-500 uppercase">₹ each
                  <input type="number" min={0} value={c.price} onChange={(e) => patch(c.id, "price", e.target.value)} placeholder="Price" className="ml-1.5 w-24 border border-slate-300 rounded-md px-2 py-1.5 text-xs normal-case outline-none focus:ring-2 focus:ring-sky-500" />
                </label>
                <button type="button" onClick={() => drop(c.id)} title="Remove from list" className="text-slate-400 hover:text-red-600 p-1"><Trash2 size={14} /></button>
              </div>
            ))}
          </div>
        </div>
      )}

      {error && <div className="text-[11px] font-semibold text-red-600">{error}</div>}
      <div className="flex items-center justify-end gap-3">
        <button type="button" onClick={onClose} className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500 hover:text-slate-700"><X size={12} /> Close</button>
        <button type="button" onClick={submit} disabled={busy || chosen.length === 0} className="inline-flex items-center gap-1.5 rounded-md bg-sky-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-sky-700 disabled:opacity-50">
          {busy ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />}
          {chosen.length > 1 ? `Add ${chosen.length} items to order` : "Add to order"}
        </button>
      </div>
    </div>
  );
}
