"use client";
import React, { useState } from "react";
import { Wrench, X, Loader2, Check, Layers, Building2 } from "lucide-react";
import InstallationEditFields, { getInstallationFormDefaults } from "@/components/installations/InstallationEditFields";

// The installation form of Order Processing: it is the SAME form (and the same record) as the Edit tab of the Installation page, so a change made
// here shows there and the other way round. Opens when Installation Required is set to Yes (and again when Yes is pressed to edit the details).
export default function InstallationDetailsModal({ batch, onClose, onSave, saving, notify }) {
  const rep = batch?.items?.[0];
  const isBulk = (batch?.items?.length || 0) > 1;
  const [form, setForm] = useState(() => getInstallationFormDefaults(rep));
  const updateField = (field, value) => setForm((prev) => ({ ...prev, [field]: value }));
  if (!batch || !rep) return null;

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 backdrop-blur-sm p-3" onClick={onClose}>
      <div className="bg-white w-full max-w-2xl max-h-[92vh] flex flex-col rounded-xl shadow-2xl overflow-hidden animate-in zoom-in-95 duration-200" onClick={(e) => e.stopPropagation()}>
        <div className="relative bg-gradient-to-br from-indigo-600 via-violet-600 to-purple-700 p-4 text-white">
          <div className="flex justify-between items-start">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 bg-white/20 backdrop-blur-sm rounded-xl flex items-center justify-center"><Wrench size={20} /></div>
              <div>
                <div className="flex items-center gap-2 mb-0.5">
                  <h2 className="text-base font-bold">Installation Details</h2>
                  {isBulk && <span className="px-2 py-0.5 bg-white/20 text-[10px] font-bold rounded-full">{batch.items.length} Items</span>}
                </div>
                <p className="text-indigo-200 text-xs flex items-center gap-1"><Building2 size={11} />{rep.firmName || rep.customerName}</p>
              </div>
            </div>
            <button onClick={onClose} className="p-1.5 hover:bg-white/20 rounded-lg transition-colors" aria-label="Close"><X size={16} /></button>
          </div>
        </div>

        <div className="p-4 flex-1 min-h-0 overflow-y-auto space-y-4">
          {isBulk && (
            <div className="bg-violet-50 border border-violet-200 rounded-lg p-2.5 flex items-center gap-1.5">
              <Layers size={12} className="text-violet-600" />
              <span className="text-xs font-medium text-violet-700">Details apply to all <strong>{batch.items.length} items</strong></span>
            </div>
          )}
          <InstallationEditFields form={form} updateField={updateField} itemCount={batch.items.length} item={rep} notify={notify} />
        </div>

        <div className="shrink-0 bg-slate-50 border-t border-slate-200 px-4 py-3 flex justify-end gap-2">
          <button onClick={onClose} className="px-4 py-2 bg-white border border-slate-200 text-slate-600 rounded-lg font-medium text-xs hover:bg-slate-50 transition-colors">Skip for now</button>
          <button onClick={() => onSave(form)} disabled={saving}
            className="px-5 py-2 bg-gradient-to-r from-indigo-600 to-violet-600 text-white rounded-lg font-semibold text-xs flex items-center gap-1.5 hover:from-indigo-700 hover:to-violet-700 disabled:opacity-50 transition-all shadow-sm">
            {saving ? <><Loader2 size={14} className="animate-spin" />Saving...</> : <><Check size={14} />Save Details</>}
          </button>
        </div>
      </div>
    </div>
  );
}
