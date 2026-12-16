"use client";
import React, { useMemo } from "react";
import { LogOut, User } from "lucide-react";
import StockCheck from "./StockCheck";

// What a visitor sees: no sidebar, only a slim top bar and the stock (Stock Check) right on the first page, like a catalogue.
// Used for a person whose only permissions are the Stock Check ones; everyone else gets the normal app.
export default function VisitorShell({ currentUser, onLogout }) {
  const company = useMemo(() => {
    try {
      const list = JSON.parse(window.sessionStorage.getItem("pt_companies") || "[]");
      return list.find((c) => c.guid === currentUser.companyId)?.name || list[0]?.name || "";
    } catch { return ""; }
  }, [currentUser.companyId]);

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <header className="bg-white border-b border-slate-200 px-4 md:px-8 py-3 flex items-center gap-3 sticky top-0 z-20">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/aplus.png" alt="" className="h-8 w-auto" onError={(e) => { e.target.style.display = "none"; }} />
        {company && <span className="hidden sm:inline text-sm font-bold text-slate-700">{company}</span>}
        <div className="ml-auto flex items-center gap-3">
          <span className="flex items-center gap-2 text-sm font-semibold text-slate-700"><span className="w-7 h-7 rounded-full bg-indigo-100 flex items-center justify-center"><User size={14} className="text-indigo-600" /></span><span className="hidden sm:inline">{currentUser.fullName || currentUser.username}</span></span>
          <button type="button" onClick={onLogout} className="inline-flex items-center gap-1.5 text-xs font-bold text-red-600 bg-red-50 hover:bg-red-100 px-3 py-2 rounded-xl"><LogOut size={14} /> Log Out</button>
        </div>
      </header>
      <main className="flex-1 w-full max-w-[1800px] mx-auto"><StockCheck embedded /></main>
    </div>
  );
}
