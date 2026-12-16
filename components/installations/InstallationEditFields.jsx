"use client";
import { parseReports, joinReports } from "@/lib/installationReports";
import React, { useState } from "react";
import { Wrench, User, Phone, Calendar, IndianRupee, MessageSquare, Zap, Plus, Trash2, Paperclip, Upload, Loader2 } from "lucide-react";
import { format, addDays } from "date-fns";
import InstallerSuggest from "@/components/installations/InstallerSuggest";
import { installationsService } from "@/lib/services/installationsService";
import { parseInstallationExtras, extrasTotal } from "@/lib/client/installation";

// ONE installation form, used by the Installation page (Edit tab) and by Order Processing (the popup that opens when Installation Required is
// switched to Yes), so both ask for the same things and save to the same record (order_installations):
// status, technician (with the Installer Master suggestions for the delivery pincode), schedule, charges, extra material / labour lines,
// whether the amount is added to the order total, the installation report and remarks.
export const STATUSES = ["Pending", "Scheduled", "In Progress", "Completed", "Cancelled"];

export const getInstallationFormDefaults = (item) => ({
  technicianName: item?.technicianName || "",
  technicianContact: item?.technicianContact || "",
  installationStatus: item?.installationStatus || "Pending",
  installationCharges: item?.installationCharges || "",
  installationRemarks: item?.installationRemarks || "",
  scheduledDate: item?.scheduledDate ? format(new Date(item.scheduledDate), "yyyy-MM-dd") : "",
  installationIncluded: !!Number(item?.installationIncluded),
  installationExtras: parseInstallationExtras(item?.installationExtras).map((e) => ({ label: e.label || "", amount: e.amount ?? "" })),
  installationReport: item?.installationReport || "",
});

// the PIN code printed in a delivery address (the last 6-digit number)
export const pincodeOf = (address) => { const m = String(address || "").match(/(?<!\d)\d{6}(?!\d)/g); return m ? m[m.length - 1] : ""; };
export const addressOf = (item) => item?.shippingAddress || item?.address || item?.buyerAddress || "";

const FormField = ({ label, icon: Icon, type = "text", value, onChange, placeholder, prefix }) => (
  <div>
    <label className="flex items-center gap-1 text-xs font-medium text-slate-700 mb-1.5"><Icon size={12} className="text-slate-400" />{label}</label>
    <div className="relative">
      {prefix && <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 text-xs font-medium">{prefix}</span>}
      <input type={type} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder}
        className={`w-full border border-slate-200 rounded-lg p-2.5 text-xs focus:ring-2 focus:ring-indigo-200 focus:border-indigo-400 outline-none transition-all ${prefix ? "pl-6" : ""}`} />
    </div>
  </div>
);

