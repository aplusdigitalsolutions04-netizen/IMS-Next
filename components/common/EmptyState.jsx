"use client";
import React from "react";

// The "nothing here" screen: an icon, what happened, a hint, and an optional button (for example "Clear filters").
export default function EmptyState({ icon: Icon, iconClass = "text-slate-300", title, hint, actionLabel, onAction, className = "" }) {
  return (
    <div className={`ims-fade flex flex-col items-center justify-center px-4 py-10 text-center ${className}`}>
      {Icon && <span className="mb-3 flex h-16 w-16 items-center justify-center rounded-2xl bg-slate-50"><Icon size={34} className={iconClass} /></span>}
      <p className="font-semibold text-slate-600">{title}</p>
      {hint && <p className="mt-0.5 text-sm text-slate-400">{hint}</p>}
      {actionLabel && onAction && (
        <button type="button" onClick={onAction} className="mt-4 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-bold text-white shadow-sm transition hover:bg-indigo-700 active:scale-[.98]">
          {actionLabel}
        </button>
      )}
    </div>
  );
}
