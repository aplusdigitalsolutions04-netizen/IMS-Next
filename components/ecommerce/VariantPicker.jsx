"use client";
import React, { useRef, useState } from "react";
import { Loader2, Search } from "lucide-react";
import { ecomSkuService } from "@/lib/services/ecomSkuService";

// Typeahead over Item Master variants; picking one calls onPick(variant). Shared by the SKU Master
// (link a SKU to an item) and the E-commerce Stock Out (choose the product actually sent).
export default function VariantPicker({ onPick, placeholder = "Search Item Master (type 2+ letters)" }) {
  const [q, setQ] = useState("");
  const [results, setResults] = useState([]);
  const [busy, setBusy] = useState(false);
  const timer = useRef(null);

  const onChange = (value) => {
    setQ(value);
    clearTimeout(timer.current);
    if (value.trim().length < 2) { setResults([]); return; }
    timer.current = setTimeout(async () => {
      setBusy(true);
      try { setResults(await ecomSkuService.searchVariants(value.trim())); } catch { setResults([]); } finally { setBusy(false); }
    }, 250);
  };

  return (
    <div className="relative">
      <div className="relative">
        <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
        <input
          value={q}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          className="w-full pl-8 pr-8 py-2 text-sm border border-slate-300 rounded-lg outline-none focus:ring-2 focus:ring-indigo-500"
        />
        {busy && <Loader2 size={14} className="absolute right-2.5 top-1/2 -translate-y-1/2 animate-spin text-slate-400" />}
      </div>
      {results.length > 0 && (
        <div className="absolute z-30 mt-1 w-full max-h-72 overflow-y-auto bg-white border border-slate-200 rounded-lg shadow-lg">
          {results.map((r) => (
            <button
              key={r.itemVariantId}
              type="button"
              onClick={() => { onPick(r); setQ(""); setResults([]); }}
              className="w-full text-left px-3 py-2 text-sm hover:bg-indigo-50 border-b border-slate-50 last:border-0"
            >
              <div className="font-semibold text-slate-700">{r.itemName}</div>
              <div className="text-xs text-slate-500">
                {r.variantName} · {r.isSerialized ? "Serialized" : "Non-serialized"}
                {r.availablePCS !== undefined && <span> · In stock {r.availablePCS}</span>}
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
