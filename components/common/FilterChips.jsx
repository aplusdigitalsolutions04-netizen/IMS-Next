"use client";
import React from "react";
import { X } from "lucide-react";

// A row of small removable chips, one per filter that is switched on ("Platform: GeM  x"), plus a "Clear all" link.
// Shared by list pages so the filters in use are always visible and can be removed with one click.
// chips: [{ key, label, value, onClear }]
export default function FilterChips({ chips, onClearAll, className = "" }) {
  if (!chips || chips.length === 0) return null;
  return (
    <div className={`flex flex-wrap items-center gap-2 ${className}`} aria-label="Active filters">
      <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Filters</span>
      {chips.map((c) => (
        <span key={c.key} className="ims-chip inline-flex items-center gap-1.5 rounded-full border border-indigo-200 bg-indigo-50 py-1 pl-3 pr-1.5 text-xs font-semibold text-indigo-700">
          <span className="text-indigo-400">{c.label}:</span> {c.value}
          <button type="button" onClick={c.onClear} title={`Remove ${c.label} filter`} aria-label={`Remove ${c.label} filter`}
            className="flex h-5 w-5 items-center justify-center rounded-full text-indigo-500 transition hover:bg-indigo-200 hover:text-indigo-800">
            <X size={12} />
          </button>
        </span>
      ))}
      {onClearAll && (
        <button type="button" onClick={onClearAll} className="rounded-full px-2.5 py-1 text-xs font-bold text-rose-600 transition hover:bg-rose-50">
          Clear all
        </button>
      )}
    </div>
  );
}
