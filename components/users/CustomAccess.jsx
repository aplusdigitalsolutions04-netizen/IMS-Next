"use client";
import React, { useEffect, useMemo, useState } from "react";
import { RotateCcw, Check, Plus, Ban, Search } from "lucide-react";
import { PERMISSIONS_LIST, EDIT_PERMISSIONS } from "./constants";
import api from "@/lib/client/apiClient";
import { getViewLayout, getEditLayout, setCustomPagesForLayout } from "./permissionLayout";

export const EMPTY_OVERRIDES = { extra: [], blocked: [], extraEdit: [], blockedEdit: [] };

const STATE_STYLE = {
  role: "bg-slate-100 border-slate-200 text-slate-700",
  extra: "bg-emerald-50 border-emerald-300 text-emerald-700",
  blocked: "bg-rose-50 border-rose-300 text-rose-600 line-through",
  off: "bg-white border-slate-200 text-slate-400 hover:border-slate-300",
};
const STATE_HINT = {
  role: "Allowed by the role. Click to block for this user.",
  blocked: "Blocked for this user. Click to restore.",
  extra: "Extra access for this user. Click to remove.",
  off: "Not allowed. Click to grant to this user.",
};

// "User based" access on top of the role: the role gives the base; here an
// Admin adds EXTRA permissions or BLOCKS specific ones for this one user.
// Final access = role + extra - blocked.
export default function CustomAccess({ role, overrides, onChange }) {
  const o = { ...EMPTY_OVERRIDES, ...(overrides || {}) };
  const count = o.extra.length + o.extraEdit.length + o.blocked.length + o.blockedEdit.length;
  const [tab, setTab] = useState("pages");
  const [query, setQuery] = useState("");

  const roleView = useMemo(() => new Set(role?.permissions || []), [role]);
  const roleEdit = useMemo(() => new Set(role?.editPermissions || []), [role]);

  const flip = (list, id) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  const toggleView = (id) => {
    if (roleView.has(id)) onChange({ ...o, blocked: flip(o.blocked, id) });
    else onChange({ ...o, extra: flip(o.extra, id) });
  };
  const toggleEdit = (id) => {
    if (roleEdit.has(id)) onChange({ ...o, blockedEdit: flip(o.blockedEdit, id) });
    else onChange({ ...o, extraEdit: flip(o.extraEdit, id) });
  };

  // Turn a whole set of permissions ON (role ones un-blocked, others added as
  // extra) or OFF (role ones blocked, extras removed) for this user at once.
  const setMany = (ids, on, kind) => {
    const fromRole = kind === "view" ? roleView : roleEdit;
    let extra = [...(kind === "view" ? o.extra : o.extraEdit)];
    let blocked = [...(kind === "view" ? o.blocked : o.blockedEdit)];
    for (const id of ids) {
      if (fromRole.has(id)) {
        blocked = on ? blocked.filter((x) => x !== id) : blocked.includes(id) ? blocked : [...blocked, id];
      } else {
        extra = on ? (extra.includes(id) ? extra : [...extra, id]) : extra.filter((x) => x !== id);
      }
    }
    onChange(kind === "view" ? { ...o, extra, blocked } : { ...o, extraEdit: extra, blockedEdit: blocked });
  };

  const stateOf = (fromRole, extraList, blockedList, id) => {
    if (fromRole && blockedList.includes(id)) return "blocked";
    if (!fromRole && extraList.includes(id)) return "extra";
    return fromRole ? "role" : "off";
  };

  // Admin-made pages: their permissions are listed inside the sub-menu each page sits in
  const [cpVersion, setCpVersion] = useState(0);
  useEffect(() => {
    let live = true;
    api.get("/custom-pages?forPermissions=1").then((r) => { if (live) { setCustomPagesForLayout(r.data.pages || []); setCpVersion((v) => v + 1); } }).catch(() => {});
    return () => { live = false; };
  }, []);
  // laid out like the sidebar: section > sub-menu (see permissionLayout.js)
  const viewGroups = useMemo(() => getViewLayout().map((g) => ({ name: `${g.section} › ${g.name}`, items: g.items.map((p) => ({ id: p.id, label: p.label })) })), [cpVersion]);
  const editGroups = useMemo(() => getEditLayout().map((g) => ({ name: `${g.section} › ${g.name}`, items: g.items.map((e) => ({ id: e.key, label: e.label })) })), []);

  const kind = tab === "pages" ? "view" : "edit";
  const q = query.trim().toLowerCase();
  const groups = (tab === "pages" ? viewGroups : editGroups)
    .map((g) => ({ ...g, visible: q ? g.items.filter((i) => i.label.toLowerCase().includes(q)) : g.items }))
    .filter((g) => g.visible.length > 0);
  const allIds = (tab === "pages" ? viewGroups : editGroups).flatMap((g) => g.items.map((i) => i.id));

  // "What can this user do at a glance": the effective totals after overrides.
  const effView = PERMISSIONS_LIST.filter((p) => stateOf(roleView.has(p.id), o.extra, o.blocked, p.id) === "role" || o.extra.includes(p.id)).length;
  const effEdit = EDIT_PERMISSIONS.filter((e) => stateOf(roleEdit.has(e.key), o.extraEdit, o.blockedEdit, e.key) === "role" || o.extraEdit.includes(e.key)).length;

  if (!role) {
    return <p className="text-sm text-slate-400 italic">Pick a role first — custom access is applied on top of it.</p>;
  }

  const groupBtn = "text-[11px] font-bold px-1.5 py-0.5 rounded hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400";

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3">
        <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
          <p className="text-lg font-black text-slate-800 leading-tight">{effView}<span className="text-xs font-semibold text-slate-400"> / {PERMISSIONS_LIST.length}</span></p>
          <p className="text-[11px] font-semibold text-slate-500">Pages this user can open</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
          <p className="text-lg font-black text-slate-800 leading-tight">{effEdit}<span className="text-xs font-semibold text-slate-400"> / {EDIT_PERMISSIONS.length}</span></p>
          <p className="text-[11px] font-semibold text-slate-500">Actions allowed (create / edit / delete)</p>
        </div>
      </div>

      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div role="tablist" aria-label="Access type" className="flex gap-1 bg-slate-100 p-1 rounded-xl">
          {[["pages", "Pages (view)"], ["actions", "Actions (edit / delete)"]].map(([k, label]) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 ${tab === k ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-700"}`}>
              {label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <button type="button" onClick={() => setMany(allIds, true, kind)} className="px-2.5 py-1.5 rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-700 text-xs font-bold hover:bg-emerald-100">Allow all</button>
          <button type="button" onClick={() => setMany(allIds, false, kind)} className="px-2.5 py-1.5 rounded-lg border border-rose-200 bg-rose-50 text-rose-700 text-xs font-bold hover:bg-rose-100">Block all</button>
          {count > 0 && (
            <button type="button" onClick={() => onChange({ ...EMPTY_OVERRIDES })} className="flex items-center gap-1 text-violet-700 hover:underline text-xs font-bold"><RotateCcw size={12} /> Reset to role</button>
          )}
        </div>
      </div>

      <div className="relative">
        <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden="true" />
        <input
          type="search"
          aria-label="Search permissions"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search permissions…"
          className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 bg-white text-sm outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
        />
      </div>

      <div className="flex items-center gap-4 text-[11px] font-semibold text-slate-500 flex-wrap">
        <span className="flex items-center gap-1"><Check size={11} className="text-slate-500" /> From role</span>
        <span className="flex items-center gap-1"><Plus size={11} className="text-emerald-600" /> Extra for this user</span>
        <span className="flex items-center gap-1"><Ban size={11} className="text-rose-500" /> Blocked for this user</span>
        <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded border border-slate-300 bg-white" /> Not allowed</span>
      </div>

      <div className="space-y-3">
        {groups.length === 0 && (
          <p className="rounded-xl border border-dashed border-slate-200 p-6 text-center text-sm text-slate-400">No permission matches your search.</p>
        )}
        {groups.map((g) => {
          const ids = g.items.map((i) => i.id);
          return (
            <section key={g.name} className="rounded-xl border border-slate-200 overflow-hidden">
              <div className="flex items-center justify-between gap-2 px-3 py-1.5 bg-slate-50 border-b border-slate-100">
                <h4 className="text-[11px] font-black text-slate-600 uppercase tracking-wider">{g.name}</h4>
                <div className="flex items-center gap-2">
                  <button type="button" onClick={() => setMany(ids, true, kind)} className={`${groupBtn} text-emerald-700`} aria-label={`Allow all in ${g.name}`}>All on</button>
                  <button type="button" onClick={() => setMany(ids, false, kind)} className={`${groupBtn} text-rose-600`} aria-label={`Block all in ${g.name}`}>All off</button>
                </div>
              </div>
              <div className="flex flex-wrap gap-2 p-3">
                {g.visible.map((i) => {
                  const st = tab === "pages"
                    ? stateOf(roleView.has(i.id), o.extra, o.blocked, i.id)
                    : stateOf(roleEdit.has(i.id), o.extraEdit, o.blockedEdit, i.id);
                  return (
                    <button
                      key={i.id}
                      type="button"
                      onClick={() => (tab === "pages" ? toggleView(i.id) : toggleEdit(i.id))}
                      aria-pressed={st === "role" || st === "extra"}
                      title={STATE_HINT[st]}
                      className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 ${STATE_STYLE[st]}`}
                    >
                      {st === "role" && <Check size={11} />}
                      {st === "extra" && <Plus size={11} />}
                      {st === "blocked" && <Ban size={11} />}
                      {i.label}
                    </button>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
