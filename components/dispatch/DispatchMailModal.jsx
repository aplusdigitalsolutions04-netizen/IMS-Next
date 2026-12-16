"use client";
import React from "react";
import { createPortal } from "react-dom";
import { Mail, X } from "lucide-react";
import EmailComposeTab from "@/components/orderTracking/EmailComposeTab";

/**
 * The order's mail window on the Dispatch page: the same Email tab as in Order Processing (mail tasks, templates, history,
 * attachments to tick, preview, confirm and send), limited to the dispatch and the warranty mails.
 * auto = opened by itself right after a courier / tracking ID was saved: goes straight to the preview of the mail that is due
 * (a list to tick when there are two), and closes by itself when none is due.
 * Opened by the "Send mail" button: shows the dispatch / warranty templates only, to pick one.
 */
export default function DispatchMailModal({ orderGuid, label, auto = false, onClose }) {
  // the card has a max-w-* class, so the global "Drawers" style opens it as a side drawer
  // drawn on document.body above every other drawer (the Update Logistics drawer is still open when the mail window is opened from it)
  if (typeof document === "undefined") return null;
  return createPortal(
    <div className="fixed inset-0 z-[400] flex items-center justify-center bg-slate-900/50 p-3" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="flex max-h-[92vh] w-full max-w-4xl flex-col rounded-2xl bg-white shadow-2xl">
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-5 py-3">
          <div className="flex items-center gap-2">
            <Mail size={18} className="text-indigo-600" />
            <h3 className="text-base font-extrabold text-slate-800">Send mail{label ? ` · ${label}` : ""}</h3>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100" title="Close"><X size={18} /></button>
        </div>
        <div className="flex-1 overflow-y-auto p-4">
          <EmailComposeTab orderGuid={orderGuid} autoOpenPending={auto} dispatchOnly onNothingPending={auto ? onClose : undefined} onAllDone={onClose} />
        </div>
      </div>
    </div>,
    document.body,
  );
}
