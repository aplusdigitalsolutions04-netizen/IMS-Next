"use client";
import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { User, Settings, Lock, Shield, LogOut, ChevronDown } from "lucide-react";
import api from "@/lib/client/apiClient";
import { hasPermission } from "@/lib/client/rbac";

// The name + role chip in the top bar. Click it for the person's own menu: profile, preferences, password,
// login activity and log out. Closes on an outside click, Escape, or choosing an item.
export default function UserMenu({ currentUser, isAdmin, photoUrl, onLogout }) {
  const [open, setOpen] = useState(false);
  const [lastLogin, setLastLogin] = useState(null);
  const box = useRef(null);
  const name = currentUser.fullName || currentUser.username || "User";

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => { if (box.current && !box.current.contains(e.target)) setOpen(false); };
    const onKey = (e) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDown); document.removeEventListener("keydown", onKey); };
  }, [open]);

  // loaded the first time the menu opens (and refreshed each time, it is a tiny request)
  useEffect(() => {
    if (!open) return;
    api.get("/auth/last-login").then((r) => setLastLogin(r.data?.previous || r.data?.current || null)).catch(() => {});
  }, [open]);

  const when = lastLogin
    ? new Date(lastLogin).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: true })
    : null;

  const item = "flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900 transition-colors";
  const avatar = (size) => (photoUrl
    ? <img src={photoUrl} alt="" className={`${size} rounded-full object-cover border border-indigo-100`} />
    : <div className={`${size} rounded-full bg-indigo-100 flex items-center justify-center`}><User size={size === "w-7 h-7" ? 14 : 22} className="text-indigo-600" /></div>);

  return (
    <div ref={box} className="relative">
      <button type="button" onClick={() => setOpen((v) => !v)} aria-haspopup="menu" aria-expanded={open} title="My account"
        className="flex items-center gap-2 px-3 py-1.5 rounded-xl hover:bg-slate-100 transition-colors">
        {avatar("w-7 h-7")}
        <span className="text-sm font-semibold text-slate-700">{name}</span>
        <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${isAdmin ? "bg-indigo-100 text-indigo-600" : "bg-slate-100 text-slate-500"}`}>{currentUser.role || "User"}</span>
        <ChevronDown size={14} className={`text-slate-400 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>

      {open && (
        <div role="menu" className="absolute right-0 top-full z-[80] mt-2 w-72 rounded-2xl border border-slate-200 bg-white p-4 shadow-xl">
          <div className="flex items-center gap-3">
            {avatar("w-12 h-12")}
            <div className="min-w-0">
              <p className="truncate text-sm font-bold text-slate-800">{name}</p>
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{currentUser.role || "User"}</p>
            </div>
          </div>
          {when && <p className="mt-3 text-xs text-slate-400">Last Login: {when}</p>}
          <div className="my-3 border-t border-slate-200" />
          <nav className="space-y-0.5" onClick={() => setOpen(false)}>
            <Link href="/profile" role="menuitem" className={item}><User size={16} /> My Profile</Link>
            <Link href="/preferences" role="menuitem" className={item}><Settings size={16} /> My Preferences</Link>
            <Link href="/profile?open=password" role="menuitem" className={item}><Lock size={16} /> Change Password</Link>
            {hasPermission(currentUser, "userActivity") && <Link href="/userActivity" role="menuitem" className={item}><Shield size={16} /> Login Activity</Link>}
          </nav>
          <div className="my-3 border-t border-slate-200" />
          <button type="button" role="menuitem" onClick={() => { setOpen(false); onLogout(); }}
            className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-semibold text-red-500 hover:bg-red-50 transition-colors">
            <LogOut size={16} /> Logout
          </button>
        </div>
      )}
    </div>
  );
}
