"use client";
import React, { useEffect, useMemo, useState } from "react";
import Swal from "sweetalert2";
import { X, Loader2, Search, Lock } from "lucide-react";
import { credentialsService } from "@/lib/services/credentialsService";

// Admin picks who else may see a PRIVATE credential. Admins always see it; the creator too.
export default function CredentialShareModal({ credential, onClose, onSaved }) {
  const [users, setUsers] = useState(null);
  const [picked, setPicked] = useState(new Set());
  const [q, setQ] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let alive = true;
    credentialsService.shareInfo(credential.guid)
      .then((r) => { if (!alive) return; setUsers(r.users || []); setPicked(new Set((r.users || []).filter((u) => u.shared).map((u) => u.id))); })
      .catch((err) => { Swal.fire("Error", err.response?.data?.message || "Could not load the people list.", "error"); onClose(); });
    return () => { alive = false; };
  }, [credential.guid]); // eslint-disable-line react-hooks/exhaustive-deps

  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (users || []).filter((u) => !t || `${u.name} ${u.username}`.toLowerCase().includes(t));
  }, [users, q]);

  const toggle = (id) => setPicked((p) => { const n = new Set(p); n.has(id) ? n.delete(id) : n.add(id); return n; });

  const save = async () => {
    setSaving(true);
    try {
      const r = await credentialsService.saveShares(credential.guid, [...picked]);
      await Swal.fire({ icon: "success", title: r.message || "Saved", timer: 1400, showConfirmButton: false });
      onSaved?.();
    } catch (err) {
      Swal.fire("Error", err.response?.data?.message || "Could not save.", "error");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md max-h-[85vh] flex flex-col" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-slate-100">
          <div className="min-w-0">
            <div className="text-base font-black text-slate-800 flex items-center gap-2"><Lock size={15} className="text-amber-600" /> Share private credential</div>
            <div className="text-xs text-slate-500 truncate mt-0.5">{credential.title}</div>
          </div>
          <button onClick={onClose} className="p-1.5 text-slate-400 hover:bg-slate-100 rounded-lg"><X size={18} /></button>
        </div>
        <div className="px-5 pt-3 text-[11px] text-slate-500">
          Admins and the person who added it always see it. The people you tick below will see it too. They can see the password only if they have the &ldquo;View Credential Passwords&rdquo; permission, and only in this credential&rsquo;s own company.
        </div>
        <div className="px-5 pt-3">
          <div className="relative">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search people" className="w-full border border-slate-200 rounded-xl pl-8 pr-3 py-2 text-sm outline-none focus:ring-2 focus:ring-indigo-200" />
          </div>
        </div>
        <div className="px-5 py-3 overflow-y-auto flex-1 space-y-1">
          {users === null ? <div className="py-8 flex justify-center"><Loader2 className="animate-spin text-slate-400" /></div>
            : shown.length === 0 ? <p className="py-6 text-center text-xs text-slate-400">No one to show.</p>
            : shown.map((u) => (
              <label key={u.id} className={`flex items-center gap-3 rounded-xl border px-3 py-2 text-sm cursor-pointer ${picked.has(u.id) ? "border-indigo-300 bg-indigo-50/60" : "border-slate-100 hover:bg-slate-50"}`}>
                <input type="checkbox" className="w-4 h-4" checked={picked.has(u.id)} onChange={() => toggle(u.id)} />
                <span className="min-w-0 truncate"><b className="text-slate-800">{u.name}</b>{u.username && u.username !== u.name ? <span className="text-slate-400"> &middot; {u.username}</span> : null}</span>
              </label>
            ))}
        </div>
        <div className="px-5 py-3 border-t border-slate-100 flex items-center justify-between gap-3">
          <span className="text-xs font-bold text-slate-500">{picked.size} selected</span>
          <div className="flex gap-2">
            <button onClick={onClose} className="px-4 py-2 rounded-xl text-sm font-bold text-slate-600 hover:bg-slate-100">Cancel</button>
            <button onClick={save} disabled={saving || users === null} className="bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white px-5 py-2 rounded-xl text-sm font-bold flex items-center gap-2">
              {saving && <Loader2 className="animate-spin" size={14} />} Save
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
