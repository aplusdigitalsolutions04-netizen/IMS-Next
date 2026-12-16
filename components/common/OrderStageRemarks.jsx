"use client";
import React, { useState } from "react";
import { MessageSquare, Loader2 } from "lucide-react";
import Swal from "sweetalert2";
import api from "@/lib/client/apiClient";

// The Billing remarks and the Dispatch remarks of an order. The remarks of this stage are written here; the other stage's are shown to read.
//   field: "billing" | "dispatch"; order: one item row of the order; onSaved(text): the parent updates the order it shows / reloads.
export default function OrderStageRemarks({ order, field, onSaved, canEdit = true }) {
  const mine = field === "billing" ? "billingRemarks" : "dispatchRemarks";
  const other = field === "billing" ? "dispatchRemarks" : "billingRemarks";
  const [text, setText] = useState(order?.[mine] || "");
  const [saving, setSaving] = useState(false);
  const orderGuid = order?._orderId || order?.orderGuid;
  const save = async () => {
    setSaving(true);
    try {
      const r = await api.put("/orders/remarks", { orderGuid, field, remarks: text });
      onSaved?.(r.data.remarks || "");
      Swal.fire({ toast: true, position: "top-end", icon: "success", title: "Remarks saved", showConfirmButton: false, timer: 1400 });
    } catch (err) { Swal.fire("Could not save", err?.response?.data?.message || err.message || "Failed.", "error"); } finally { setSaving(false); }
  };
  const label = field === "billing" ? "Billing" : "Dispatch";
  return (
    <div className="col-span-2 pt-2 border-t border-slate-100 space-y-2">
      <p className="text-[10px] text-slate-400 font-bold uppercase flex items-center gap-1"><MessageSquare size={11} /> {label} remarks</p>
      {canEdit ? (
        <>
          <textarea value={text} onChange={(e) => setText(e.target.value)} rows={2} placeholder={`Add ${label.toLowerCase()} remarks...`} className="w-full border border-slate-200 rounded-lg p-2 text-xs focus:ring-2 focus:ring-indigo-200 focus:border-indigo-400 outline-none resize-none" />
          <button type="button" onClick={save} disabled={saving || text.trim() === String(order?.[mine] || "").trim()} className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-bold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-40">{saving ? <Loader2 size={12} className="animate-spin" /> : null} Save remarks</button>
        </>
      ) : <p className="text-xs text-slate-700 whitespace-pre-wrap">{order?.[mine] || "-"}</p>}
      {order?.[other] ? <div className="rounded-lg bg-slate-50 border border-slate-200 p-2"><p className="text-[10px] text-slate-400 font-bold uppercase mb-0.5">{field === "billing" ? "Dispatch" : "Billing"} remarks</p><p className="text-xs text-slate-700 whitespace-pre-wrap">{order[other]}</p></div> : null}
    </div>
  );
}
