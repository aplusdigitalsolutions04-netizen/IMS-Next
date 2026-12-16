"use client";
import React, { useEffect, useRef, useState } from "react";
import { ArrowUpRight } from "lucide-react";

// Dashboard number card. Same data and click-through as before; only the look changed. Colours use the same Tailwind
// palette as the rest of the app, so the existing light/dark handling in globals.css applies unchanged.
const TONES = {
  indigo: { tile: "from-indigo-500 to-indigo-600 shadow-indigo-500/30", glow: "bg-indigo-100/70", hover: "hover:shadow-indigo-500/15 hover:border-indigo-200", arrow: "group-hover:text-indigo-500", sub: "text-indigo-600", bar: "bg-indigo-500" },
  amber: { tile: "from-amber-500 to-orange-500 shadow-amber-500/30", glow: "bg-amber-100/70", hover: "hover:shadow-amber-500/15 hover:border-amber-200", arrow: "group-hover:text-amber-500", sub: "text-amber-600", bar: "bg-amber-500" },
  orange: { tile: "from-orange-500 to-red-500 shadow-orange-500/30", glow: "bg-orange-100/70", hover: "hover:shadow-orange-500/15 hover:border-orange-200", arrow: "group-hover:text-orange-500", sub: "text-orange-600", bar: "bg-orange-500" },
  emerald: { tile: "from-emerald-500 to-emerald-600 shadow-emerald-500/30", glow: "bg-emerald-100/70", hover: "hover:shadow-emerald-500/15 hover:border-emerald-200", arrow: "group-hover:text-emerald-500", sub: "text-emerald-600", bar: "bg-emerald-500" },
  red: { tile: "from-red-500 to-rose-600 shadow-red-500/30", glow: "bg-red-100/80", hover: "hover:shadow-red-500/15 hover:border-red-200", arrow: "group-hover:text-red-500", sub: "text-red-600", bar: "bg-red-500" },
  teal: { tile: "from-teal-500 to-cyan-600 shadow-teal-500/30", glow: "bg-teal-100/70", hover: "hover:shadow-teal-500/15 hover:border-teal-200", arrow: "group-hover:text-teal-500", sub: "text-teal-600", bar: "bg-teal-500" },
  rose: { tile: "from-rose-500 to-pink-600 shadow-rose-500/30", glow: "bg-rose-100/70", hover: "hover:shadow-rose-500/15 hover:border-rose-200", arrow: "group-hover:text-rose-500", sub: "text-rose-600", bar: "bg-rose-500" },
  yellow: { tile: "from-yellow-500 to-amber-600 shadow-yellow-500/30", glow: "bg-yellow-100/70", hover: "hover:shadow-yellow-500/15 hover:border-yellow-200", arrow: "group-hover:text-yellow-500", sub: "text-yellow-600", bar: "bg-yellow-500" },
  violet: { tile: "from-violet-500 to-purple-600 shadow-violet-500/30", glow: "bg-violet-100/70", hover: "hover:shadow-violet-500/15 hover:border-violet-200", arrow: "group-hover:text-violet-500", sub: "text-violet-600", bar: "bg-violet-500" },
};

const fmt = (n) => Number(n).toLocaleString("en-IN");

// Counts up to a number the first time it arrives (and eases to a new value when the data changes). It always ends on the
// exact value, and shows it straight away when the person prefers reduced motion.
function CountUp({ value, prefix = "" }) {
  const target = Number(value) || 0;
  const [shown, setShown] = useState(null);
  const from = useRef(0);
  useEffect(() => {
    if (typeof window === "undefined" || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches || from.current === target) {
      from.current = target;
      return undefined;
    }
    const start = from.current;
    const t0 = performance.now();
    const dur = 700;
    let raf;
    const step = (now) => {
      const p = Math.min((now - t0) / dur, 1);
      const eased = 1 - Math.pow(1 - p, 3);
      if (p < 1) {
        setShown(start + (target - start) * eased);
        raf = requestAnimationFrame(step);
      } else {
        from.current = target;
        setShown(null);
      }
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target]);
  const isInt = Number.isInteger(target);
  const text = shown === null ? fmt(target) : isInt ? fmt(Math.round(shown)) : fmt(Math.round(shown * 100) / 100);
  return <span className="tabular-nums">{prefix}{text}</span>;
}

export default function KpiCard({ icon: Icon, label, value, prefix = "", plain = false, sub, tone = "indigo", danger = false, onClick, index = 0 }) {
  const t = TONES[tone] || TONES.indigo;
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onClick}
      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onClick?.(); } }}
      style={{ animationDelay: `${Math.min(index, 9) * 55}ms` }}
      className={`kpi-rise group relative overflow-hidden rounded-2xl border px-4 py-3.5 cursor-pointer transition-all duration-300 hover:-translate-y-0.5 hover:shadow-lg active:translate-y-0 outline-none focus-visible:ring-2 focus-visible:ring-indigo-300 ${
        danger ? "bg-gradient-to-br from-red-50 to-rose-50 border-red-100" : "bg-white border-slate-200/70 shadow-sm"
      } ${t.hover}`}
    >
      <span className={`pointer-events-none absolute -right-6 -top-6 h-20 w-20 rounded-full ${t.glow} transition-transform duration-500 group-hover:scale-150`} />
      <span className={`absolute left-0 top-3 bottom-3 w-[3px] rounded-r-full ${t.bar} opacity-0 group-hover:opacity-100 transition-opacity duration-300`} />
      <div className="relative flex items-center gap-3.5">
        <div className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br shadow-md ${t.tile} transition-transform duration-300 group-hover:scale-105 group-hover:-rotate-3`}>
          {Icon && <Icon size={20} className="text-white" />}
        </div>
        <div className="min-w-0 flex-1">
          <p className={`truncate text-[10px] font-bold uppercase tracking-wider ${danger ? "text-red-400" : "text-slate-400"}`}>{label}</p>
          <h3 className={`text-2xl font-extrabold leading-tight ${danger ? "text-red-600" : "text-slate-800"}`}>
            {plain ? value : <CountUp value={value} prefix={prefix} />}
          </h3>
          {sub ? <p className={`text-[11px] font-bold ${t.sub}`}>{sub}</p> : null}
        </div>
        <ArrowUpRight size={15} className={`shrink-0 self-start text-slate-300 transition-all duration-300 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 ${danger ? "text-red-200 group-hover:text-red-500" : t.arrow}`} />
      </div>
    </div>
  );
}
