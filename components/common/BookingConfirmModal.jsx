"use client";
import React from "react";
import { AlertCircle, IndianRupee, Loader2, Package } from "lucide-react";

/**
 * Asks "book this shipment?" with a summary and what it will cost, before anything is sent to the courier.
 * rows: [[label, value], ...]  amount: number | null (null = could not be worked out)  warning: optional text
 */
export default function BookingConfirmModal({ open, title, rows = [], amount, amountNote, warning, footnote, confirmLabel = "Confirm & book", busy = false, onConfirm, onCancel }) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[110] flex items-center justify-center bg-slate-900/50 p-4" onClick={() => !busy && onCancel?.()}>
      <div className="w-full max-w-md bg-white rounded-2xl shadow-xl p-6 space-y-4" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2">
          <Package size={18} className="text-indigo-600" />
          <h3 className="text-base font-bold text-slate-800">{title}</h3>
        </div>

        <dl className="text-sm divide-y divide-slate-100 border border-slate-100 rounded-xl overflow-hidden">
          {rows.filter(([, v]) => v !== undefined && v !== null && v !== "").map(([k, v]) => (
            <div key={k} className="flex justify-between gap-4 px-3 py-2">
              <dt className="text-slate-500 shrink-0">{k}</dt>
              <dd className="text-slate-800 font-medium text-right break-words min-w-0">{v}</dd>
            </div>
          ))}
        </dl>

        <div className={`rounded-xl p-3 flex items-center justify-between gap-3 ${amount != null ? "bg-indigo-50 border border-indigo-100" : "bg-slate-50 border border-slate-200"}`}>
          <div>
            <p className="text-[11px] font-bold uppercase text-slate-500">Estimated freight</p>
            {amountNote && <p className="text-[11px] text-slate-500 mt-0.5">{amountNote}</p>}
          </div>
          <p className="text-2xl font-bold text-indigo-700 flex items-center whitespace-nowrap">
            {amount != null ? <><IndianRupee size={20} />{amount}</> : "Not available"}
          </p>
        </div>

        {warning && <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-2 flex items-start gap-1.5"><AlertCircle size={13} className="mt-0.5 shrink-0" /> {warning}</p>}
        <p className="text-[11px] text-slate-400">{footnote || "Booking sends the shipment to the courier; the freight is charged to your account after pickup. If you need to cancel it later, use Cancel shipment (Delhivery B2C) or the courier's own portal."}</p>

        <div className="flex justify-end gap-2">
          <button type="button" disabled={busy} onClick={onCancel} className="px-4 py-2 rounded-xl text-sm font-semibold text-slate-600 hover:bg-slate-100 disabled:opacity-50">Cancel</button>
          <button type="button" disabled={busy} onClick={onConfirm} className="px-4 py-2 rounded-xl text-sm font-bold bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50 flex items-center gap-1.5">
            {busy && <Loader2 size={14} className="animate-spin" />} {amount != null ? `${confirmLabel} (₹${amount})` : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
