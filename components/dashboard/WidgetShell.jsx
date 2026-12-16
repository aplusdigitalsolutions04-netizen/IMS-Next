"use client";
import React from "react";
import { ChevronRight } from "lucide-react";

// Shared look for the Dashboard widgets (My Tasks, Contract Workflow, Mail Inbox, Contract Groups): a card with a coloured
// icon tile, the title, small count chips and an "open" link. Only the look lives here; each widget keeps its own data
// and click-through.
const TONES = {
  indigo: "from-indigo-500 to-indigo-600 shadow-indigo-500/30",
  violet: "from-violet-500 to-purple-600 shadow-violet-500/30",
  sky: "from-sky-500 to-blue-600 shadow-sky-500/30",
  teal: "from-teal-500 to-cyan-600 shadow-teal-500/30",
};
// soft tint behind the header and the coloured line along the top edge, per widget colour
const TINTS = {
  indigo: { head: "from-indigo-50 via-indigo-50/40", edge: "from-indigo-500 to-indigo-300" },
  violet: { head: "from-violet-50 via-violet-50/40", edge: "from-violet-500 to-fuchsia-300" },
  sky: { head: "from-sky-50 via-sky-50/40", edge: "from-sky-500 to-cyan-300" },
  teal: { head: "from-teal-50 via-teal-50/40", edge: "from-teal-500 to-emerald-300" },
};

export function WidgetSkeleton() {
  return <div className="rounded-2xl border border-slate-200/70 bg-white shadow-sm h-[96px] animate-pulse" />;
}

export function Chip({ tone = "indigo", children }) {
  const cls = {
    indigo: "text-indigo-700 bg-indigo-50 border-indigo-100",
    rose: "text-rose-700 bg-rose-50 border-rose-100",
    amber: "text-amber-700 bg-amber-50 border-amber-100",
    emerald: "text-emerald-700 bg-emerald-50 border-emerald-100",
  }[tone];
  return <span className={`text-[11px] font-bold border rounded-full px-2.5 py-0.5 ${cls}`}>{children}</span>;
}

export default function WidgetShell({ icon: Icon, tone = "indigo", title, chips, actionLabel, onAction, children }) {
  return (
    <div className="kpi-rise relative flex h-full flex-col rounded-2xl border border-slate-200/70 bg-white shadow-sm transition-shadow duration-300 hover:shadow-md overflow-hidden">
      <span className={`absolute inset-x-0 top-0 h-[3px] bg-gradient-to-r ${(TINTS[tone] || TINTS.indigo).edge}`} />
      <div className={`flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-slate-100 bg-gradient-to-r to-transparent px-4 pb-3 pt-4 ${(TINTS[tone] || TINTS.indigo).head}`}>
        <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br shadow-md ${TONES[tone] || TONES.indigo}`}>
          <Icon size={17} className="text-white" />
        </div>
        <h3 className="text-sm font-extrabold text-slate-800">{title}</h3>
        {chips ? <div className="flex flex-wrap items-center gap-1.5">{chips}</div> : null}
        {onAction ? (
          <button type="button" onClick={onAction} className="group ml-auto flex items-center gap-0.5 rounded-lg px-2 py-1 text-xs font-bold text-indigo-600 transition-colors hover:bg-indigo-50">
            {actionLabel} <ChevronRight size={14} className="transition-transform group-hover:translate-x-0.5" />
          </button>
        ) : null}
      </div>
      <div className="flex-1 p-4">{children}</div>
    </div>
  );
}

// One clickable row: a coloured bar on the left, then the content. `state` is "late" (red), "new" (blue) or normal.
export function WidgetRow({ state, onClick, children }) {
  const cls = {
    late: "border-rose-200 bg-rose-50/70 text-rose-700 before:bg-rose-500",
    soon: "border-amber-300 bg-amber-50 text-amber-800 before:bg-amber-500",
    new: "border-indigo-100 bg-indigo-50/60 text-slate-800 before:bg-indigo-500",
    normal: "border-slate-200 bg-slate-50/70 text-slate-700 before:bg-slate-300",
  }[state || "normal"];
  return (
    <button
      type="button"
      onClick={onClick}
      className={`relative flex w-full items-center justify-between gap-3 overflow-hidden rounded-xl border py-2.5 pl-4 pr-3 text-left text-xs font-semibold transition-all duration-200 before:absolute before:left-0 before:top-0 before:h-full before:w-1 hover:-translate-y-px hover:bg-white hover:shadow-md ${cls}`}
    >
      {children}
    </button>
  );
}
