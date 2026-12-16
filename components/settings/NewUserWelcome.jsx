"use client";
import React, { useEffect, useMemo, useState } from "react";
import { Loader2, Plus, Trash2, Save, ArrowUp, ArrowDown, UserPlus, MessageSquare, Phone, BookOpen, ShieldCheck, Mail, ExternalLink, Clock, Check } from "lucide-react";
import Swal from "sweetalert2";
import api from "@/lib/client/apiClient";

const inp = "w-full px-3 py-2 text-sm border border-slate-300 rounded-xl bg-white outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500";
const lbl = "block text-xs font-bold text-slate-600 mb-1";
const hint = "text-xs text-slate-500 mt-1";
const errMsg = (err, fb) => err?.response?.data?.message || err?.message || fb;

const TABS = [
  { id: "message", label: "Message", icon: MessageSquare },
  { id: "contact", label: "Contact & links", icon: Phone },
  { id: "guide", label: "User guide", icon: BookOpen },
  { id: "signup", label: "Sign up", icon: ShieldCheck },
];

// Admin: everything a new person sees before getting access (after signing up and logging in): welcome message, status texts,
// contact person, the user guide and links. What you write on the left is shown on the right exactly as the person will see it.
export default function NewUserWelcome() {
  const [w, setW] = useState(null);
  const [saved, setSaved] = useState("");
  const [saving, setSaving] = useState(false);
  const [tab, setTab] = useState("message");
  const [status, setStatus] = useState("role"); // which status text the preview shows

  useEffect(() => {
    api.get("/new-user/welcome").then((r) => { setW(r.data); setSaved(JSON.stringify(r.data)); }).catch((err) => Swal.fire("Could not load", errMsg(err, "Failed."), "error"));
  }, []);
  const dirty = useMemo(() => !!w && JSON.stringify(w) !== saved, [w, saved]);
  useEffect(() => {
    if (!dirty) return undefined;
    const warn = (e) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const set = (p) => setW((x) => ({ ...x, ...p }));
  const move = (key, i, d) => setW((x) => { const a = [...x[key]]; const j = i + d; if (j < 0 || j >= a.length) return x; [a[i], a[j]] = [a[j], a[i]]; return { ...x, [key]: a }; });
  const editRow = (key, i, p) => setW((x) => ({ ...x, [key]: x[key].map((r, k) => (k === i ? { ...r, ...p } : r)) }));
  const removeRow = (key, i) => setW((x) => ({ ...x, [key]: x[key].filter((_, k) => k !== i) }));

  const save = async () => {
    setSaving(true);
    try {
      const r = await api.put("/new-user/welcome", w);
      setW(r.data); setSaved(JSON.stringify(r.data));
      Swal.fire({ toast: true, position: "top-end", icon: "success", title: "Saved", showConfirmButton: false, timer: 1500 });
    } catch (err) { Swal.fire("Could not save", errMsg(err, "Failed."), "error"); } finally { setSaving(false); }
  };

  if (!w) return <div className="p-10"><Loader2 className="animate-spin text-slate-400" /></div>;

  const statusText = status === "role" ? w.pendingRoleText : status === "company" ? w.pendingCompanyText : w.grantedText;
  const rowTools = (key, i, n) => (
    <div className="flex items-center gap-0.5 shrink-0">
      <button type="button" onClick={() => move(key, i, -1)} disabled={i === 0} aria-label="Move up" className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 disabled:opacity-30"><ArrowUp size={15} /></button>
      <button type="button" onClick={() => move(key, i, 1)} disabled={i === n - 1} aria-label="Move down" className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 disabled:opacity-30"><ArrowDown size={15} /></button>
      <button type="button" onClick={() => removeRow(key, i)} aria-label="Remove" className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50"><Trash2 size={15} /></button>
    </div>
  );

  return (
    <div className="w-full p-4 md:p-6 space-y-4">
      {/* header with the save bar always in reach */}
      <div className="sticky top-0 z-20 -mx-4 md:-mx-6 px-4 md:px-6 py-3 bg-slate-50/95 backdrop-blur border-b border-slate-200 flex flex-wrap items-center gap-4">
        <div className="bg-gradient-to-br from-emerald-500 to-teal-600 p-3 rounded-2xl shadow-md text-white"><UserPlus size={22} /></div>
        <div className="min-w-0">
          <h1 className="text-xl font-extrabold tracking-tight text-slate-800">New User Welcome</h1>
          <p className="text-xs font-medium text-slate-500 max-w-2xl">What a person sees after signing up and logging in, until you give them a role and a company. Everything here is written by you.</p>
        </div>
        <div className="ml-auto flex items-center gap-3">
          {dirty ? <span className="text-xs font-bold text-amber-700 bg-amber-50 border border-amber-200 rounded-full px-2.5 py-1">Unsaved changes</span> : <span className="inline-flex items-center gap-1 text-xs font-bold text-emerald-700"><Check size={13} /> Saved</span>}
          <button type="button" onClick={save} disabled={saving || !dirty} className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-bold hover:bg-indigo-700 disabled:opacity-50">{saving ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />} Save</button>
        </div>
      </div>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] items-start">
        {/* ---------------------------------------------------------- the editor */}
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <div role="tablist" aria-label="Sections" className="flex gap-1 p-1.5 bg-slate-50 border-b border-slate-200 overflow-x-auto">
            {TABS.map((t) => (
              <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)}
                className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-sm font-bold whitespace-nowrap transition-colors ${tab === t.id ? "bg-white text-indigo-700 shadow-sm border border-slate-200" : "text-slate-500 hover:text-slate-800"}`}>
                <t.icon size={15} /> {t.label}
              </button>
            ))}
          </div>

          <div className="p-5 space-y-5">
            {tab === "message" && (
              <>
                <div><label htmlFor="nw-title" className={lbl}>Heading</label><input id="nw-title" className={inp} value={w.title} onChange={(e) => set({ title: e.target.value })} /></div>
                <div><label htmlFor="nw-msg" className={lbl}>Welcome message</label><textarea id="nw-msg" rows={4} className={inp} value={w.message} onChange={(e) => set({ message: e.target.value })} /></div>
                <div className="space-y-4 border-t border-slate-100 pt-4">
                  <h2 className="text-sm font-black text-slate-700">Status line</h2>
                  <p className={hint}>One of these is shown in a yellow box, depending on how far the person is. The last one is shown when access is ready.</p>
                  {[["role", "pendingRoleText", "Waiting for a role", "nw-pr"], ["company", "pendingCompanyText", "Role given, waiting for a company", "nw-pc"], ["granted", "grantedText", "Access is ready", "nw-gr"]].map(([k, field, label, id]) => (
                    <div key={k}><label htmlFor={id} className={lbl}>{label}</label><textarea id={id} rows={2} className={inp} value={w[field]} onFocus={() => setStatus(k)} onChange={(e) => set({ [field]: e.target.value })} /></div>
                  ))}
                </div>
              </>
            )}

            {tab === "contact" && (
              <>
                <div>
                  <h2 className="text-sm font-black text-slate-700 mb-3">Contact person</h2>
                  <div className="grid gap-4 md:grid-cols-3">
                    <div><label htmlFor="nw-cn" className={lbl}>Name</label><input id="nw-cn" className={inp} value={w.contactName} onChange={(e) => set({ contactName: e.target.value })} /></div>
                    <div><label htmlFor="nw-cp" className={lbl}>Phone</label><input id="nw-cp" className={inp} value={w.contactPhone} onChange={(e) => set({ contactPhone: e.target.value })} /></div>
                    <div><label htmlFor="nw-ce" className={lbl}>Email</label><input id="nw-ce" className={inp} value={w.contactEmail} onChange={(e) => set({ contactEmail: e.target.value })} /></div>
                  </div>
                  <p className={hint}>Leave all three empty to hide the Contact box.</p>
                </div>
                <div className="border-t border-slate-100 pt-4 space-y-3">
                  <div className="flex items-center justify-between"><h2 className="text-sm font-black text-slate-700">Useful links</h2><button type="button" onClick={() => set({ links: [...w.links, { title: "", url: "" }] })} className="inline-flex items-center gap-1.5 text-xs font-bold text-indigo-600 hover:underline"><Plus size={14} /> Add link</button></div>
                  {w.links.length === 0 && <p className="text-sm text-slate-400">No link yet.</p>}
                  {w.links.map((l, i) => (
                    <div key={i} className="flex flex-wrap items-center gap-2 border border-slate-200 rounded-xl p-2.5 bg-slate-50/50">
                      <input aria-label={`Link ${i + 1} title`} className={`${inp} sm:w-52`} placeholder="Title" value={l.title} onChange={(e) => editRow("links", i, { title: e.target.value })} />
                      <input aria-label={`Link ${i + 1} address`} className={`${inp} flex-1 min-w-[180px]`} placeholder="https://…" value={l.url} onChange={(e) => editRow("links", i, { url: e.target.value })} />
                      {rowTools("links", i, w.links.length)}
                    </div>
                  ))}
                </div>
              </>
            )}

            {tab === "guide" && (
              <div className="space-y-3">
                <div className="flex items-center justify-between"><h2 className="text-sm font-black text-slate-700">Your own guide sections</h2><button type="button" onClick={() => set({ sections: [...w.sections, { title: "", text: "" }] })} className="inline-flex items-center gap-1.5 text-xs font-bold text-indigo-600 hover:underline"><Plus size={14} /> Add section</button></div>
                <p className={hint}>They appear on the person&apos;s User Guide tab under &quot;From your Admin&quot;, above the full IMS guide. Line breaks are kept.</p>
                {w.sections.length === 0 && <p className="text-sm text-slate-400">No section yet.</p>}
                {w.sections.map((s, i) => (
                  <div key={i} className="border border-slate-200 rounded-xl p-3 space-y-2 bg-slate-50/50">
                    <div className="flex items-center gap-2">
                      <span className="w-6 text-xs font-black text-slate-400">{i + 1}.</span>
                      <input aria-label={`Section ${i + 1} heading`} className={inp} placeholder="Heading" value={s.title} onChange={(e) => editRow("sections", i, { title: e.target.value })} />
                      {rowTools("sections", i, w.sections.length)}
                    </div>
                    <textarea aria-label={`Section ${i + 1} text`} rows={5} className={inp} placeholder="Text" value={s.text} onChange={(e) => editRow("sections", i, { text: e.target.value })} />
                  </div>
                ))}
              </div>
            )}

            {tab === "signup" && (
              <div className="space-y-2">
                <h2 className="text-sm font-black text-slate-700">Sign up</h2>
                <label className="flex items-start gap-3 text-sm font-semibold text-slate-700 border border-slate-200 rounded-xl p-4 bg-slate-50/50 cursor-pointer">
                  <input type="checkbox" className="w-4 h-4 mt-0.5" checked={!!w.verifyEmail} onChange={(e) => set({ verifyEmail: e.target.checked })} />
                  <span>Ask new people to confirm their email with a 6-digit code before the account is created
                    <span className="block text-xs font-normal text-slate-500 mt-1">The code is sent from your mail account (Settings &gt; Email Accounts). If mail is not set up, leave this off.</span></span>
                </label>
              </div>
            )}
          </div>
        </div>

        {/* ---------------------------------------------------------- the live preview */}
        <div className="xl:sticky xl:top-24 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-xs font-black uppercase tracking-widest text-slate-500">What the person sees</h2>
            <div className="flex gap-1 bg-white border border-slate-200 rounded-lg p-0.5" role="group" aria-label="Status shown in the preview">
              {[["role", "No role yet"], ["company", "No company yet"], ["granted", "Access ready"]].map(([k, label]) => (
                <button key={k} type="button" onClick={() => setStatus(k)} aria-pressed={status === k} className={`px-2.5 py-1 rounded-md text-[11px] font-bold ${status === k ? "bg-slate-900 text-white" : "text-slate-500 hover:text-slate-800"}`}>{label}</button>
              ))}
            </div>
          </div>
          <div className="rounded-3xl border border-slate-200 bg-gradient-to-br from-[#f4f7f6] via-[#e2e8f0] to-[#cbd5e1] p-4 space-y-3">
            <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 space-y-2">
              {w.title && <h3 className="text-xl font-black text-slate-900">{w.title}</h3>}
              <p className="text-xs font-semibold text-slate-500">Hello, Sample Person</p>
              {w.message && <p className="text-sm text-slate-700 leading-relaxed whitespace-pre-wrap">{w.message}</p>}
              {statusText && (status === "granted"
                ? <div className="flex items-center gap-2 bg-emerald-50 border border-emerald-200 rounded-xl p-3 text-emerald-900 text-sm font-semibold"><Check size={16} /> {statusText}</div>
                : <div className="flex items-start gap-2 bg-amber-50 border border-amber-200 rounded-xl p-3 text-amber-900 text-sm font-semibold"><Clock size={16} className="mt-0.5 shrink-0" /> {statusText}</div>)}
            </div>
            {(w.contactName || w.contactPhone || w.contactEmail) && (
              <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 space-y-1">
                <h3 className="text-sm font-black text-slate-800">Contact</h3>
                {w.contactName && <p className="text-sm font-semibold text-slate-700">{w.contactName}</p>}
                {w.contactPhone && <p className="flex items-center gap-2 text-xs text-slate-600"><Phone size={12} /> {w.contactPhone}</p>}
                {w.contactEmail && <p className="flex items-center gap-2 text-xs text-slate-600"><Mail size={12} /> {w.contactEmail}</p>}
              </div>
            )}
            {w.links.length > 0 && (
              <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 space-y-1.5">
                <h3 className="text-sm font-black text-slate-800">Useful links</h3>
                {w.links.map((l, i) => <p key={i} className="flex items-center gap-2 text-xs font-bold text-emerald-700"><ExternalLink size={12} /> {l.title || l.url}</p>)}
              </div>
            )}
            {w.sections.length > 0 && (
              <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 space-y-1.5">
                <h3 className="text-sm font-black text-slate-800">User Guide &rsaquo; From your Admin</h3>
                {w.sections.map((s, i) => <p key={i} className="text-xs font-semibold text-slate-700 border border-slate-200 rounded-lg px-3 py-2">{s.title || `Section ${i + 1}`}</p>)}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
