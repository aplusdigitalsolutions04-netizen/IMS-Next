"use client";
import React, { useEffect, useState } from "react";
import { Wrench, Loader2 } from "lucide-react";
import api from "@/lib/client/apiClient";

// Installers of Installer Master that suit an order, looked up from its delivery address (pincode first, then city, then state).
// Clicking one hands it to onPick({ name, phone }). Shows nothing when the master has no installer for that place.
export default function InstallerSuggest({ address, pincode, selectedName, onPick, className = "" }) {
  const [rows, setRows] = useState(null);
  useEffect(() => {
    const a = String(address || "").trim();
    if (a.length < 6 && !pincode) { setRows(null); return undefined; }
    let alive = true;
    setRows(undefined);
    const t = setTimeout(() => {
      api.get("/installers/suggest", { params: { address: a, pincode: pincode || "" } })
        .then((r) => { if (alive) setRows(r.data?.suggestions || []); })
        .catch(() => { if (alive) setRows([]); });
    }, 500);
    return () => { alive = false; clearTimeout(t); };
  }, [address, pincode]);

  if (rows === null) return null;
  if (rows === undefined) return <p className={`flex items-center gap-1.5 text-[11px] text-slate-400 ${className}`}><Loader2 size={11} className="animate-spin" /> Looking for an installer near this address...</p>;
  if (!rows.length) return <p className={`text-[11px] text-slate-400 ${className}`}>No installer in Installer Master for this pincode, city or state yet.</p>;
  return (
    <div className={`rounded-xl border border-indigo-100 bg-indigo-50/60 p-2.5 ${className}`}>
      <p className="mb-1.5 flex items-center gap-1.5 text-[11px] font-black uppercase tracking-wide text-indigo-700"><Wrench size={11} /> Suggested installers for this address</p>
      <div className="flex flex-wrap gap-1.5">
        {rows.map((r) => (
          <button key={r.guid} type="button" onClick={() => onPick({ name: r.name, phone: r.phone })}
            className={`rounded-lg border px-2.5 py-1.5 text-left text-xs transition ${selectedName && selectedName.trim().toLowerCase() === r.name.trim().toLowerCase() ? "border-indigo-500 bg-indigo-600 text-white" : "border-indigo-200 bg-white text-slate-700 hover:border-indigo-400"}`}>
            <b>{r.name}</b>{r.phone ? <span className="opacity-80"> &middot; {r.phone}</span> : null}
            <span className="block text-[10px] opacity-70">{r.why}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
