"use client";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import Swal from "sweetalert2";
import { Plus, Pencil, Trash2, Search, Download, X, Loader2, LayoutList } from "lucide-react";
import api from "@/lib/client/apiClient";

// A page an Admin designed in Custom Pages: a searchable list plus an Add / Edit form, and an Excel export.
const errMsg = (err, fallback) => err?.response?.data?.message || err?.message || fallback;
const inputCls = "w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100";
const fmtDate = (s) => (/^\d{4}-\d{2}-\d{2}$/.test(s || "") ? new Date(`${s}T00:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : s || "");
const show = (f, v) => (f.type === "checkbox" ? (v ? "Yes" : "No") : f.type === "date" ? fmtDate(v) : v === undefined || v === null || v === "" ? "-" : String(v));

export default function CustomPageView({ slug }) {
  const [page, setPage] = useState(null);
  const [access, setAccess] = useState({ view: false, edit: false, del: false });
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [form, setForm] = useState(null); // { guid | null, data }
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const d = (await api.get(`/custom-pages/by-slug/${encodeURIComponent(slug)}`)).data;
      setPage(d.page); setAccess(d.access);
      setRows((await api.get(`/custom-pages/${d.page.guid}/records`)).data.data || []);
      setError("");
    } catch (err) {
      setError(errMsg(err, "Could not open this page."));
    } finally {
      setLoading(false);
    }
  }, [slug]);
  useEffect(() => { setLoading(true); load(); }, [load]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q || !page) return rows;
    return rows.filter((r) => page.fields.some((f) => show(f, r.data[f.id]).toLowerCase().includes(q)));
  }, [rows, search, page]);

  const openForm = (r = null) => {
    const data = {};
    for (const f of page.fields) data[f.id] = r ? (r.data[f.id] ?? (f.type === "checkbox" ? false : "")) : (f.type === "checkbox" ? false : "");
    setForm({ guid: r?.guid || null, data });
  };

  const save = async () => {
    setSaving(true);
    try {
      if (form.guid) await api.put(`/custom-pages/${page.guid}/records/${form.guid}`, { data: form.data });
      else await api.post(`/custom-pages/${page.guid}/records`, { data: form.data });
      setForm(null);
      await load();
    } catch (err) {
      Swal.fire("Error", errMsg(err, "Could not save."), "error");
    } finally {
      setSaving(false);
    }
  };

  const remove = async (r) => {
    const ok = await Swal.fire({ title: "Delete this row?", text: "It disappears from the list.", icon: "warning", showCancelButton: true, confirmButtonText: "Delete", confirmButtonColor: "#e11d48" });
    if (!ok.isConfirmed) return;
    try { await api.delete(`/custom-pages/${page.guid}/records/${r.guid}`); await load(); } catch (err) { Swal.fire("Error", errMsg(err, "Could not delete."), "error"); }
  };

  const exportXlsx = async () => {
    try {
      const res = await api.get(`/custom-pages/${page.guid}/export`, { responseType: "blob" });
      const url = URL.createObjectURL(res.data);
      const a = document.createElement("a");
      a.href = url; a.download = `${page.slug}.xlsx`; document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url);
    } catch (err) {
      Swal.fire("Error", errMsg(err, "Could not download."), "error");
    }
  };

  if (loading) return <div className="flex justify-center py-20"><Loader2 className="animate-spin text-slate-400" /></div>;
  if (error || !page) return <div className="rounded-2xl border border-dashed border-slate-200 py-16 text-center text-sm text-slate-500">{error || "This page does not exist."}</div>;

  const setData = (id, v) => setForm((p) => ({ ...p, data: { ...p.data, [id]: v } }));
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-2xl font-black tracking-tight text-slate-800"><LayoutList size={22} className="text-indigo-600" /> {page.name}</h2>
          {page.description && <p className="mt-1 text-sm text-slate-500">{page.description}</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          <div className="relative"><Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" /><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search" className="rounded-xl border border-slate-200 bg-white py-2 pl-8 pr-3 text-sm outline-none focus:ring-2 focus:ring-indigo-100" /></div>
          <button onClick={exportXlsx} className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-bold text-slate-700 hover:bg-slate-50"><Download size={15} /> Excel</button>
          {access.edit && <button onClick={() => openForm()} className="flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-bold text-white hover:bg-indigo-700"><Plus size={15} /> Add</button>}
        </div>
      </div>

      <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
        <table className="min-w-full divide-y divide-slate-200">
          <thead className="bg-slate-50">
            <tr>
              <th className="w-12 px-4 py-3 text-left text-xs font-bold uppercase tracking-wider text-slate-500">#</th>
              {page.fields.map((f) => <th key={f.id} className="whitespace-nowrap px-4 py-3 text-left text-xs font-bold uppercase tracking-wider text-slate-500">{f.label}</th>)}
              {(access.edit || access.del) && <th className="w-24 px-4 py-3 text-center text-xs font-bold uppercase tracking-wider text-slate-500">Action</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {filtered.length === 0 && <tr><td colSpan={page.fields.length + 2} className="px-4 py-12 text-center text-sm text-slate-400">{rows.length ? "Nothing matches your search." : "Nothing added yet."}</td></tr>}
            {filtered.map((r, i) => (
              <tr key={r.guid} className="hover:bg-slate-50/70">
                <td className="px-4 py-3 text-xs font-bold text-slate-400">{i + 1}</td>
                {page.fields.map((f) => <td key={f.id} className="px-4 py-3 text-sm text-slate-700">{show(f, r.data[f.id])}</td>)}
                {(access.edit || access.del) && (
                  <td className="px-4 py-3"><div className="flex justify-center gap-1">
                    {access.edit && <button onClick={() => openForm(r)} title="Edit" className="rounded-lg p-1.5 text-indigo-500 hover:bg-indigo-50"><Pencil size={15} /></button>}
                    {access.del && <button onClick={() => remove(r)} title="Delete" className="rounded-lg p-1.5 text-rose-500 hover:bg-rose-50"><Trash2 size={15} /></button>}
                  </div></td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {form && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => !saving && setForm(null)}>
          <div className="flex max-h-[92vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4">
              <h3 className="text-lg font-black text-slate-800">{form.guid ? "Edit" : "Add"} &middot; {page.name}</h3>
              <button onClick={() => setForm(null)} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"><X size={18} /></button>
            </div>
            <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5">
              {page.fields.map((f) => (
                <label key={f.id} className="block text-xs font-bold text-slate-600">
                  {f.label}{f.required ? <span className="text-rose-500"> *</span> : null}
                  {f.type === "checkbox" ? <div className="mt-1.5"><input type="checkbox" className="h-4 w-4" checked={!!form.data[f.id]} onChange={(e) => setData(f.id, e.target.checked)} /></div>
                    : f.type === "dropdown" ? <select value={form.data[f.id] ?? ""} onChange={(e) => setData(f.id, e.target.value)} className={`${inputCls} mt-1.5`}><option value="">Select</option>{f.options.map((o) => <option key={o} value={o}>{o}</option>)}</select>
                    : <input type={f.type === "number" ? "number" : f.type === "date" ? "date" : "text"} value={form.data[f.id] ?? ""} onChange={(e) => setData(f.id, e.target.value)} className={`${inputCls} mt-1.5`} />}
                </label>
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
