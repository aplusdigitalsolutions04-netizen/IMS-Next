"use client";
import React from "react";
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from "lucide-react";

// The one pagination bar used by every list in the app: "Showing 1-25 of 140", a rows-per-page choice, first / previous /
// page numbers / next / last. Page numbers show a window around the current page plus the first and last page, so any page
// can be reached however long the list is.
//
//   currentPage, pageSize, totalRecords, onPageChange(n)          required
//   onPageSizeChange(n)       optional: without it the rows-per-page choice is not shown (a list with a fixed size)
//   pageSizes                 optional: the choices (default 10, 25, 50, 100); the page's current size is always included
//   disabled                  optional: greys the buttons while a page is loading
//   accent                    optional: "indigo" (default) | "fuchsia" | "rose"
const ACCENTS = {
  indigo: { ring: "focus:border-indigo-400 focus:ring-indigo-100", hover: "hover:border-indigo-300 hover:text-indigo-700", active: "bg-indigo-600 border-indigo-600 text-white shadow-sm shadow-indigo-200" },
  fuchsia: { ring: "focus:border-fuchsia-400 focus:ring-fuchsia-100", hover: "hover:border-fuchsia-300 hover:text-fuchsia-700", active: "bg-fuchsia-600 border-fuchsia-600 text-white shadow-sm shadow-fuchsia-200" },
  rose: { ring: "focus:border-rose-400 focus:ring-rose-100", hover: "hover:border-rose-300 hover:text-rose-700", active: "bg-rose-600 border-rose-600 text-white shadow-sm shadow-rose-200" },
};

export const DEFAULT_PAGE_SIZES = [10, 25, 50, 100];

export default function Pagination({ currentPage, pageSize, totalRecords, onPageChange, onPageSizeChange, pageSizes = DEFAULT_PAGE_SIZES, disabled = false, accent = "indigo" }) {
  if (!(totalRecords > 0)) return null;

  const colors = ACCENTS[accent] || ACCENTS.indigo;
  const totalPages = Math.max(1, Math.ceil(totalRecords / pageSize));
  const page = Math.min(Math.max(1, currentPage), totalPages);
  const from = (page - 1) * pageSize + 1;
  const to = Math.min(page * pageSize, totalRecords);
  const sizes = [...new Set([...pageSizes, pageSize])].sort((a, b) => a - b);

  const windowSize = Math.min(5, totalPages);
  const start = Math.max(1, Math.min(page - 2, totalPages - windowSize + 1));
  const numbers = [];
  if (start > 1) numbers.push(1);
  if (start > 2) numbers.push("…");
  for (let n = start; n < start + windowSize; n++) numbers.push(n);
  if (start + windowSize <= totalPages - 1) numbers.push("…");
  if (start + windowSize <= totalPages) numbers.push(totalPages);

  const nav = `flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 transition ${colors.hover} disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:border-slate-200 disabled:hover:text-slate-500`;
  const go = (n) => { if (!disabled && n >= 1 && n <= totalPages && n !== page) onPageChange(n); };

  return (
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-t border-slate-200 bg-slate-50/70 px-4 py-3 text-xs text-slate-500">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <span className="font-medium">
          Showing <span className="font-bold text-slate-700">{from.toLocaleString("en-IN")}–{to.toLocaleString("en-IN")}</span> of{" "}
          <span className="font-bold text-slate-700">{totalRecords.toLocaleString("en-IN")}</span>
        </span>
        {onPageSizeChange && (
          <label className="flex items-center gap-2 font-medium">
            Rows per page
            <select
              value={pageSize}
              disabled={disabled}
              onChange={(e) => onPageSizeChange(Number(e.target.value))}
              className={`cursor-pointer rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-bold text-slate-700 outline-none transition focus:ring-2 ${colors.ring}`}
            >
              {sizes.map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </label>
        )}
      </div>

      <div className="flex items-center gap-1.5">
        <button type="button" className={nav} disabled={disabled || page <= 1} onClick={() => go(1)} title="First page" aria-label="First page"><ChevronsLeft size={15} /></button>
        <button type="button" className={nav} disabled={disabled || page <= 1} onClick={() => go(page - 1)} title="Previous page" aria-label="Previous page"><ChevronLeft size={15} /></button>
        <div className="mx-1 flex items-center gap-1">
          {numbers.map((n, i) => (n === "…" ? (
            <span key={`gap-${i}`} className="w-5 select-none text-center font-bold text-slate-400">…</span>
          ) : (
            <button
              key={n}
              type="button"
              disabled={disabled}
              onClick={() => go(n)}
              aria-current={n === page ? "page" : undefined}
              className={`h-8 min-w-[2rem] rounded-lg border px-2 text-xs font-bold transition ${n === page ? colors.active : `border-slate-200 bg-white text-slate-600 ${colors.hover}`}`}
            >
              {n}
            </button>
          )))}
        </div>
        <button type="button" className={nav} disabled={disabled || page >= totalPages} onClick={() => go(page + 1)} title="Next page" aria-label="Next page"><ChevronRight size={15} /></button>
        <button type="button" className={nav} disabled={disabled || page >= totalPages} onClick={() => go(totalPages)} title="Last page" aria-label="Last page"><ChevronsRight size={15} /></button>
      </div>
    </div>
  );
}
