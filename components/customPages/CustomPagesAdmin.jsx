"use client";
import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import Swal from "sweetalert2";
import { LayoutList, Plus, Pencil, Trash2, X, Loader2, ArrowUp, ArrowDown, ExternalLink } from "lucide-react";
import api from "@/lib/client/apiClient";
import { MAIN_MENU } from "@/components/common/Sidebar";
import { CUSTOM_GROUP_ID } from "@/lib/client/customMenu";

// Admin only: design a simple list-and-form page (name, fields, who may see / add & edit / delete). No code needed.
const errMsg = (err, fallback) => err?.response?.data?.message || err?.message || fallback;
const inputCls = "w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100";
const TYPES = [["text", "Text"], ["number", "Number"], ["date", "Date"], ["dropdown", "Dropdown"], ["checkbox", "Yes / No tick"]];
const newField = () => ({ id: "", label: "", type: "text", required: false, options: "" });
const EMPTY = { guid: null, name: "", description: "", menuGroup: CUSTOM_GROUP_ID, fields: [newField()] };
// the sub-menus a page can sit in (the same groups as the sidebar), plus its own "Custom Pages" group
const MENU_CHOICES = [...MAIN_MENU.filter((e) => e.children).sort((a, b) => a.order - b.order).map((e) => ({ id: e.id, label: e.label })), { id: CUSTOM_GROUP_ID, label: "Custom Pages (its own group at the end)" }];
const menuLabel = (id) => MENU_CHOICES.find((m) => m.id === id)?.label || "Custom Pages";

