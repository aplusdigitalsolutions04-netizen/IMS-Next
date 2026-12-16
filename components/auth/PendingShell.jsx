"use client";

import React, { Suspense, useCallback, useEffect, useState } from "react";
import { Loader2, LogOut, Home, BookOpen, User, Phone, Mail, ExternalLink, CheckCircle2, Clock, Save, KeyRound } from "lucide-react";
import Swal from "sweetalert2";
import api from "@/lib/client/apiClient";
import { authService } from "@/lib/services/authService";
import UserGuide from "@/components/settings/UserGuide";

// What a person sees after signing up and logging in, until an Admin gives them a role and a company.
// Every text here comes from Settings > New User Welcome (written by an Admin); nothing about the business is loaded.
// The page keeps asking the server whether access has been given; when it has, it tells the person to log in again.

const TABS = [
  { id: "welcome", label: "Welcome", icon: Home },
  { id: "guide", label: "User Guide", icon: BookOpen },
  { id: "profile", label: "My Profile", icon: User },
];
const inp = "w-full px-3 py-2 text-sm border border-slate-300 rounded-xl bg-white outline-none focus:ring-2 focus:ring-emerald-500";
const errMsg = (err, fb) => err?.response?.data?.message || err?.message || fb;

export default function PendingShell({ currentUser, onLogout }) {
  const [tab, setTab] = useState("welcome");
  const [w, setW] = useState(null);
  const [state, setState] = useState({ pending: true, reason: currentUser.pendingReason || "role" });

  useEffect(() => {
    api.get("/new-user/welcome").then((r) => setW(r.data)).catch(() => setW({ title: "", message: "", sections: [], links: [] }));
  }, []);

  // Has an Admin given access yet?
  const check = useCallback(async () => {
    try {
      const res = await authService.getCurrentUser();
      const u = res?.user;
      if (u) setState({ pending: !!u.pending, reason: u.pendingReason || "role", user: u });
    } catch { /* try again on the next round */ }
  }, []);
  useEffect(() => {
    check();
    const t = setInterval(() => { if (document.visibilityState === "visible") check(); }, 8000);
    window.addEventListener("focus", check);
    return () => { clearInterval(t); window.removeEventListener("focus", check); };
  }, [check]);

  const me = state.user || currentUser;
  const statusText = !state.pending ? w?.grantedText : state.reason === "company" ? w?.pendingCompanyText : w?.pendingRoleText;

  return (
    <div className="min-h-screen bg-gradient-to-br from-[#f4f7f6] via-[#e2e8f0] to-[#cbd5e1] flex flex-col">
      <header className="bg-white/90 backdrop-blur border-b border-slate-200 px-4 md:px-8 py-3 flex items-center gap-3">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/aplus.png" alt="" className="h-8 w-auto" onError={(e) => { e.target.style.display = "none"; }} />
        <nav className="flex items-center gap-1 ml-2" aria-label="Sections">
          {TABS.map((t) => (
            <button key={t.id} type="button" onClick={() => setTab(t.id)} aria-current={tab === t.id ? "page" : undefined}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-sm font-bold transition-colors ${tab === t.id ? "bg-emerald-600 text-white" : "text-slate-600 hover:bg-slate-100"}`}>
              <t.icon size={15} /> <span className="hidden sm:inline">{t.label}</span>
            </button>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-3">
          <span className="text-sm font-semibold text-slate-700 hidden sm:inline">{me.fullName || me.username}</span>
          <button type="button" onClick={onLogout} className="inline-flex items-center gap-1.5 text-xs font-bold text-red-600 bg-red-50 hover:bg-red-100 px-3 py-2 rounded-xl"><LogOut size={14} /> Log Out</button>
        </div>
      </header>

      <main className={`flex-1 w-full mx-auto px-4 md:px-8 py-6 space-y-5 ${tab === "guide" ? "max-w-6xl" : "max-w-4xl"}`}>
        {!state.pending && (
          <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-5 flex flex-wrap items-center gap-3" role="status">
            <CheckCircle2 className="text-emerald-600" />
            <div className="font-bold text-emerald-900">{w?.grantedText || ""}</div>
            <button type="button" onClick={onLogout} className="ml-auto px-4 py-2 rounded-xl bg-emerald-600 text-white text-sm font-bold hover:bg-emerald-700">Log in again</button>
          </div>
        )}

        {!w ? <div className="p-10 text-center"><Loader2 className="animate-spin inline text-slate-400" /></div> : tab === "welcome" ? (
          <>
            <div className="bg-white rounded-3xl border border-slate-200 shadow-sm p-6 md:p-8 space-y-3">
              {w.title && <h1 className="text-2xl md:text-3xl font-black text-slate-900">{w.title}</h1>}
              <p className="text-sm font-semibold text-slate-500">Hello, {me.fullName || me.username}</p>
              {w.message && <p className="text-slate-700 leading-relaxed whitespace-pre-wrap">{w.message}</p>}
              {state.pending && statusText && (
                <div className="mt-2 flex items-start gap-3 bg-amber-50 border border-amber-200 rounded-2xl p-4 text-amber-900" role="status">
                  <Clock size={18} className="mt-0.5 shrink-0" /> <span className="text-sm font-semibold">{statusText}</span>
                </div>
              )}
            </div>

            {(w.contactName || w.contactPhone || w.contactEmail) && (
              <div className="bg-white rounded-3xl border border-slate-200 shadow-sm p-6 space-y-2">
                <h2 className="font-black text-slate-800">Contact</h2>
                {w.contactName && <p className="text-slate-700 font-semibold">{w.contactName}</p>}
                {w.contactPhone && <p className="flex items-center gap-2 text-sm text-slate-600"><Phone size={14} /> <a href={`tel:${w.contactPhone}`} className="hover:underline">{w.contactPhone}</a></p>}
                {w.contactEmail && <p className="flex items-center gap-2 text-sm text-slate-600"><Mail size={14} /> <a href={`mailto:${w.contactEmail}`} className="hover:underline">{w.contactEmail}</a></p>}
              </div>
            )}

            {w.links?.length > 0 && (
              <div className="bg-white rounded-3xl border border-slate-200 shadow-sm p-6 space-y-2">
                <h2 className="font-black text-slate-800">Useful links</h2>
                <ul className="space-y-1.5">
                  {w.links.map((l, i) => (
                    <li key={i}><a href={l.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 text-sm font-bold text-emerald-700 hover:underline"><ExternalLink size={14} /> {l.title || l.url}</a></li>
                  ))}
                </ul>
              </div>
            )}
          </>
        ) : tab === "guide" ? (
          <div className="space-y-5">
            {w.sections?.length > 0 && (
              <div className="bg-white rounded-3xl border border-slate-200 shadow-sm p-6 md:p-8 space-y-3">
                <h1 className="text-xl font-black text-slate-900">From your Admin</h1>
                {w.sections.map((s, i) => (
                  <details key={i} className="group border border-slate-200 rounded-2xl open:bg-slate-50/60" open={i === 0}>
                    <summary className="cursor-pointer select-none px-4 py-3 font-bold text-slate-800 flex items-center justify-between">
                      <span>{s.title || `Section ${i + 1}`}</span><span className="text-slate-400 text-xs group-open:rotate-180 transition-transform">▼</span>
                    </summary>
                    <div className="px-4 pb-4 text-sm text-slate-700 leading-relaxed whitespace-pre-wrap">{s.text}</div>
                  </details>
                ))}
              </div>
            )}
            {/* the same User Guide as Settings > User Guide (every module, step by step) */}
            <Suspense fallback={<div className="p-10 text-center"><Loader2 className="animate-spin inline text-slate-400" /></div>}>
              <UserGuide />
            </Suspense>
          </div>
        ) : (
          <ProfileTab me={me} onSaved={check} />
        )}
      </main>
    </div>
  );
}

function ProfileTab({ me, onSaved }) {
  const [f, setF] = useState({ fullName: me.fullName || "", email: me.email || "", phone: me.phone || "" });
  const [pw, setPw] = useState({ oldPassword: "", newPassword: "" });
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try { await authService.updateProfile(f); Swal.fire({ toast: true, position: "top-end", icon: "success", title: "Saved", showConfirmButton: false, timer: 1400 }); onSaved(); } catch (err) { Swal.fire("Could not save", errMsg(err, "Failed."), "error"); } finally { setBusy(false); }
  };
  const changePw = async () => {
    if (!pw.oldPassword || !pw.newPassword) return Swal.fire("Enter both passwords", "", "info");
    setBusy(true);
    try { await authService.changePassword(pw); setPw({ oldPassword: "", newPassword: "" }); Swal.fire({ toast: true, position: "top-end", icon: "success", title: "Password changed", showConfirmButton: false, timer: 1600 }); } catch (err) { Swal.fire("Could not change", errMsg(err, "Failed."), "error"); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-5">
      <div className="bg-white rounded-3xl border border-slate-200 shadow-sm p-6 md:p-8 space-y-4">
        <h1 className="text-xl font-black text-slate-900">My Profile</h1>
        <p className="text-xs font-semibold text-slate-400">Username: {me.username}</p>
        <div className="grid gap-4 md:grid-cols-2">
          <div className="md:col-span-2"><label htmlFor="pp-name" className="block text-xs font-bold text-slate-500 mb-1">Full name</label><input id="pp-name" className={inp} value={f.fullName} onChange={(e) => setF({ ...f, fullName: e.target.value })} /></div>
          <div><label htmlFor="pp-mail" className="block text-xs font-bold text-slate-500 mb-1">Email</label><input id="pp-mail" className={inp} value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></div>
          <div><label htmlFor="pp-phone" className="block text-xs font-bold text-slate-500 mb-1">Phone</label><input id="pp-phone" className={inp} value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></div>
        </div>
        <button type="button" onClick={save} disabled={busy} className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-600 text-white text-sm font-bold hover:bg-emerald-700 disabled:opacity-50"><Save size={15} /> Save details</button>
      </div>
      <div className="bg-white rounded-3xl border border-slate-200 shadow-sm p-6 md:p-8 space-y-4">
        <h2 className="font-black text-slate-800 flex items-center gap-2"><KeyRound size={16} /> Change password</h2>
        <div className="grid gap-4 md:grid-cols-2">
          <div><label htmlFor="pp-old" className="block text-xs font-bold text-slate-500 mb-1">Current password</label><input id="pp-old" type="password" autoComplete="current-password" className={inp} value={pw.oldPassword} onChange={(e) => setPw({ ...pw, oldPassword: e.target.value })} /></div>
          <div><label htmlFor="pp-new" className="block text-xs font-bold text-slate-500 mb-1">New password</label><input id="pp-new" type="password" autoComplete="new-password" className={inp} value={pw.newPassword} onChange={(e) => setPw({ ...pw, newPassword: e.target.value })} /></div>
        </div>
        <button type="button" onClick={changePw} disabled={busy} className="px-4 py-2.5 rounded-xl border border-slate-300 text-slate-700 text-sm font-bold hover:bg-slate-50 disabled:opacity-50">Change password</button>
      </div>
    </div>
  );
}
