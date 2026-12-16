"use client";
import React, { useEffect, useMemo, useState } from "react";
import { Building2, Edit2, Factory, Loader2, Plus, Search, Trash2, X } from "lucide-react";
import Swal from "sweetalert2";
import { oemService } from "@/lib/services/oemService";
import { legacyApi } from "@/lib/client/http";
import { hasPermission } from "@/lib/client/rbac";

const EMPTY = { guid: null, company: "", contactPerson: "", mobile: "", categories: [], tags: [], remark: "", gemActive: false };
const inputCls = "w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm outline-none transition focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100";
const uniqueSorted = (list) => [...new Set(list.filter(Boolean))].sort((a, b) => a.localeCompare(b));

// A text box with a suggestion list under it that opens on click and narrows as you type.
// Picking a suggestion calls onPick; plain typing keeps working, so a brand-new value can always be entered.
function SuggestBox({ value, onChange, onPick, onEnter, suggestions, placeholder, autoFocus = false }) {
  const [open, setOpen] = useState(false);
  const q = value.trim().toLowerCase();
  const shown = suggestions.filter((s) => !q || s.toLowerCase().includes(q)).slice(0, 50);
  return (
    <div className="relative">
      <input
        autoFocus={autoFocus}
        className={inputCls}
        value={value}
        placeholder={placeholder}
        onChange={(e) => { onChange(e.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={(e) => { if (e.key === "Enter" && onEnter) { e.preventDefault(); onEnter(); } if (e.key === "Escape") setOpen(false); }}
      />
      {open && shown.length > 0 && (
        <ul className="absolute z-20 mt-1 max-h-52 w-full overflow-y-auto rounded-lg border border-slate-200 bg-white py-1 shadow-lg">
          {shown.map((s) => (
            // onMouseDown (not onClick) so the pick happens before the input loses focus and closes the list
            <li key={s} onMouseDown={(e) => { e.preventDefault(); onPick(s); setOpen(false); }} className="cursor-pointer px-3 py-2 text-sm text-slate-700 hover:bg-indigo-50 hover:text-indigo-700">{s}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

// Several values as chips: type (or pick from the list) and press Enter / comma; the chips show under the box.
function ChipField({ label, values, onChange, suggestions = [], placeholder, hint }) {
  const [draft, setDraft] = useState("");
  const add = (text) => {
    const incoming = String(text).split(",").map((t) => t.trim().slice(0, 60)).filter(Boolean);
    if (!incoming.length) return;
    const have = new Set(values.map((v) => v.toLowerCase()));
    const fresh = incoming.filter((t) => !have.has(t.toLowerCase()) && have.add(t.toLowerCase()));
    if (fresh.length) onChange([...values, ...fresh].slice(0, 30));
    setDraft("");
  };
  const remove = (v) => onChange(values.filter((x) => x !== v));
  const chosen = new Set(values.map((v) => v.toLowerCase()));
  return (
    <div
      // clicking away from the box keeps whatever was typed instead of losing it
      onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget) && draft.trim()) add(draft); }}
    >
      <label className="mb-1.5 block text-xs font-semibold text-slate-600">{label}</label>
      <SuggestBox
        value={draft}
        onChange={(v) => (v.endsWith(",") ? add(v) : setDraft(v))}
        onPick={add}
        onEnter={() => add(draft)}
        suggestions={suggestions.filter((s) => !chosen.has(s.toLowerCase()))}
        placeholder={placeholder}
      />
      {values.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2">
          {values.map((v) => (
            <span key={v} className="inline-flex items-center gap-1 rounded-full border border-indigo-100 bg-indigo-50 py-1 pl-3 pr-1.5 text-sm font-bold text-indigo-700">
              {v}
              <button type="button" onClick={() => remove(v)} className="rounded-full p-0.5 hover:bg-indigo-100" aria-label={`Remove ${v}`}><X size={14} /></button>
            </span>
          ))}
        </div>
      )}
      {hint && <p className="mt-1 text-[11px] text-slate-400">{hint}</p>}
    </div>
  );
}

// Company picker: a dropdown of the companies in the OEM Companies list, with search. A name that is not in the list can be added
// from here ("+ Add ... as a new company"), and it then shows in this list and in the Companies screen.
function CompanyPicker({ value, names, onSelect, onCreate, canManage, autoFocus = false }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const text = q.trim().toLowerCase();
  const shown = names.filter((n) => !text || n.toLowerCase().includes(text));
  const exact = names.some((n) => n.toLowerCase() === text);
  const canCreate = canManage && !!text && !exact;
  const pick = (n) => { onSelect(n); setOpen(false); setQ(""); };
  const create = async () => {
    setBusy(true);
    try { pick(await onCreate(q.trim())); } finally { setBusy(false); }
  };
  return (
    <div className="relative">
      <input
        autoFocus={autoFocus}
        className={inputCls}
        value={open ? q : value}
        placeholder="Select or search a company"
        onFocus={() => { setQ(""); setOpen(true); }}
        onChange={(e) => { setQ(e.target.value); setOpen(true); }}
        onBlur={() => setOpen(false)}
        onKeyDown={(e) => {
          if (e.key === "Escape") setOpen(false);
          if (e.key === "Enter") { e.preventDefault(); if (shown.length === 1) pick(shown[0]); else if (canCreate && !shown.length) create(); }
        }}
      />
      {open && (
        <ul className="absolute z-20 mt-1 max-h-60 w-full overflow-y-auto rounded-lg border border-slate-200 bg-white py-1 shadow-lg">
          {shown.map((n) => (
            // onMouseDown (not onClick) so the pick happens before the input loses focus and closes the list
            <li key={n} onMouseDown={(e) => { e.preventDefault(); pick(n); }}
              className={`cursor-pointer px-3 py-2 text-sm hover:bg-indigo-50 hover:text-indigo-700 ${n === value ? "bg-indigo-50 font-bold text-indigo-700" : "text-slate-700"}`}>{n}</li>
          ))}
          {canCreate && (
            <li onMouseDown={(e) => { e.preventDefault(); if (!busy) create(); }}
              className="cursor-pointer border-t border-slate-100 px-3 py-2 text-sm font-bold text-emerald-700 hover:bg-emerald-50">+ Add &quot;{q.trim()}&quot; as a new company</li>
          )}
          {!shown.length && !canCreate && <li className="px-3 py-2 text-sm text-slate-400">No company found</li>}
        </ul>
      )}
    </div>
  );
}

// Companies screen (drawer): add, rename and delete the company names an OEM can belong to.
function CompaniesDrawer({ companies, canManage, canDelete, onClose, onChanged }) {
  const [name, setName] = useState("");
  const [editId, setEditId] = useState(null);
  const [editName, setEditName] = useState("");
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState("");
  const shown = companies.filter((c) => !search.trim() || c.name.toLowerCase().includes(search.trim().toLowerCase()));

  const run = async (fn, okMsg) => {
    setBusy(true);
    try { await fn(); await onChanged(); if (okMsg) Swal.fire({ toast: true, position: "top-end", icon: "success", title: okMsg, showConfirmButton: false, timer: 1500 }); return true; }
    catch (err) { Swal.fire("Error", err.response?.data?.message || err.message || "Something went wrong", "error"); return false; }
    finally { setBusy(false); }
  };
  const add = async (e) => {
    e.preventDefault();
    if (!name.trim()) return;
    if (await run(() => oemService.addCompany(name.trim()), "Company added")) setName("");
  };
  const saveEdit = async (c) => {
    if (!editName.trim() || editName.trim() === c.name) { setEditId(null); return; }
    if (await run(() => oemService.updateCompany(c.guid, editName.trim()), "Company updated")) setEditId(null);
  };
  const remove = async (c) => {
    const ok = await Swal.fire({ title: "Delete company?", text: `${c.name} will be removed from the list.`, icon: "warning", showCancelButton: true, confirmButtonColor: "#e11d48", confirmButtonText: "Yes, delete" });
    if (ok.isConfirmed) run(() => oemService.deleteCompany(c.guid), "Company deleted");
  };

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-900/50 p-4" onClick={onClose}>
      <div className="flex max-h-[94vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl bg-white shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4">
          <h3 className="text-lg font-bold text-slate-900">OEM Companies</h3>
          <button type="button" onClick={onClose} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"><X size={18} /></button>
        </div>
        <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5">
          <p className="text-xs text-slate-500">One company can have many OEMs. A company added here shows in the Company dropdown when you add or edit an OEM.</p>
          {canManage && (
            <form onSubmit={add} className="flex gap-2">
              <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} placeholder="New company name" maxLength={200} />
              <button type="submit" disabled={busy || !name.trim()} className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-bold text-white hover:bg-indigo-700 disabled:opacity-50"><Plus size={16} /> Add</button>
            </form>
          )}
          <div className="relative">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input className={`${inputCls} pl-9`} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search companies..." />
          </div>
          <div className="overflow-hidden rounded-xl border border-slate-200">
            <table className="min-w-full text-left text-sm">
              <thead className="bg-slate-50 text-[11px] font-bold uppercase tracking-wide text-slate-500">
                <tr><th className="w-12 px-4 py-2.5 text-center">#</th><th className="px-4 py-2.5">Company</th><th className="w-24 px-4 py-2.5 text-center">OEMs</th><th className="w-28 px-4 py-2.5 text-center">Action</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {shown.length === 0 && <tr><td colSpan={4} className="px-4 py-8 text-center text-slate-400">No company yet.</td></tr>}
                {shown.map((c, i) => (
                  <tr key={c.guid}>
                    <td className="px-4 py-2.5 text-center text-xs font-bold text-slate-400">{i + 1}</td>
                    <td className="px-4 py-2.5 font-semibold text-slate-800">
                      {editId === c.guid
                        ? <input autoFocus className={inputCls} value={editName} onChange={(e) => setEditName(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); saveEdit(c); } if (e.key === "Escape") setEditId(null); }} />
                        : c.name}
                    </td>
                    <td className="px-4 py-2.5 text-center"><span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-bold text-indigo-700">{c.oemCount}</span></td>
                    <td className="px-4 py-2.5">
                      <div className="flex items-center justify-center gap-1">
                        {editId === c.guid ? (
                          <>
                            <button type="button" disabled={busy} onClick={() => saveEdit(c)} className="rounded-lg bg-indigo-600 px-2.5 py-1 text-xs font-bold text-white hover:bg-indigo-700">Save</button>
                            <button type="button" onClick={() => setEditId(null)} className="rounded-lg px-2 py-1 text-xs font-semibold text-slate-500 hover:bg-slate-100">Cancel</button>
                          </>
                        ) : (
                          <>
                            {canManage && <button type="button" onClick={() => { setEditId(c.guid); setEditName(c.name); }} title="Rename" className="rounded-lg p-1.5 text-slate-400 hover:bg-indigo-50 hover:text-indigo-600"><Edit2 size={15} /></button>}
                            {canDelete && <button type="button" onClick={() => remove(c)} title="Delete" className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"><Trash2 size={15} /></button>}
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}

// OEM = the manufacturer / brand company we buy from. Uses the Client Master permission, so no new role setting is needed.
export default function OemMaster({ currentUser }) {
  const [oems, setOems] = useState([]);
  const [companies, setCompanies] = useState([]); // the OEM Companies list
  const [showCompanies, setShowCompanies] = useState(false);
  const [masterCategories, setMasterCategories] = useState([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState("");
  const [gemFilter, setGemFilter] = useState("all");
  const [form, setForm] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const canManage = hasPermission(currentUser, "clientMaster") || !!currentUser?.allow_edit_clientMaster;
  const canDelete = currentUser?.role === "Admin" || !!currentUser?.allow_delete_clientMaster;

  const fetchOems = async () => {
    try {
      const data = await oemService.getOems();
      setOems(Array.isArray(data) ? data : []);
    } catch (err) {
      Swal.fire("Error", err.response?.data?.message || err.message || "Could not load OEMs", "error");
    } finally {
      setLoading(false);
    }
  };

  const fetchCompanies = async () => {
    try {
      const data = await oemService.getCompanies();
      setCompanies(Array.isArray(data) ? data : []);
    } catch { /* the list stays empty; OEMs still load */ }
  };
  // after the Companies screen changes something (a rename also changes the OEM rows)
  const refreshAll = async () => { await Promise.all([fetchCompanies(), fetchOems()]); };
  // adds a company typed in the OEM form and returns its name
  const createCompany = async (name) => {
    try {
      const r = await oemService.addCompany(name);
      await fetchCompanies();
      return r.name || name;
    } catch (err) {
      Swal.fire("Error", err.response?.data?.message || err.message || "Could not add the company", "error");
      throw err;
    }
  };

  useEffect(() => {
    fetchOems();
    fetchCompanies();
    // Category suggestions come from Category Master; any other category can still be typed.
    legacyApi.get("/Inventory/GetCategoryDropdown")
      .then((r) => setMasterCategories((r.data?.data || []).map((c) => c.Text).filter(Boolean)))
      .catch(() => { /* suggestions are optional */ });
  }, []);

  // Everything below comes from saved data, nothing is hardcoded.
  const companyNames = useMemo(() => uniqueSorted([...companies.map((c) => c.name), ...oems.map((o) => o.company)]), [companies, oems]);
  const categorySuggestions = useMemo(() => uniqueSorted([...masterCategories, ...oems.flatMap((o) => o.categories || [])]), [masterCategories, oems]);
  const tagSuggestions = useMemo(() => uniqueSorted(oems.flatMap((o) => o.tags || [])), [oems]);

  const filtered = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return oems.filter((o) => {
      if (gemFilter === "active" && !o.gemActive) return false;
      if (gemFilter === "inactive" && o.gemActive) return false;
      if (!q) return true;
      return [o.company, o.contactPerson, o.mobile, o.remark, ...(o.categories || []), ...(o.tags || [])].some((v) => (v || "").toLowerCase().includes(q));
    });
  }, [oems, searchTerm, gemFilter]);

  const openForm = (o = null) => {
    setError("");
    setForm(o
      ? { guid: o.guid, company: o.company || "", contactPerson: o.contactPerson || "", mobile: o.mobile || "", categories: o.categories || [], tags: o.tags || [], remark: o.remark || "", gemActive: !!o.gemActive }
      : { ...EMPTY });
  };
  const set = (k) => (e) => setForm((p) => ({ ...p, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value }));

  const save = async (e) => {
    e.preventDefault();
    setError("");
    if (!form.company.trim()) { setError("Company name is required."); return; }
    const mobile = form.mobile.replace(/\D/g, "");
    if (mobile && mobile.length !== 10) { setError("Mobile number must be 10 digits."); return; }
    setSaving(true);
    try {
      const payload = { company: form.company, contactPerson: form.contactPerson, mobile, categories: form.categories, tags: form.tags, remark: form.remark, gemActive: form.gemActive };
      if (form.guid) await oemService.updateOem(form.guid, payload);
      else await oemService.addOem(payload);
      setForm(null);
      await fetchOems();
    } catch (err) {
      setError(err.response?.data?.message || err.message || "Could not save");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (o) => {
    const confirm = await Swal.fire({
      title: "Delete OEM?",
      text: `${o.company} will be removed from the OEM list.`,
      icon: "warning",
      showCancelButton: true,
      confirmButtonColor: "#e11d48",
      cancelButtonColor: "#64748b",
      confirmButtonText: "Yes, delete",
    });
    if (!confirm.isConfirmed) return;
    try {
      await oemService.deleteOem(o.guid);
      Swal.fire("Deleted", "OEM deleted successfully", "success");
      fetchOems();
    } catch (err) {
      Swal.fire("Error", err.response?.data?.message || err.message || "Failed to delete OEM", "error");
    }
  };

  const Chips = ({ items, tone = "indigo" }) => (items?.length ? (
    <div className="flex max-w-xs flex-wrap gap-1">
      {items.map((t) => (
        <button key={t} type="button" onClick={() => setSearchTerm(t)} title="Show OEMs with this" className={`rounded-full border px-2 py-0.5 text-[11px] font-bold ${tone === "indigo" ? "border-indigo-100 bg-indigo-50 text-indigo-700 hover:bg-indigo-100" : "border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100"}`}>{t}</button>
      ))}
    </div>
  ) : <span className="text-sm text-slate-400">-</span>);

  return (
    <div className="flex flex-1 flex-col text-slate-900">
      <div className="flex flex-1 flex-col overflow-hidden rounded-lg border border-slate-200 bg-white shadow-sm ring-1 ring-slate-100">
        <div className="border-b border-slate-100 bg-white px-5 py-5">
          <div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
            <div>
              <h1 className="text-2xl font-extrabold tracking-tight text-slate-950">OEM Master</h1>
              <p className="mt-1 text-sm font-medium text-slate-500">Manufacturers we deal with: contact person, mobile, categories, tags, remark and whether their GeM account is active.</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
            <button onClick={() => setShowCompanies(true)}
              className="inline-flex items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-sm font-bold text-slate-700 shadow-sm transition hover:bg-slate-50">
              <Building2 size={18} /> Companies
            </button>
            <button onClick={() => openForm()} disabled={!canManage}
              className="inline-flex items-center justify-center gap-2 rounded-lg bg-slate-950 px-4 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-slate-800 disabled:opacity-60">
              <Plus size={18} /> Add OEM
            </button>
            </div>
          </div>
        </div>

        <div className="flex flex-col gap-3 border-b border-slate-100 bg-slate-50/50 p-4 sm:flex-row sm:items-center">
          <div className="relative w-full max-w-md">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={18} />
            <input type="text" placeholder="Search company, contact, mobile, category, tag or remark..." value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-10 pr-4 text-sm outline-none transition focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100" />
          </div>
          <select value={gemFilter} onChange={(e) => setGemFilter(e.target.value)} className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus:border-indigo-400">
            <option value="all">GeM: all</option>
            <option value="active">GeM active</option>
            <option value="inactive">GeM not active</option>
          </select>
        </div>

        {loading ? (
          <div className="flex min-h-64 flex-1 items-center justify-center"><Loader2 className="animate-spin text-indigo-600" size={32} /></div>
        ) : filtered.length === 0 ? (
          <div className="flex min-h-64 flex-1 flex-col items-center justify-center text-slate-500">
            <Factory size={48} className="mb-4 text-slate-300" />
            <p className="text-lg font-semibold">No OEMs found</p>
          </div>
        ) : (
          <div className="flex-1 overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200">
              <thead className="bg-slate-50">
                <tr>
                  <th className="px-6 py-3 text-left text-xs font-bold uppercase tracking-wider text-slate-500 w-12">#</th>
                  {["Company", "Contact person", "Mobile no.", "Category", "Tags", "Remark", "GeM"].map((h) => (
                    <th key={h} className="px-6 py-3 text-left text-xs font-bold uppercase tracking-wider text-slate-500">{h}</th>
                  ))}
                  <th className="px-6 py-3 text-right text-xs font-bold uppercase tracking-wider text-slate-500">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 bg-white">
                {filtered.map((o, rowIdx) => (
                  <tr key={o.guid} className="transition hover:bg-slate-50">
                    <td className="px-4 py-3 text-xs font-bold text-slate-400 tabular-nums">{rowIdx + 1}</td>
                    <td className="whitespace-nowrap px-6 py-4 text-sm font-bold text-slate-900"><span className="inline-flex items-center gap-2"><Factory size={16} className="text-indigo-500" />{o.company}</span></td>
                    <td className="px-6 py-4 text-sm text-slate-600">{o.contactPerson || "-"}</td>
                    <td className="px-6 py-4 text-sm text-slate-600">{o.mobile || "-"}</td>
                    <td className="px-6 py-4"><Chips items={o.categories} tone="slate" /></td>
                    <td className="px-6 py-4"><Chips items={o.tags} /></td>
                    <td className="max-w-[16rem] px-6 py-4 text-sm text-slate-600"><span className="line-clamp-2" title={o.remark || ""}>{o.remark || "-"}</span></td>
                    <td className="px-6 py-4">
                      <span className={`rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${o.gemActive ? "border-emerald-200 bg-emerald-50 text-emerald-700" : "border-slate-200 bg-slate-50 text-slate-500"}`}>
                        {o.gemActive ? "Active" : "Not active"}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-6 py-4 text-right">
                      <div className="flex justify-end gap-2">
                        <button onClick={() => openForm(o)} disabled={!canManage} className="rounded-lg p-1.5 text-indigo-600 transition hover:bg-indigo-50 disabled:opacity-50" title="Edit"><Edit2 size={18} /></button>
                        {canDelete && (
                        <button onClick={() => handleDelete(o)} disabled={!canDelete} className="rounded-lg p-1.5 text-rose-600 transition hover:bg-rose-50 disabled:opacity-50" title="Delete"><Trash2 size={18} /></button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {form && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-900/50 p-4" onClick={() => !saving && setForm(null)}>
          <form onSubmit={save} onClick={(e) => e.stopPropagation()} className="flex max-h-[94vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-100 px-8 py-5">
              <h3 className="text-xl font-bold text-slate-900">{form.guid ? "Edit OEM" : "Add OEM"}</h3>
              <button type="button" onClick={() => setForm(null)} disabled={saving} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"><X size={20} /></button>
            </div>

            <div className="flex-1 space-y-6 overflow-y-auto px-8 py-6">
              <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-slate-600">Company <span className="text-red-500">*</span></label>
                  <CompanyPicker
                    autoFocus
                    value={form.company}
                    names={companyNames}
                    onSelect={(n) => setForm((p) => ({ ...p, company: n }))}
                    onCreate={createCompany}
                    canManage={canManage}
                  />
                  <p className="mt-1 text-[11px] text-slate-400">Pick a company, or type a new name and choose + Add. One company can have many OEMs.</p>
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-slate-600">Contact person</label>
                  <input className={inputCls} value={form.contactPerson} onChange={set("contactPerson")} placeholder="Name" />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-slate-600">Mobile no.</label>
                  <input className={inputCls} inputMode="numeric" maxLength={14} value={form.mobile} onChange={set("mobile")} placeholder="10 digits" />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
                <ChipField
                  label="Category"
                  values={form.categories}
                  onChange={(v) => setForm((p) => ({ ...p, categories: v }))}
                  suggestions={categorySuggestions}
                  placeholder="Pick a category or type one and press Enter"
                  hint="Add as many categories as needed. They show as chips below."
                />
                <ChipField
                  label="Tags"
                  values={form.tags}
                  onChange={(v) => setForm((p) => ({ ...p, tags: v }))}
                  suggestions={tagSuggestions}
                  placeholder="Type a tag and press Enter"
                  hint="Press Enter or comma after each tag. Click the × on a chip to remove it."
                />
              </div>

              <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
                <div className="md:col-span-2">
                  <label className="mb-1.5 block text-xs font-semibold text-slate-600">Remark</label>
                  <textarea className={`${inputCls} resize-y`} rows={4} maxLength={2000} value={form.remark} onChange={set("remark")} placeholder="Any note about this OEM" />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-slate-600">GeM</label>
                  <label className="flex cursor-pointer items-center gap-3 rounded-lg border border-slate-200 px-4 py-3">
                    <input type="checkbox" checked={form.gemActive} onChange={set("gemActive")} className="h-4 w-4" />
                    <span className="text-sm font-semibold text-slate-700">GeM account active</span>
                  </label>
                </div>
              </div>

              {error && <p className="rounded-lg border border-red-200 bg-red-50 p-2 text-sm text-red-700">{error}</p>}
            </div>

            <div className="flex justify-end gap-2 border-t border-slate-100 bg-slate-50/60 px-8 py-4">
              <button type="button" disabled={saving} onClick={() => setForm(null)} className="rounded-lg px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-100">Cancel</button>
              <button type="submit" disabled={saving} className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-6 py-2 text-sm font-bold text-white hover:bg-indigo-700 disabled:opacity-50">
                {saving && <Loader2 size={14} className="animate-spin" />} {form.guid ? "Save changes" : "Add OEM"}
              </button>
            </div>
          </form>
        </div>
      )}

      {showCompanies && (
        <CompaniesDrawer companies={companies} canManage={canManage} canDelete={canDelete} onClose={() => setShowCompanies(false)} onChanged={refreshAll} />
      )}
    </div>
  );
}
