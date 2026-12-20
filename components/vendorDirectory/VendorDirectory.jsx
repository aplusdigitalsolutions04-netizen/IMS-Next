"use client";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import Swal from "sweetalert2";
import { Users, Search, X, Loader2, Pencil, RotateCcw, Info, Copy, Check } from "lucide-react";
import api from "@/lib/client/apiClient";

// Vendor Details: every vendor of Vendor Master, read live. What is changed here stays here; Vendor Master is never changed from this page.
// When Vendor Master changes a value, the new value shows here (it replaces a change made here for that same field).
const errMsg = (err, fb) => err?.response?.data?.message || err?.message || fb;
const inputCls = "w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100";
const TABLE_KEYS = ["firm", "person", "phone", "altPhone", "email", "gst", "state", "pincode", "address", "dealing"];

export default function VendorDirectory() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(null); // { vendor, draft, editing }
  const [saving, setSaving] = useState(false);
  const [copied, setCopied] = useState("");

  // Copy as plain text ("Label: value" lines); an empty field is left out. key = one field, "all" = every field.
  const copyText = async (text, key) => {
    try { await navigator.clipboard.writeText(text); }
    catch {
      const ta = document.createElement("textarea");
      ta.value = text; ta.style.position = "fixed"; ta.style.opacity = "0";
      document.body.appendChild(ta); ta.select();
      try { document.execCommand("copy"); } catch { /* ignore */ }
      document.body.removeChild(ta);
    }
    setCopied(key);
    setTimeout(() => setCopied(""), 1500);
  };
  const allText = (v) => fields.filter((f) => v.values[f.key]).map((f) => `${f.label}: ${v.values[f.key]}`).join("\n");

  const load = useCallback(async () => {
    try { setData((await api.get("/vendor-directory")).data); }
    catch (err) { Swal.fire("Error", errMsg(err, "Could not load the vendors."), "error"); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const fields = useMemo(() => data?.fields || [], [data]);
  const label = (k) => fields.find((f) => f.key === k)?.label || k;
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = data?.vendors || [];
    return q ? list.filter((v) => Object.values(v.values).some((x) => String(x).toLowerCase().includes(q))) : list;
  }, [data, search]);

  const save = async () => {
    setSaving(true);
    try {
      await api.put(`/vendor-directory/${open.vendor.vendorId}`, { values: open.draft });
      setOpen(null);
      await load();
    } catch (err) { Swal.fire("Error", errMsg(err, "Could not save."), "error"); }
    finally { setSaving(false); }
  };
  const resetAll = async () => {
    const ok = await Swal.fire({ title: "Show Vendor Master's values again?", text: "The changes made on this page for this vendor are removed. Vendor Master is not changed.", icon: "question", showCancelButton: true, confirmButtonText: "Yes, reset" });
    if (!ok.isConfirmed) return;
    try { await api.delete(`/vendor-directory/${open.vendor.vendorId}`); setOpen(null); await load(); } catch (err) { Swal.fire("Error", errMsg(err, "Could not reset."), "error"); }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-2xl font-black tracking-tight text-slate-800"><Users size={22} className="text-indigo-600" /> Vendor Details</h2>
          <p className="mt-1 flex items-start gap-1.5 text-sm text-slate-500"><Info size={14} className="mt-0.5 shrink-0" /> All vendors of Vendor Master. A change made here stays here only; Vendor Master does not change. A change in Vendor Master shows here.</p>
        </div>
        <div className="relative"><Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" /><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search vendors" className="w-64 rounded-xl border border-slate-200 bg-white py-2 pl-8 pr-3 text-sm outline-none focus:ring-2 focus:ring-indigo-100" /></div>
      </div>

      {loading ? <div className="flex justify-center py-20"><Loader2 className="animate-spin text-slate-400" /></div> : (
        <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
          <table className="min-w-full divide-y divide-slate-200">
            <thead className="bg-slate-50">
              <tr>
                <th className="w-12 px-4 py-3 text-left text-xs font-bold uppercase tracking-wider text-slate-500">#</th>
                {TABLE_KEYS.map((k) => <th key={k} className="whitespace-nowrap px-4 py-3 text-left text-xs font-bold uppercase tracking-wider text-slate-500">{label(k)}</th>)}
                <th className="w-28 px-4 py-3 text-center text-xs font-bold uppercase tracking-wider text-slate-500">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.length === 0 && <tr><td colSpan={TABLE_KEYS.length + 2} className="px-4 py-12 text-center text-sm text-slate-400">{data?.vendors?.length ? "Nothing matches your search." : "No vendors in Vendor Master yet."}</td></tr>}
              {filtered.map((v, i) => (
                <tr key={v.vendorId} onClick={() => setOpen({ vendor: v, draft: { ...v.values }, editing: false })} className="cursor-pointer hover:bg-indigo-50/40">
                  <td className="px-4 py-3 text-xs font-bold text-slate-400">{i + 1}</td>
                  {TABLE_KEYS.map((k) => (
                    <td key={k} className={`px-4 py-3 text-sm ${k === "firm" ? "font-bold text-slate-900" : v.values[k] ? "text-slate-700" : "text-slate-300"} ${k === "address" || k === "dealing" ? "min-w-[200px] max-w-xs" : "whitespace-nowrap"}`}>
                      <span className={k === "address" || k === "dealing" ? "line-clamp-2" : ""}>{v.values[k] || "-"}</span>
                      {v.edited[k] && <span className="ml-1.5 rounded-full bg-amber-100 px-1.5 py-0.5 text-[9px] font-bold text-amber-700">edited here</span>}
                    </td>
                  ))}
                  <td className="px-4 py-3 text-center" onClick={(e) => e.stopPropagation()}>
                    <button type="button" title="Copy details" onClick={() => copyText(allText(v), v.vendorId)} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-indigo-600">{copied === v.vendorId ? <Check size={15} className="text-emerald-600" /> : <Copy size={15} />}</button>
                    <button type="button" title="Edit" onClick={() => setOpen({ vendor: v, draft: { ...v.values }, editing: true })} className="rounded-lg p-1.5 text-indigo-500 hover:bg-indigo-50"><Pencil size={15} /></button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => !saving && setOpen(null)}>
          <div className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4">
              <h3 className="text-lg font-black text-slate-800">{open.vendor.values.firm || "Vendor"}{!open.editing && <span className="ml-2 text-xs font-bold text-slate-400">Details</span>}</h3>
              <button onClick={() => setOpen(null)} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"><X size={18} /></button>
            </div>
            {!open.editing ? (
              <>
                <div className="flex-1 overflow-y-auto px-6 py-5">
                  <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
                    {fields.map((f) => (
                      <div key={f.key} className={f.key === "address" || f.key === "dealing" ? "sm:col-span-2" : ""}>
                        <dt className="group flex items-center gap-2 text-[11px] font-bold uppercase tracking-wide text-slate-400">{f.label}{open.vendor.edited[f.key] && <span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[9px] normal-case text-amber-700">edited here</span>}{open.vendor.values[f.key] && <button type="button" title="Copy" onClick={() => copyText(open.vendor.values[f.key], f.key)} className="text-slate-300 hover:text-indigo-600">{copied === f.key ? <Check size={12} className="text-emerald-600" /> : <Copy size={12} />}</button>}</dt>
                        <dd className={`mt-0.5 whitespace-pre-wrap break-words text-sm ${open.vendor.values[f.key] ? "font-semibold text-slate-800" : "text-slate-300"}`}>{open.vendor.values[f.key] || "-"}</dd>
                      </div>
                    ))}
                  </dl>
                </div>
                <div className="flex justify-end gap-3 border-t border-slate-100 px-6 py-4">
                  <button onClick={() => copyText(allText(open.vendor), "all")} className="mr-auto flex items-center gap-2 rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-50">{copied === "all" ? <><Check size={14} className="text-emerald-600" /> Copied</> : <><Copy size={14} /> Copy details</>}</button>
                  <button onClick={() => setOpen(null)} className="rounded-xl px-5 py-2.5 text-sm font-bold text-slate-600 hover:bg-slate-100">Close</button>
                  <button onClick={() => setOpen((p) => ({ ...p, editing: true }))} className="flex items-center gap-2 rounded-xl bg-indigo-600 px-6 py-2.5 text-sm font-bold text-white hover:bg-indigo-700"><Pencil size={14} /> Edit</button>
                </div>
              </>
            ) : (
              <>
            <div className="flex-1 overflow-y-auto px-6 py-5">
              <p className="mb-4 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-500">Changes here are kept on this page only. Vendor Master is not changed.</p>
              <div className="grid gap-4 sm:grid-cols-2">
                {fields.map((f) => {
                  const wide = f.key === "address" || f.key === "dealing";
                  const changed = (open.draft[f.key] || "") !== (open.vendor.master[f.key] || "");
                  return (
                    <label key={f.key} className={`block text-xs font-bold text-slate-600 ${wide ? "sm:col-span-2" : ""}`}>
                      <span className="flex items-center justify-between">{f.label}{changed && <button type="button" onClick={() => setOpen((p) => ({ ...p, draft: { ...p.draft, [f.key]: p.vendor.master[f.key] || "" } }))} className="flex items-center gap-1 text-[10px] font-bold text-indigo-600 hover:underline"><RotateCcw size={10} /> use Vendor Master&apos;s</button>}</span>
                      {wide ? <textarea rows={2} value={open.draft[f.key] || ""} onChange={(e) => setOpen((p) => ({ ...p, draft: { ...p.draft, [f.key]: e.target.value } }))} className={`${inputCls} mt-1.5 font-normal`} />
                        : <input value={open.draft[f.key] || ""} onChange={(e) => setOpen((p) => ({ ...p, draft: { ...p.draft, [f.key]: e.target.value } }))} className={`${inputCls} mt-1.5 font-normal`} />}
                    </label>
                  );
                })}
              </div>
            </div>
            <div className="flex items-center justify-between gap-3 border-t border-slate-100 px-6 py-4">
              <button onClick={resetAll} disabled={saving || !Object.keys(open.vendor.edited).length} className="text-sm font-bold text-slate-500 hover:text-indigo-600 disabled:opacity-30">Reset to Vendor Master</button>
              <div className="flex gap-3">
                <button onClick={() => setOpen(null)} disabled={saving} className="rounded-xl px-5 py-2.5 text-sm font-bold text-slate-600 hover:bg-slate-100">Cancel</button>
                <button onClick={save} disabled={saving} className="flex items-center gap-2 rounded-xl bg-indigo-600 px-6 py-2.5 text-sm font-bold text-white hover:bg-indigo-700 disabled:opacity-50">{saving && <Loader2 className="animate-spin" size={14} />} Save</button>
              </div>
            </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
