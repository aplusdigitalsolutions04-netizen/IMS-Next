"use client";
// Reusable combobox with live filtering, extracted from NewDispatch.
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CheckCircle, Search, X } from "lucide-react";

// ── Searchable Select (combobox with live filter) ─────────────────────────────
// Click the field (or press Enter / the down arrow on it) and type: every word you type must appear somewhere in the
// option ("hp ink" finds "HP LaserJet - Ink black"). Up/Down move through the matches, Enter picks one, Esc closes.
export default function SearchableSelect({ value, onChange, options = [], placeholder = "Search...", disabled = false, emptyMsg = "No results found" }) {
  const [open, setOpen]       = useState(false);
  const [query, setQuery]     = useState("");
  const [active, setActive]   = useState(0); // highlighted match
  const containerRef          = useRef(null);
  const inputRef              = useRef(null);
  const listRef               = useRef(null);
  const triggerRef            = useRef(null);
  const panelRef              = useRef(null);
  // The list is drawn on the page itself (a portal, position: fixed) so no card, scroll area or sticky bar can cover or clip it.
  // It opens below the field, or above it when there is more room there, and follows the field while the page scrolls.
  const [pos, setPos]         = useState(null);

  // Close on outside click
  useEffect(() => {
    const handler = (e) => {
      if (containerRef.current && containerRef.current.contains(e.target)) return;
      if (panelRef.current && panelRef.current.contains(e.target)) return;
      setOpen(false);
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  const place = () => {
    const el = triggerRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const below = window.innerHeight - r.bottom - 12;
    const above = r.top - 12;
    const up = below < 260 && above > below;
    const room = Math.max(160, Math.min(up ? above : below, 420));
    setPos({ left: r.left, width: r.width, maxH: room, ...(up ? { bottom: window.innerHeight - r.top + 6 } : { top: r.bottom + 6 }) });
  };
  useLayoutEffect(() => {
    if (!open) return undefined;
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => { window.removeEventListener("resize", place); window.removeEventListener("scroll", place, true); };
  }, [open]);

  // Auto-focus input when dropdown opens
  useEffect(() => { if (open && inputRef.current) inputRef.current.focus(); }, [open]);

  const filtered = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    return words.length ? options.filter((o) => words.every((w) => o.label.toLowerCase().includes(w))) : options;
  }, [options, query]);

  // keep the highlighted row in view while arrowing through a long list
  useEffect(() => {
    if (!open || !listRef.current) return;
    listRef.current.querySelector(`[data-idx="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active, open]);

  const selectedLabel = options.find(o => o.value === value)?.label || "";

  const openList = () => { setQuery(""); setActive(0); setOpen(true); };
  const handleSelect = (opt) => { onChange(opt.value); setOpen(false); setQuery(""); };
  const handleClear  = (e)   => { e.stopPropagation(); onChange(""); setQuery(""); setOpen(false); };

  const onInputKeyDown = (e) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setActive((i) => Math.min(i + 1, Math.max(filtered.length - 1, 0))); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((i) => Math.max(i - 1, 0)); }
    else if (e.key === "Enter") { e.preventDefault(); if (filtered[active]) handleSelect(filtered[active]); }
    else if (e.key === "Escape") { e.preventDefault(); setOpen(false); }
  };

  return (
    <div ref={containerRef} className="relative w-full">
      {/* Trigger / display field */}
      <div
        ref={triggerRef}
        tabIndex={disabled ? -1 : 0}
        onClick={() => { if (disabled) return; if (open) setOpen(false); else openList(); }}
        onKeyDown={(e) => { if (!disabled && !open && (e.key === "Enter" || e.key === "ArrowDown")) { e.preventDefault(); openList(); } }}
        className={`w-full border rounded-xl px-3 py-2.5 text-sm flex items-center justify-between cursor-pointer transition-all shadow-sm outline-none
          ${disabled
            ? "bg-slate-50 border-slate-200 text-slate-400 cursor-not-allowed"
            : open
              ? "border-indigo-400 ring-2 ring-indigo-400/20 bg-white shadow-md"
              : "border-slate-300/80 bg-white hover:shadow-md hover:border-slate-400 focus:border-indigo-400"
          }`}
      >
        <Search size={14} className={`mr-2 flex-shrink-0 ${open ? "text-indigo-500" : "text-slate-400"}`} />
        {open ? (
          /* Search input shown when open */
          <input
            ref={inputRef}
            value={query}
            onChange={e => { setQuery(e.target.value); setActive(0); }}
            onClick={e => e.stopPropagation()}
            onKeyDown={onInputKeyDown}
            placeholder={selectedLabel ? selectedLabel : "Type to search..."}
            className="flex-1 min-w-0 outline-none bg-transparent text-slate-800 placeholder-slate-400 text-sm"
          />
        ) : (
          <span className={`flex-1 min-w-0 truncate ${selectedLabel ? "text-slate-800" : "text-slate-400"}`}>
            {selectedLabel || placeholder}
          </span>
        )}
        <div className="flex items-center gap-1 ml-2 flex-shrink-0">
          {value && !disabled && (
            <button type="button" onClick={handleClear} className="text-slate-400 hover:text-red-400 transition-colors p-0.5 rounded">
              <X size={13} />
            </button>
          )}
          <svg className={`w-4 h-4 text-slate-400 transition-transform ${open ? "rotate-180" : ""}`} fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7"/>
          </svg>
        </div>
      </div>

      {/* Dropdown list (on the page itself, see above) */}
      {open && !disabled && pos && typeof document !== "undefined" && createPortal(
        <div
          ref={panelRef}
          style={{ position: "fixed", left: pos.left, width: pos.width, top: pos.top, bottom: pos.bottom, zIndex: 300 }}
          className="bg-white border border-slate-200 rounded-xl shadow-xl overflow-hidden"
        >
          <div className="px-4 py-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400 bg-slate-50 border-b border-slate-100">
            {query.trim() ? `${filtered.length} of ${options.length} match` : `${options.length} item${options.length === 1 ? "" : "s"}`} · type to search
          </div>
          <div ref={listRef} className="overflow-y-auto" style={{ maxHeight: Math.max(120, pos.maxH - 32) }}>
            {filtered.length === 0 ? (
              <div className="px-4 py-5 text-center text-slate-400 text-xs font-medium">{emptyMsg}</div>
            ) : (
              filtered.map((opt, idx) => (
                <div
                  key={opt.value}
                  data-idx={idx}
                  onClick={() => handleSelect(opt)}
                  onMouseEnter={() => setActive(idx)}
                  className={`px-4 py-2.5 text-sm cursor-pointer transition-colors flex items-center gap-2
                    ${opt.value === value ? "text-indigo-700 font-semibold" : "text-slate-700"}
                    ${idx === active ? "bg-indigo-50" : "hover:bg-slate-50"}`}
                >
                  {opt.value === value && <CheckCircle size={13} className="text-indigo-500 flex-shrink-0" />}
                  {opt.label}
                </div>
              ))
            )}
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}
// ─────────────────────────────────────────────────────────────────────────────
