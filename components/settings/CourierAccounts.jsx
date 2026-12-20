"use client";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import Swal from "sweetalert2";
import { Truck, Plus, Pencil, Trash2, X, Loader2, Building2, Star } from "lucide-react";
import api from "@/lib/client/apiClient";
import { COURIER_PROVIDERS } from "@/lib/courierFields";

// Admin only. Every courier account in one place, and which companies use each one: one company, a few, or all of them.
// A company with more than one account for a courier gets a dropdown in Dispatch; the account marked "default" is preselected there.
const errMsg = (err, fallback) => err?.response?.data?.message || err?.message || fallback;
const inputCls = "w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100";
const EMPTY = { guid: null, provider: "delhivery_b2c", name: "", values: {}, allCompanies: false, companyGuids: [], defaultFor: [] };

function FieldInput({ field, form, setValue, existing }) {
  const v = form.values[field.key];
  const isSetSecret = field.secret && existing?.values?.[field.key]?.isSet;
  const common = { className: inputCls, value: v ?? "", onChange: (e) => setValue(field.key, e.target.value) };
  if (field.kind === "lines") return <textarea rows={3} {...common} />;
  return <input type={field.secret ? "password" : "text"} autoComplete="new-password" placeholder={isSetSecret ? "Saved. Leave blank to keep it." : ""} {...common} />;
}

