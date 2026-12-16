"use client";
import React, { useEffect, useMemo, useState } from "react";
import Swal from "sweetalert2";
import { ShieldCheck, Plus, Edit2, Trash2, Loader2, ExternalLink, X, Search } from "lucide-react";
import api from "@/lib/client/apiClient";
import { legacyApi } from "@/lib/client/http";
import { reloadBrandWarranty } from "@/lib/client/brandWarranty";

const inputCls = "w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm outline-none transition focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100";
const EMPTY = { guid: null, brandName: "", checkUrl: "", defaultPeriod: "", note: "" };
const errMsg = (e) => e?.response?.data?.message || e?.message || "Something went wrong";

// Brand Warranty: for each brand, the link where a serial number's warranty is checked online ({SERIAL} is replaced by the serial
// number), the usual warranty period and a note. The Billing and Order screens show a "<brand> Warranty" link on every serial of a
// brand that has a link here.
export default function BrandWarranty() {
  const [rules, setRules] = useState([]);
  const [brands, setBrands] = useState([]);
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");

  const load = async () => {
    try {
      const r = await api.get("/brand-warranty");
      setRules(r.data?.data || []);
    } catch (e) {
      Swal.fire("Error", errMsg(e), "error");
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    load();
    legacyApi.get("/Inventory/GetBrandDropdown").then((r) => setBrands((r.data?.data || []).map((b) => b.Text).filter(Boolean))).catch(() => {});
  }, []);

  const freeBrands = useMemo(() => brands.filter((b) => !rules.some((r) => r.brandName.toLowerCase() === b.toLowerCase())), [brands, rules]);
  const shown = rules.filter((r) => !search.trim() || r.brandName.toLowerCase().includes(search.trim().toLowerCase()));

  const save = async (e) => {
    e.preventDefault();
    setError("");
    if (!form.brandName) { setError("Choose the brand."); return; }
    setSaving(true);
    try {
      const body = { brandName: form.brandName, checkUrl: form.checkUrl, defaultPeriod: form.defaultPeriod, note: form.note };
      if (form.guid) await api.put(`/brand-warranty/${form.guid}`, body);
      else await api.post("/brand-warranty", body);
      setForm(null);
      await load();
      reloadBrandWarranty();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setSaving(false);
    }
  };

  const remove = async (r) => {
    const ok = await Swal.fire({ title: "Delete?", text: `${r.brandName} will no longer show a warranty link.`, icon: "warning", showCancelButton: true, confirmButtonColor: "#e11d48", confirmButtonText: "Yes, delete" });
    if (!ok.isConfirmed) return;
    try {
      await api.delete(`/brand-warranty/${r.guid}`);
      await load();
      reloadBrandWarranty();
    } catch (err) {
      Swal.fire("Error", errMsg(err), "error");
    }
  };

  const testLink = () => {
    const serial = window.prompt("Type a serial number to test this link:");
    if (serial && form?.checkUrl) window.open(form.checkUrl.split("{SERIAL}").join(encodeURIComponent(serial.trim())), "_blank", "noopener,noreferrer");
  };

  return (
    <div className="flex flex-1 flex-col text-slate-900">
      <div className="flex flex-1 flex-col overflow-hidden rounded-lg border border-slate-200 bg-white shadow-sm ring-1 ring-slate-100">
        <div className="border-b border-slate-100 px-5 py-5">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
            <div>
              <h1 className="flex items-center gap-2 text-2xl font-extrabold tracking-tight text-slate-950"><ShieldCheck size={24} className="text-indigo-600" /> Brand Warranty</h1>
              <p className="mt-1 text-sm font-medium text-slate-500">For each brand: where its serial numbers are checked for warranty, and the usual warranty period. Billing and Order screens use this for every item of that brand.</p>
            </div>
            <button onClick={() => { setError(""); setForm({ ...EMPTY }); }} className="inline-flex items-center justify-center gap-2 rounded-lg bg-slate-950 px-4 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-slate-800">
              <Plus size={18} /> Add brand
            </button>
          </div>
        </div>

        <div className="border-b border-slate-100 bg-slate-50/50 p-4">
          <div className="relative max-w-md">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input className={`${inputCls} pl-9`} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search a brand..." />
          </div>
        </div>

        {loading ? (
          <div className="flex min-h-48 items-center justify-center"><Loader2 className="animate-spin text-indigo-600" size={28} /></div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full text-left text-sm">
              <thead className="bg-slate-50 text-xs font-bold uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="w-14 px-5 py-3 text-center">#</th>
                  <th className="px-5 py-3">Brand</th>
                  <th className="px-5 py-3">Warranty check link</th>
                  <th className="px-5 py-3">Usual period</th>
                  <th className="px-5 py-3">Note</th>
                  <th className="w-28 px-5 py-3 text-center">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {shown.length === 0 && <tr><td colSpan={6} className="px-5 py-10 text-center text-slate-400">No brand has a warranty setting yet. Click Add brand.</td></tr>}
                {shown.map((r, i) => (
                  <tr key={r.guid} className="hover:bg-slate-50/60">
                    <td className="px-5 py-3 text-center text-xs font-bold text-slate-400">{i + 1}</td>
                    <td className="px-5 py-3 font-bold text-slate-800">{r.brandName}</td>
                    <td className="max-w-md px-5 py-3 text-xs text-slate-600"><span className="inline-flex items-center gap-1.5 break-all">{r.checkUrl ? <><ExternalLink size={12} className="shrink-0 text-indigo-500" /> {r.checkUrl}</> : <span className="text-slate-400">No link</span>}</span></td>
                    <td className="px-5 py-3 text-slate-700">{r.defaultPeriod || "-"}</td>
                    <td className="px-5 py-3 text-xs text-slate-500">{r.note || "-"}</td>
                    <td className="px-5 py-3">
                      <div className="flex items-center justify-center gap-1">
                        <button onClick={() => { setError(""); setForm({ guid: r.guid, brandName: r.brandName, checkUrl: r.checkUrl || "", defaultPeriod: r.defaultPeriod || "", note: r.note || "" }); }} title="Edit" className="rounded-lg p-1.5 text-slate-400 hover:bg-indigo-50 hover:text-indigo-600"><Edit2 size={15} /></button>
                        <button onClick={() => remove(r)} title="Delete" className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"><Trash2 size={15} /></button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {!loading && freeBrands.length > 0 && (
          <p className="border-t border-slate-100 px-5 py-3 text-xs text-slate-500">Brands with no setting yet: {freeBrands.join(", ")}</p>
        )}
      </div>

      {form && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-900/50 p-4" onClick={() => !saving && setForm(null)}>
          <form onSubmit={save} onClick={(e) => e.stopPropagation()} className="flex max-h-[94vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4">
              <h3 className="text-lg font-bold text-slate-900">{form.guid ? "Edit brand warranty" : "Add brand warranty"}</h3>
              <button type="button" onClick={() => setForm(null)} disabled={saving} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"><X size={18} /></button>
            </div>
            <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5">
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-600">Brand <span className="text-red-500">*</span></label>
                <select className={inputCls} value={form.brandName} disabled={!!form.guid} onChange={(e) => setForm((p) => ({ ...p, brandName: e.target.value }))}>
                  <option value="">Choose a brand...</option>
                  {(form.guid ? [form.brandName] : freeBrands).map((b) => <option key={b} value={b}>{b}</option>)}
                </select>
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-600">Warranty check link</label>
                <input className={inputCls} value={form.checkUrl} onChange={(e) => setForm((p) => ({ ...p, checkUrl: e.target.value }))} placeholder="https://support.hp.com/in-en/checkwarranty?serialnumber={SERIAL}" />
                <p className="mt-1 text-[11px] text-slate-400">Open the brand&apos;s warranty-check page, type any serial, and copy the address. Replace the serial number in it with <b>{"{SERIAL}"}</b>. Leave empty if the brand has no online check.</p>
                {form.checkUrl.includes("{SERIAL}") && <button type="button" onClick={testLink} className="mt-1.5 text-xs font-bold text-indigo-600 hover:underline">Test this link</button>}
              </div>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-slate-600">Usual warranty period</label>
                  <input className={inputCls} value={form.defaultPeriod} maxLength={40} onChange={(e) => setForm((p) => ({ ...p, defaultPeriod: e.target.value }))} placeholder="e.g. 1 Year, 3 Years, 6 Months" />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-slate-600">Note</label>
                  <input className={inputCls} value={form.note} maxLength={500} onChange={(e) => setForm((p) => ({ ...p, note: e.target.value }))} placeholder="e.g. Claims through the HP care desk" />
                </div>
              </div>
              {error && <p className="rounded-lg border border-red-200 bg-red-50 p-2 text-sm text-red-700">{error}</p>}
            </div>
            <div className="flex justify-end gap-2 border-t border-slate-100 bg-slate-50/60 px-6 py-4">
              <button type="button" disabled={saving} onClick={() => setForm(null)} className="rounded-lg px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-100">Cancel</button>
              <button type="submit" disabled={saving} className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-6 py-2 text-sm font-bold text-white hover:bg-indigo-700 disabled:opacity-60">
                {saving && <Loader2 size={14} className="animate-spin" />} Save
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