export default function CustomPagesAdmin() {
  const [pages, setPages] = useState([]);
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const r = await api.get("/custom-pages?admin=1");
      setPages(r.data.pages || []);
      window.dispatchEvent(new Event("custom-pages-changed"));
    } catch (err) {
      Swal.fire("Error", errMsg(err, "Could not load the pages."), "error");
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const openForm = (p = null) => setForm(p
    ? { guid: p.guid, name: p.name, description: p.description || "", menuGroup: p.menuGroup || CUSTOM_GROUP_ID, fields: p.fields.map((f) => ({ id: f.id, label: f.label, type: f.type, required: !!f.required, options: (f.options || []).join(", ") })) }
    : { ...EMPTY, fields: [newField()] });
  const setField = (i, patch) => setForm((p) => ({ ...p, fields: p.fields.map((f, k) => (k === i ? { ...f, ...patch } : f)) }));
  const move = (i, d) => setForm((p) => { const a = [...p.fields]; const j = i + d; if (j < 0 || j >= a.length) return p; [a[i], a[j]] = [a[j], a[i]]; return { ...p, fields: a }; });

  const save = async () => {
    setSaving(true);
    try {
      const body = { name: form.name, description: form.description, menuGroup: form.menuGroup, fields: form.fields.map((f) => ({ id: f.id || undefined, label: f.label, type: f.type, required: f.required, options: f.type === "dropdown" ? f.options : [] })) };
      if (form.guid) await api.put(`/custom-pages/${form.guid}`, body); else await api.post("/custom-pages", body);
      setForm(null);
      await load();
    } catch (err) {
      Swal.fire("Error", errMsg(err, "Could not save."), "error");
    } finally {
      setSaving(false);
    }
  };

  const remove = async (p) => {
    const r = await Swal.fire({ title: `Remove "${p.name}"?`, text: "The page disappears from the menu. The records people entered are not erased from the database.", icon: "warning", showCancelButton: true, confirmButtonText: "Remove", confirmButtonColor: "#e11d48" });
    if (!r.isConfirmed) return;
    try { await api.delete(`/custom-pages/${p.guid}`); await load(); } catch (err) { Swal.fire("Error", errMsg(err, "Could not remove."), "error"); }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-2xl font-black tracking-tight text-slate-800"><LayoutList size={24} className="text-indigo-600" /> Custom Pages</h2>
          <p className="mt-1 text-sm text-slate-500">Make a simple page with a list and a form, for example a visit log or a complaint list. Choose its fields and the menu it sits under. Then give roles access in Manage Roles.</p>
        </div>
        <button onClick={() => openForm()} className="flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-bold text-white shadow hover:bg-indigo-700"><Plus size={16} /> New page</button>
      </div>

      {loading ? <div className="flex justify-center py-16"><Loader2 className="animate-spin text-slate-400" /></div>
        : pages.length === 0 ? <div className="rounded-2xl border border-dashed border-slate-200 py-16 text-center text-sm text-slate-400">No custom page yet. Click &ldquo;New page&rdquo;.</div>
        : (
          <div className="grid gap-3 md:grid-cols-2">
            {pages.map((p) => (
              <div key={p.guid} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="truncate text-base font-black text-slate-800">{p.name}</div>
                    <div className="mt-0.5 text-xs text-slate-500">{p.fields.length} field{p.fields.length === 1 ? "" : "s"}: {p.fields.map((f) => f.label).join(", ")}</div>
                  </div>
                  <div className="flex shrink-0 gap-1">
                    <Link href={`/cp/${p.slug}`} title="Open the page" className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"><ExternalLink size={15} /></Link>
                    <button onClick={() => openForm(p)} title="Edit" className="rounded-lg p-1.5 text-indigo-500 hover:bg-indigo-50"><Pencil size={15} /></button>
                    <button onClick={() => remove(p)} title="Remove" className="rounded-lg p-1.5 text-rose-500 hover:bg-rose-50"><Trash2 size={15} /></button>
                  </div>
                </div>
                <p className="mt-2 text-[11px] text-slate-400">Menu: {menuLabel(p.menuGroup)}</p>
              </div>
            ))}
          </div>
        )}

      {form && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => !saving && setForm(null)}>
          <div className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4">
              <h3 className="text-lg font-black text-slate-800">{form.guid ? "Edit page" : "New page"}</h3>
              <button onClick={() => setForm(null)} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"><X size={18} /></button>
            </div>
            <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block text-xs font-bold text-slate-600">Page name
                  <input value={form.name} onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))} placeholder="e.g. Vendor visit log" className={`${inputCls} mt-1.5`} />
                </label>
                <label className="block text-xs font-bold text-slate-600">Short note (optional)
                  <input value={form.description} onChange={(e) => setForm((p) => ({ ...p, description: e.target.value }))} className={`${inputCls} mt-1.5`} />
                </label>
              </div>

              <div>
                <p className="mb-2 text-xs font-black uppercase tracking-wide text-indigo-500">Fields</p>
                <div className="space-y-2">
                  {form.fields.map((f, i) => (
                    <div key={i} className="rounded-xl border border-slate-200 p-3">
                      <div className="grid items-center gap-2 sm:grid-cols-[1fr_150px_auto_auto]">
                        <input value={f.label} onChange={(e) => setField(i, { label: e.target.value })} placeholder="Field name" className={inputCls} />
                        <select value={f.type} onChange={(e) => setField(i, { type: e.target.value })} className={inputCls}>{TYPES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
                        <label className={`flex items-center gap-1.5 text-xs font-bold ${f.type === "checkbox" ? "text-slate-300" : "text-slate-600"}`}><input type="checkbox" className="h-4 w-4" disabled={f.type === "checkbox"} checked={f.required && f.type !== "checkbox"} onChange={(e) => setField(i, { required: e.target.checked })} /> Required</label>
                        <div className="flex gap-0.5">
                          <button type="button" onClick={() => move(i, -1)} className="rounded p-1.5 text-slate-400 hover:bg-slate-100"><ArrowUp size={14} /></button>
                          <button type="button" onClick={() => move(i, 1)} className="rounded p-1.5 text-slate-400 hover:bg-slate-100"><ArrowDown size={14} /></button>
                          <button type="button" disabled={form.fields.length === 1} onClick={() => setForm((p) => ({ ...p, fields: p.fields.filter((_, k) => k !== i) }))} className="rounded p-1.5 text-rose-500 hover:bg-rose-50 disabled:opacity-30"><Trash2 size={14} /></button>
                        </div>
                      </div>
                      {f.type === "dropdown" && <input value={f.options} onChange={(e) => setField(i, { options: e.target.value })} placeholder="Choices, separated by commas (e.g. Open, In progress, Closed)" className={`${inputCls} mt-2`} />}
                    </div>
                  ))}
                </div>
                <button type="button" onClick={() => setForm((p) => ({ ...p, fields: [...p.fields, newField()] }))} className="mt-2 inline-flex items-center gap-1 rounded-lg bg-indigo-50 px-3 py-1.5 text-xs font-bold text-indigo-700 hover:bg-indigo-100"><Plus size={13} /> Add field</button>
              </div>

              <div className="rounded-xl border border-slate-200 p-3">
                <label className="block text-xs font-black text-slate-700">Show this page under
                  <select value={form.menuGroup} onChange={(e) => setForm((p) => ({ ...p, menuGroup: e.target.value }))} className={`${inputCls} mt-1.5 font-normal`}>{MENU_CHOICES.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}</select>
                </label>
                <p className="mt-2 text-[11px] text-slate-400">Who can see, add/edit or delete this page is given in <b>Manage Roles</b> (or a user&apos;s custom access), inside the same sub-menu. Admin can always do everything.</p>
              </div>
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