export default function CourierAccounts() {
  const [accounts, setAccounts] = useState([]);
  const [companies, setCompanies] = useState([]);
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const r = await api.get("/courier-accounts/admin");
      setAccounts(r.data.accounts || []);
      setCompanies(r.data.companies || []);
    } catch (err) {
      Swal.fire("Error", errMsg(err, "Could not load the courier accounts."), "error");
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const nameOf = useMemo(() => new Map(companies.map((c) => [c.guid, c.name])), [companies]);
  const existing = form?.guid ? accounts.find((a) => a.guid === form.guid) : null;

  const openForm = (a = null) => {
    if (!a) { setForm({ ...EMPTY, values: {} }); return; }
    const values = {};
    for (const f of COURIER_PROVIDERS[a.provider]?.fields || []) if (!f.secret) values[f.key] = a.values?.[f.key]?.value ?? "";
    setForm({ guid: a.guid, provider: a.provider, name: a.name, values, allCompanies: a.allCompanies, companyGuids: [...a.companyGuids], defaultFor: [...a.defaultFor] });
  };
  const setValue = (k, v) => setForm((p) => ({ ...p, values: { ...p.values, [k]: v } }));
  const toggle = (key, id) => setForm((p) => {
    const has = p[key].includes(id);
    const next = has ? p[key].filter((x) => x !== id) : [...p[key], id];
    // a company that is un-ticked can no longer have this account as its default (unless the account is for all companies)
    return key === "companyGuids" && has && !p.allCompanies ? { ...p, companyGuids: next, defaultFor: p.defaultFor.filter((x) => x !== id) } : { ...p, [key]: next };
  });

  const save = async () => {
    if (!form.name.trim()) { Swal.fire("Name needed", "Give the account a name.", "warning"); return; }
    if (!form.allCompanies && form.companyGuids.length === 0) { Swal.fire("Choose companies", "Tick at least one company, or All companies.", "warning"); return; }
    setSaving(true);
    try {
      const body = { provider: form.provider, name: form.name.trim(), values: form.values, allCompanies: form.allCompanies, companyGuids: form.companyGuids, defaultFor: form.defaultFor };
      if (form.guid) await api.put("/courier-accounts/admin", { ...body, guid: form.guid });
      else await api.post("/courier-accounts/admin", body);
      setForm(null);
      await load();
    } catch (err) {
      Swal.fire("Error", errMsg(err, "Could not save the account."), "error");
    } finally {
      setSaving(false);
    }
  };

  const remove = async (a) => {
    const r = await Swal.fire({ title: `Delete "${a.name}"?`, text: "Shipments already booked with it keep their record but can no longer be looked up through it.", icon: "warning", showCancelButton: true, confirmButtonText: "Delete", confirmButtonColor: "#e11d48" });
    if (!r.isConfirmed) return;
    try { await api.delete(`/courier-accounts/admin?guid=${a.guid}`); await load(); } catch (err) { Swal.fire("Error", errMsg(err, "Could not delete."), "error"); }
  };

  const groups = useMemo(() => {
    if (!form) return [];
    const by = new Map();
    for (const f of COURIER_PROVIDERS[form.provider]?.fields || []) {
      const g = f.group || "Details";
      if (!by.has(g)) by.set(g, []);
      by.get(g).push(f);
    }
    return [...by.entries()];
  }, [form]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-2xl font-black tracking-tight text-slate-800"><Truck size={24} className="text-indigo-600" /> Courier Accounts</h2>
          <p className="mt-1 text-sm text-slate-500">One account can be used by one company, a few companies or all of them. Where a company has more than one account for a courier, Dispatch shows a dropdown and preselects its default.</p>
        </div>
        <button onClick={() => openForm()} className="flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-bold text-white shadow hover:bg-indigo-700"><Plus size={16} /> Add account</button>
      </div>

      {loading ? <div className="flex justify-center py-16"><Loader2 className="animate-spin text-slate-400" /></div>
        : accounts.length === 0 ? <div className="rounded-2xl border border-dashed border-slate-200 py-16 text-center text-sm text-slate-400">No account yet. Click &ldquo;Add account&rdquo;.</div>
        : (
          <div className="grid gap-3 md:grid-cols-2">
            {accounts.map((a) => (
              <div key={a.guid} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="truncate text-base font-black text-slate-800">{a.name}</div>
                    <span className="mt-1 inline-block rounded-full border border-indigo-100 bg-indigo-50 px-2.5 py-0.5 text-[11px] font-bold text-indigo-700">{COURIER_PROVIDERS[a.provider]?.label || a.provider}</span>
                  </div>
                  <div className="flex shrink-0 gap-1">
                    <button onClick={() => openForm(a)} title="Edit" className="rounded-lg p-1.5 text-indigo-500 hover:bg-indigo-50"><Pencil size={15} /></button>
                    <button onClick={() => remove(a)} title="Delete" className="rounded-lg p-1.5 text-rose-500 hover:bg-rose-50"><Trash2 size={15} /></button>
                  </div>
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-1.5">
                  <Building2 size={13} className="text-slate-400" />
                  {a.allCompanies ? <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-emerald-700">All companies</span>
                    : a.companyGuids.map((c) => (
                      <span key={c} className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-600">
                        {nameOf.get(c) || "Company"}{a.defaultFor.includes(c) && <Star size={10} className="fill-amber-400 text-amber-500" title="Default for this company" />}
                      </span>
                    ))}
                </div>
                {a.allCompanies && a.defaultFor.length > 0 && (
                  <p className="mt-2 text-[11px] text-slate-500"><Star size={10} className="mr-1 inline fill-amber-400 text-amber-500" />Default for: {a.defaultFor.map((c) => nameOf.get(c) || "Company").join(", ")}</p>
                )}
              </div>
            ))}
          </div>
        )}

      {form && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => !saving && setForm(null)}>
          <div className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4">
              <h3 className="text-lg font-black text-slate-800">{form.guid ? "Edit account" : "Add account"}</h3>
              <button onClick={() => setForm(null)} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"><X size={18} /></button>
            </div>
            <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block text-xs font-bold text-slate-600">Courier
                  <select value={form.provider} disabled={!!form.guid} onChange={(e) => setForm((p) => ({ ...p, provider: e.target.value, values: {} }))} className={`${inputCls} mt-1.5 disabled:bg-slate-50`}>
                    {Object.entries(COURIER_PROVIDERS).map(([k, d]) => <option key={k} value={k}>{d.label}</option>)}
                  </select>
                </label>
                <label className="block text-xs font-bold text-slate-600">Account name
                  <input value={form.name} onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))} placeholder="e.g. Delhivery Main" className={`${inputCls} mt-1.5`} />
                </label>
              </div>

              <div className="rounded-xl border border-slate-200 p-4">
                <p className="mb-2 text-xs font-black uppercase tracking-wide text-indigo-500">Companies that can use this account</p>
                <label className="mb-2 flex items-center gap-2 text-sm font-bold text-slate-700">
                  <input type="checkbox" className="h-4 w-4" checked={form.allCompanies} onChange={(e) => setForm((p) => ({ ...p, allCompanies: e.target.checked }))} /> All companies
                </label>
                <div className="grid gap-1.5 sm:grid-cols-2">
                  {companies.map((c) => {
                    const on = form.allCompanies || form.companyGuids.includes(c.guid);
                    return (
                      <div key={c.guid} className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm ${on ? "border-indigo-200 bg-indigo-50/50" : "border-slate-100"}`}>
                        <label className="flex min-w-0 items-center gap-2">
                          <input type="checkbox" className="h-4 w-4" checked={form.companyGuids.includes(c.guid)} onChange={() => toggle("companyGuids", c.guid)} />
                          <span className="truncate font-semibold text-slate-700">{c.name}</span>
                        </label>
                        <label className={`flex shrink-0 items-center gap-1 text-[11px] font-bold ${on ? "text-amber-700" : "text-slate-300"}`} title="Preselected in this company's Dispatch">
                          <input type="checkbox" className="h-3.5 w-3.5" disabled={!on} checked={form.defaultFor.includes(c.guid)} onChange={() => toggle("defaultFor", c.guid)} /> Default
                        </label>
                      </div>
                    );
                  })}
                </div>
                <p className="mt-2 text-[11px] text-slate-400">&ldquo;Default&rdquo; = the account Dispatch preselects for that company. A company has one default per courier: marking it here replaces its old default.</p>
              </div>

              {groups.map(([name, fields]) => (
                <div key={name}>
                  <p className="mb-2 text-xs font-black uppercase tracking-wide text-indigo-500">{name}</p>
                  <div className="grid gap-3 sm:grid-cols-2">
                    {fields.map((f) => (
                      <label key={f.key} className={`block text-xs font-bold text-slate-600 ${f.wide || f.kind === "lines" ? "sm:col-span-2" : ""}`}>
                        {f.label}{f.required ? <span className="text-rose-500"> *</span> : null}
                        <div className="mt-1.5"><FieldInput field={f} form={form} setValue={setValue} existing={existing} /></div>
                        {f.hint && <span className="mt-1 block text-[11px] font-normal text-slate-400">{f.hint}</span>}
                      </label>
                    ))}
                  </div>
                </div>
              ))}
            </div>
            <div className="flex justify-end gap-3 border-t border-slate-100 px-6 py-4">
              <button onClick={() => setForm(null)} disabled={saving} className="rounded-xl px-5 py-2.5 text-sm font-bold text-slate-600 hover:bg-slate-100">Cancel</button>
              <button onClick={save} disabled={saving} className="flex items-center gap-2 rounded-xl bg-indigo-600 px-6 py-2.5 text-sm font-bold text-white hover:bg-indigo-700 disabled:opacity-50">{saving && <Loader2 className="animate-spin" size={14} />} Save</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