/** form / updateField: the caller's state. itemCount: how many items the order has (charges are per item). item: one item row (for the delivery address). */
export default function InstallationEditFields({ form, updateField, itemCount = 1, item, notify }) {
  const isBulk = itemCount > 1;
  const [uploading, setUploading] = useState(false);
  const address = addressOf(item);
  const updateExtra = (idx, key, value) => updateField("installationExtras", form.installationExtras.map((e, i) => (i === idx ? { ...e, [key]: value } : e)));
  const uploadReport = async (file) => {
    if (!file) return;
    setUploading(true);
    try { updateField("installationReport", joinReports([...parseReports(form.installationReport), await installationsService.uploadReport(file)])); notify?.("Report uploaded. Press Save to keep it.", "success"); }
    catch (err) { notify?.(err?.response?.data?.message || err.message || "Upload failed", "error"); } finally { setUploading(false); }
  };
  const openReport = (filename) => window.open((process.env.NEXT_PUBLIC_API_URL || "") + "/uploads/" + filename, "_blank", "noopener,noreferrer");
  const formCharges = (Number(form.installationCharges) || 0) * itemCount;
  const formExtras = extrasTotal(form.installationExtras);
  const formTotal = formCharges + formExtras;

  return (
    <div className="space-y-4">
      <div className="bg-amber-50 rounded-lg p-3 border border-amber-200">
        <h3 className="text-[10px] font-bold text-amber-700 uppercase tracking-wider mb-2 flex items-center gap-1"><Zap size={10} /> Status</h3>
        <div className="flex flex-wrap gap-1.5">
          {STATUSES.map((s) => (
            <button key={s} type="button" onClick={() => updateField("installationStatus", s)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold border-2 transition-all ${form.installationStatus === s
                ? s === "Cancelled" ? "bg-rose-500 text-white border-rose-500 shadow" : "bg-indigo-600 text-white border-indigo-600 shadow"
                : s === "Cancelled" ? "bg-white text-rose-600 border-rose-200 hover:border-rose-400" : "bg-white text-slate-600 border-slate-200 hover:border-indigo-400"}`}>{s}</button>
          ))}
        </div>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <FormField label="Technician Name" icon={User} value={form.technicianName} onChange={(v) => updateField("technicianName", v)} placeholder="Enter name" />
        <FormField label="Technician Contact" icon={Phone} type="tel" value={form.technicianContact} onChange={(v) => updateField("technicianContact", v)} placeholder="Enter phone" />
        <div className="md:col-span-2">
          <InstallerSuggest address={address} pincode={pincodeOf(address)} selectedName={form.technicianName}
            onPick={(i) => { updateField("technicianName", i.name); updateField("technicianContact", i.phone || form.technicianContact); }} />
        </div>
        <div>
          <FormField label="Scheduled Date" icon={Calendar} type="date" value={form.scheduledDate} onChange={(v) => updateField("scheduledDate", v)} />
          <div className="flex gap-1 mt-1.5">
            {[{ label: "Today", days: 0 }, { label: "Tomorrow", days: 1 }, { label: "+7D", days: 7 }].map((d) => (
              <button key={d.label} type="button" onClick={() => updateField("scheduledDate", format(addDays(new Date(), d.days), "yyyy-MM-dd"))}
                className="px-2 py-1 text-[10px] font-medium bg-slate-100 text-slate-600 rounded hover:bg-slate-200 transition-colors">{d.label}</button>
            ))}
          </div>
        </div>
        <div>
          <FormField label={isBulk ? "Charges (per item)" : "Charges"} icon={IndianRupee} type="number" value={form.installationCharges} onChange={(v) => updateField("installationCharges", v)} placeholder="0" prefix="₹" />
          <div className="flex gap-1 mt-1.5">
            {[500, 1000, 1500, 2000].map((amt) => (
              <button key={amt} type="button" onClick={() => updateField("installationCharges", amt)}
                className="px-2 py-1 text-[10px] font-medium bg-emerald-50 text-emerald-600 rounded hover:bg-emerald-100 border border-emerald-200 transition-colors">₹{amt}</button>
            ))}
          </div>
        </div>
        <div className="md:col-span-2 rounded-lg border border-slate-200 p-3 space-y-2">
          <div className="flex items-center justify-between">
            <label className="flex items-center gap-1 text-xs font-bold text-slate-700"><Wrench size={12} className="text-slate-400" /> Extra material and labour</label>
            <button type="button" onClick={() => updateField("installationExtras", [...form.installationExtras, { label: "", amount: "" }])} className="inline-flex items-center gap-1 text-[11px] font-bold text-indigo-600 hover:underline"><Plus size={12} /> Add line</button>
          </div>
          <p className="text-[11px] text-slate-500">When the work needs more than the basic charge (pipe, cable, extra technician...), add each cost here so it is clear what was spent on what.</p>
          {form.installationExtras.length === 0 && <p className="text-[11px] italic text-slate-400">No extra lines.</p>}
          {form.installationExtras.map((e, idx) => (
            <div key={idx} className="grid grid-cols-[1fr_8rem_auto] gap-2 items-center">
              <input value={e.label} onChange={(ev) => updateExtra(idx, "label", ev.target.value)} placeholder="e.g. Pipe, Cable, Technician" className="border border-slate-200 rounded-lg p-2 text-xs focus:ring-2 focus:ring-indigo-200 focus:border-indigo-400 outline-none" />
              <input type="number" min="0" value={e.amount} onChange={(ev) => updateExtra(idx, "amount", ev.target.value)} placeholder="₹ 0" className="border border-slate-200 rounded-lg p-2 text-xs focus:ring-2 focus:ring-indigo-200 focus:border-indigo-400 outline-none" />
              <button type="button" onClick={() => updateField("installationExtras", form.installationExtras.filter((_, i) => i !== idx))} className="p-1.5 text-rose-500 hover:bg-rose-50 rounded-lg" title="Remove"><Trash2 size={14} /></button>
            </div>
          ))}
        </div>
        <div className="md:col-span-2 rounded-lg border border-slate-200 p-3 space-y-2">
          <label className="text-xs font-bold text-slate-700">Is the installation amount included in the order total?</label>
          <div className="flex gap-2">
            {[{ v: false, label: "Excluded", hint: "billed separately / not charged" }, { v: true, label: "Included", hint: "added to the order total" }].map((o) => (
              <button key={o.label} type="button" onClick={() => updateField("installationIncluded", o.v)}
                className={"flex-1 rounded-lg border-2 px-3 py-2 text-left transition-all " + (form.installationIncluded === o.v ? (o.v ? "border-emerald-500 bg-emerald-50" : "border-indigo-500 bg-indigo-50") : "border-slate-200 hover:border-slate-300")}>
                <span className="block text-xs font-bold text-slate-800">{o.label}</span>
                <span className="block text-[10px] text-slate-500">{o.hint}</span>
              </button>
            ))}
          </div>
          <div className={"rounded-lg px-3 py-2 text-xs font-semibold " + (form.installationIncluded ? "bg-emerald-50 text-emerald-800 border border-emerald-200" : "bg-slate-50 text-slate-600 border border-slate-200")}>
            {form.installationIncluded
              ? <>Installation total <b>₹{formTotal.toLocaleString("en-IN")}</b> (charge ₹{formCharges.toLocaleString("en-IN")}{formExtras > 0 ? " + extras ₹" + formExtras.toLocaleString("en-IN") : ""}) will be added to the order total in Billing.</>
              : <>Not added to the order total. (Installation total would be ₹{formTotal.toLocaleString("en-IN")}.)</>}
          </div>
        </div>
        <div className="md:col-span-2 rounded-lg border border-slate-200 p-3 space-y-2">
          <label className="flex items-center gap-1 text-xs font-bold text-slate-700"><Paperclip size={12} className="text-slate-400" /> Installation reports</label>
          {parseReports(form.installationReport).map((f) => (
            <div key={f} className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 border border-slate-200 px-3 py-2">
              <button type="button" onClick={() => openReport(f)} className="truncate text-xs font-bold text-indigo-600 hover:underline">{f}</button>
              <button type="button" onClick={() => updateField("installationReport", joinReports(parseReports(form.installationReport).filter((x) => x !== f)))} className="text-[11px] font-bold text-rose-600 hover:underline shrink-0">Remove</button>
            </div>
          ))}
          <label className="flex items-center justify-center gap-2 rounded-lg border-2 border-dashed border-slate-300 px-3 py-4 text-xs font-semibold text-slate-500 cursor-pointer hover:border-indigo-400 hover:text-indigo-600">
            {uploading ? <><Loader2 size={14} className="animate-spin" /> Uploading...</> : <><Upload size={14} /> Upload a report (PDF or photo) - you can add more than one</>}
            <input type="file" accept=".pdf,image/*" className="hidden" disabled={uploading} onChange={(ev) => { uploadReport(ev.target.files?.[0]); ev.target.value = ""; }} />
          </label>
        </div>
        <div className="md:col-span-2">
          <label className="flex items-center gap-1 text-xs font-medium text-slate-700 mb-1.5"><MessageSquare size={12} className="text-slate-400" />Remarks</label>
          <textarea value={form.installationRemarks} onChange={(e) => updateField("installationRemarks", e.target.value)} placeholder="Add notes..." rows={2}
            className="w-full border border-slate-200 rounded-lg p-2.5 text-xs focus:ring-2 focus:ring-indigo-200 focus:border-indigo-400 outline-none resize-none transition-all" />
        </div>
      </div>
    </div>
  );
}
