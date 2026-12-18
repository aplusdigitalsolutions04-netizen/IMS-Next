"use client";
import React, { useEffect } from "react";
import { X } from "lucide-react";

// A panel that slides in from the right over the page: for looking at one record without leaving the list.
// Esc or a click on the dark area closes it. Children are the body; `footer` is a row of buttons pinned at the bottom.
export default function SideDrawer({ open, onClose, title, subtitle, footer, children, widthClass = "max-w-md" }) {
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => { if (e.key === "Escape") onClose?.(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[110]" role="dialog" aria-modal="true" aria-label={title || "Details"}>
      <div className="ims-fade absolute inset-0 bg-slate-900/40 backdrop-blur-[2px]" onClick={onClose} />
      <aside className={`ims-drawer absolute right-0 top-0 flex h-full w-full ${widthClass} flex-col bg-white shadow-2xl`}>
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <div className="min-w-0">
            <h3 className="truncate text-lg font-extrabold text-slate-800">{title}</h3>
            {subtitle ? <p className="mt-0.5 truncate text-xs text-slate-400">{subtitle}</p> : null}
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="shrink-0 rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"><X size={18} /></button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer ? <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 bg-slate-50 px-5 py-3">{footer}</div> : null}
      </aside>
    </div>
  );
}
