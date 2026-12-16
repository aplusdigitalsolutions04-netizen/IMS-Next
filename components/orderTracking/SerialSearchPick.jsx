"use client";
// Scan-or-search box for the order edit "Add Serial" panel. One box does both:
//  - scan / paste a full serial and press Enter (or leave the box) - it is matched exactly, like before;
//  - type part of a serial number or of the model name - a list of matching available serials opens, click one to pick it.
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Search, X } from "lucide-react";

const MAX_SHOWN = 60;

export default function SerialSearchPick({ serials, models, text, onText, onEnter, onBlurValue, onPick, onClear, placeholder }) {
  const [open, setOpen] = useState(false);
  const boxRef = useRef(null);
  const inputRef = useRef(null);
  const listRef = useRef(null);
  const [rect, setRect] = useState(null);

  // The list is drawn in <body> at the input's screen position, so the card around it (overflow hidden) can't cut it off.
  useLayoutEffect(() => {
    if (!open || !inputRef.current) return undefined;
    const update = () => setRect(inputRef.current.getBoundingClientRect());
    update();
    window.addEventListener("scroll", update, true);
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("scroll", update, true);
      window.removeEventListener("resize", update);
    };
  }, [open]);

  const modelName = (s) => models?.find((m) => String(m.id || m.guid) === String(s.modelGuid || s.modelId))?.name || "";

  const rows = useMemo(() => {
    const term = String(text || "").trim().toLowerCase();
    const avail = serials.filter((s) => (s.status || "").trim().toLowerCase() === "available");
    const list = term
      ? avail.filter((s) => String(s.value || s.serialNumber || "").toLowerCase().includes(term) || modelName(s).toLowerCase().includes(term))
      : avail;
    return { total: list.length, shown: list.slice(0, MAX_SHOWN) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serials, models, text]);

  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => { if (boxRef.current?.contains(e.target) || listRef.current?.contains(e.target)) return; setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  return (
    <div ref={boxRef} className="relative">
      <Search size={12} className="absolute left-2 top-1/2 -translate-y-1/2 text-slate-400" />
      <input
        ref={inputRef}
        type="text"
        autoFocus
        value={text}
        placeholder={placeholder}
        onFocus={() => setOpen(true)}
        onChange={(e) => { onText(e.target.value); setOpen(true); }}
        onKeyDown={(e) => {
          if (e.key === "Enter") { e.preventDefault(); setOpen(false); onEnter?.(e.target.value); }
          if (e.key === "Escape") setOpen(false);
        }}
        onBlur={(e) => onBlurValue?.(e.target.value)}
        className="w-full border border-slate-300 rounded-md pl-7 pr-7 py-1.5 text-[11px] font-mono outline-none focus:ring-2 focus:ring-emerald-500 bg-white"
      />
      {text ? (
        <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => { onClear?.(); inputRef.current?.focus(); }} className="absolute right-1.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-red-600" title="Clear"><X size={12} /></button>
      ) : null}
      {open && rect && typeof document !== "undefined" && createPortal(
        <div
          ref={listRef}
          style={{ position: "fixed", top: rect.bottom + 4, left: rect.left, width: Math.max(rect.width, 260), maxHeight: Math.max(120, Math.min(260, window.innerHeight - rect.bottom - 16)) }}
          className="z-[200] overflow-y-auto rounded-md border border-slate-200 bg-white shadow-lg">
          {rows.shown.length === 0 ? (
            <div className="px-3 py-3 text-[11px] text-slate-400 text-center">No available serial matches.</div>
          ) : (
            <>
              {rows.shown.map((s) => (
                <button
                  type="button"
                  key={s.id || s.guid}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => { onPick(s); setOpen(false); }}
                  className="w-full text-left px-3 py-1.5 hover:bg-emerald-50 border-b border-slate-50 last:border-0"
                >
                  <span className="block font-mono text-[11px] font-semibold text-slate-700">{s.value || s.serialNumber}</span>
                  <span className="block truncate text-[10px] text-slate-400">{modelName(s) || "Unknown model"}</span>
                </button>
              ))}
              {rows.total > MAX_SHOWN && (
                <div className="px-3 py-1.5 text-[10px] text-slate-400 text-center bg-slate-50">Showing {MAX_SHOWN} of {rows.total} - type more to narrow down</div>
              )}
            </>
          )}
        </div>,
        document.body
      )}
    </div>
  );
}
