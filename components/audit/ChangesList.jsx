"use client";
import React from "react";
import { ArrowRight } from "lucide-react";

// "field: old -> new" lines for an audit row. Empty old value = it was set, empty new value = it was removed.
export default function ChangesList({ changes }) {
  if (!Array.isArray(changes) || changes.length === 0) return <span className="text-slate-300">-</span>;
  return (
    <div className="space-y-1">
      {changes.map((c, i) => {
        const oldV = c.oldValue === undefined || c.oldValue === null ? "" : String(c.oldValue);
        const newV = c.newValue === undefined || c.newValue === null ? "" : String(c.newValue);
        return (
          <div key={i} className="flex items-center flex-wrap gap-1.5 text-[11px]">
            <span className="font-bold text-slate-600 bg-slate-100 border border-slate-200 rounded px-1.5 py-0.5">{c.field}</span>
            {oldV ? <span className="text-rose-600 line-through font-mono max-w-[220px] truncate" title={oldV}>{oldV}</span> : null}
            {oldV && newV ? <ArrowRight size={11} className="text-slate-400 shrink-0" /> : null}
            {newV ? <span className="text-emerald-700 font-mono max-w-[260px] truncate" title={newV}>{newV}</span> : (oldV ? <span className="text-slate-500 italic">removed</span> : null)}
          </div>
        );
      })}
    </div>
  );
}
