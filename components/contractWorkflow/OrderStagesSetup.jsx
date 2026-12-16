"use client";
import React, { useEffect, useState } from "react";
import { Loader2, Receipt, Truck, Save, BellRing } from "lucide-react";
import Swal from "sweetalert2";
import { contractWorkflowService } from "@/lib/services/contractWorkflowService";

const errMsg = (err, fallback) => err?.response?.data?.message || err?.message || fallback;
const field = "w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-800 outline-none transition hover:border-slate-300 focus:border-indigo-400 focus:ring-4 focus:ring-indigo-100";
const label = "mb-1 block text-[11px] font-bold uppercase tracking-wide text-slate-500";

function Num({ value, onChange, min = 0, max = 90 }) {
  return <input type="number" min={min} max={max} value={value} onChange={(e) => onChange(e.target.value)} className={field} />;
}

// Workflow Setup > Billing and Dispatch. Billing starts when the confirmed order is sent to Billing and ends when Billing
// sends it for packing; Dispatch starts then and ends when the order is dispatched. A task is made and closed for each.
export default function OrderStagesSetup() {
  const [data, setData] = useState(null);
  const [form, setForm] = useState(null);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    contractWorkflowService.orderStages()
      .then((r) => { setData(r); setForm(r.settings || null); })
      .catch((err) => Swal.fire("Could not load", errMsg(err, "Failed to load Billing and Dispatch settings."), "error"));
  }, []);

  if (!form) {
    return data ? null : (
      <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-5 py-4 text-sm text-slate-500"><Loader2 size={16} className="animate-spin" /> Loading Billing and Dispatch...</div>
    );
  }
  const set = (k, v) => { setForm((f) => ({ ...f, [k]: v })); setDirty(true); };
  const employees = data.employees || [];
  const pick = (k, placeholder) => (
    <select value={form[k] || ""} onChange={(e) => set(k, e.target.value)} className={field}>
      <option value="">{placeholder}</option>
      {employees.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
    </select>
  );
  const mode = form.dispatchMode;

  const save = async () => {
    setSaving(true);
    try {
      await contractWorkflowService.saveOrderStages(form);
      setDirty(false);
      Swal.fire({ toast: true, position: "top-end", icon: "success", title: "Saved", showConfirmButton: false, timer: 1800 });
    } catch (err) {
      Swal.fire("Could not save", errMsg(err, "Please try again."), "error");
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div className="flex flex-wrap items-start gap-3 border-b border-slate-100 px-5 py-4">
        <div className="mt-0.5 rounded-xl bg-sky-50 p-2.5 text-sky-600"><Receipt size={18} /></div>
        <div className="min-w-0 flex-1">
          <h2 className="text-base font-bold text-slate-900">After the draft order: Billing and Dispatch</h2>
          <p className="mt-0.5 text-xs leading-relaxed text-slate-500">
            For orders made by this workflow, a task is created for Billing when the order is sent to Billing, and for Dispatch once Billing sends it for packing. Tasks close by themselves; anyone can still add or finish a task by hand in the Tasks tab.
          </p>
        </div>
        <label className="flex cursor-pointer items-center gap-2 text-sm font-bold text-slate-700">
          <input type="checkbox" className="h-4 w-4 accent-indigo-600" checked={!!form.enabled} onChange={(e) => set("enabled", e.target.checked)} /> Switched on
        </label>
      </div>

      <div className="grid gap-5 px-5 py-4 lg:grid-cols-2">
        <div className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50/50 p-4">
          <h3 className="flex items-center gap-2 text-sm font-bold text-slate-800"><span className="rounded-lg bg-sky-100 p-1.5 text-sky-600"><Receipt size={15} /></span> Billing (accounts)</h3>
          <div><span className={label}>Employee</span>{pick("billingAssigneeGuid", "Choose the accounts employee")}</div>
          <div><span className={label}>Backup employee</span>{pick("billingBackupGuid", "No backup")}</div>
          <div className="grid grid-cols-2 gap-3">
            <div><span className={label}>Days to bill each order</span><Num value={form.billingMaxDays} onChange={(v) => set("billingMaxDays", v)} /></div>
            <div><span className={label}>Bills per day (target)</span><Num value={form.billingDailyTarget} onChange={(v) => set("billingDailyTarget", v)} max={5000} /></div>
          </div>
          <p className="text-[11px] text-slate-400">Billing is done when the bill is sent for packing. 0 days = no deadline; 0 bills = no daily target.</p>
        </div>

        <div className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50/50 p-4">
          <h3 className="flex items-center gap-2 text-sm font-bold text-slate-800"><span className="rounded-lg bg-orange-100 p-1.5 text-orange-600"><Truck size={15} /></span> Dispatch</h3>
          <div><span className={label}>Employee</span>{pick("dispatchAssigneeGuid", "Choose the dispatch employee")}</div>
          <div><span className={label}>Backup employee</span>{pick("dispatchBackupGuid", "No backup")}</div>
          <div>
            <span className={label}>How the target works</span>
            <select value={mode} onChange={(e) => set("dispatchMode", e.target.value)} className={field}>
              <option value="perOrder">Every order within some days</option>
              <option value="daily">A number of dispatches every day</option>
              <option value="both">Both</option>
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            {(mode === "perOrder" || mode === "both") && (
              <div><span className={label}>Days to dispatch each order</span><Num value={form.dispatchMaxDays} onChange={(v) => set("dispatchMaxDays", v)} /></div>
            )}
            {(mode === "daily" || mode === "both") && (
              <div><span className={label}>Dispatches per day (target)</span><Num value={form.dispatchDailyTarget} onChange={(v) => set("dispatchDailyTarget", v)} max={5000} /></div>
            )}
          </div>
          <p className="text-[11px] text-slate-400">Dispatch is done when the order leaves &quot;Packing in Process&quot;. Days Billing did not use are added to Dispatch&apos;s days.</p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-6 gap-y-3 border-t border-slate-100 bg-slate-50/60 px-5 py-4">
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-700"><BellRing size={15} className="text-indigo-600" /> Alerts</div>
        <label className="flex cursor-pointer items-center gap-2 text-sm text-slate-600">
          <input type="checkbox" className="h-4 w-4 accent-indigo-600" checked={!!form.emailAlerts} onChange={(e) => set("emailAlerts", e.target.checked)} />
          Also send an email (reaches them even when the web app is closed)
        </label>
        <label className="flex cursor-pointer items-center gap-2 text-sm text-slate-600">
          <input type="checkbox" className="h-4 w-4 accent-indigo-600" checked={!!form.whatsappAlerts} onChange={(e) => set("whatsappAlerts", e.target.checked)} />
          Send on WhatsApp too (needs WhatsApp connected on the WhatsApp page and a phone number on the user)
        </label>
        <label className="flex items-center gap-2 text-sm text-slate-600">
          Check the day&apos;s target at
          <select value={form.checkHour} onChange={(e) => set("checkHour", Number(e.target.value))} className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-sm">
            {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{String(h).padStart(2, "0")}:00</option>)}
          </select>
        </label>
        <button type="button" onClick={save} disabled={saving || !dirty}
          className="ml-auto inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-indigo-700 disabled:opacity-50">
          {saving ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />} Save Billing and Dispatch
        </button>
      </div>
    </section>
  );
}
