"use client";
import React, { useState } from "react";
import Swal from "sweetalert2";
import { Search, Plus, Loader2 } from "lucide-react";
import { contractGroupsService } from "@/lib/services/contractGroupsService";
import api from "@/lib/client/apiClient";

const errMsg = (err, fallback) => err?.response?.data?.message || err?.message || fallback;

// Add a contract to this group by its number: type the number, pick it from the list, press Add.
// A contract from any firm can be found; one that already sits in another group is shown but cannot be added until it is taken out there.
export default function AddContractBox({ groupId, onAdded }) {
  const [q, setQ] = useState("");
  const [found, setFound] = useState(null);
  const [busy, setBusy] = useState(false);
  const [addingGuid, setAddingGuid] = useState("");

  const search = async () => {
    if (q.trim().length < 2) { setFound(null); return; }
    setBusy(true);
    try {
      const r = await api.get(`/contract-groups/${groupId}/find?q=${encodeURIComponent(q.trim())}`);
      setFound(r.data?.contracts || []);
    } catch (err) {
      Swal.fire("Error", errMsg(err, "Search failed."), "error");
    } finally {
      setBusy(false);
    }
  };

  const add = async (c) => {
    setAddingGuid(c.guid);
    try {
      try {
        await contractGroupsService.addSources(groupId, { contractGuids: [c.guid], orderGuids: [] });
      } catch (err) {
        // a contract that was left out of this group before needs a reason to come back
        if (!/reason/i.test(errMsg(err, ""))) throw err;
        const ask = await Swal.fire({ title: `Include ${c.contractNumber} again?`, text: "It was left out of this group earlier. A reason is required.", input: "text", inputPlaceholder: "Reason (required)", showCancelButton: true, confirmButtonText: "Add", inputValidator: (v) => (String(v || "").trim() ? null : "A reason is required.") });
        if (!ask.isConfirmed) return;
        await contractGroupsService.addSources(groupId, { contractGuids: [c.guid], orderGuids: [], reason: String(ask.value).trim() });
      }
      setFound((list) => (list || []).map((x) => (x.guid === c.guid ? { ...x, inThisGroup: true } : x)));
      onAdded?.();
    } catch (err) {
      Swal.fire("Error", errMsg(err, "Could not add the contract."), "error");
    } finally {
      setAddingGuid("");
    }
  };

  return (
    <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm space-y-3">
      <div className="text-sm font-black text-slate-700">Add a contract by number</div>
      <div className="flex gap-2 flex-wrap">
        <input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); search(); } }}
          placeholder="Type the contract number (any firm)" className="flex-1 min-w-[220px] border border-slate-200 rounded-xl px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-indigo-200" />
        <button type="button" onClick={search} disabled={busy || q.trim().length < 2} className="bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white px-4 py-2 rounded-xl font-bold text-sm flex items-center gap-2">
          {busy ? <Loader2 className="animate-spin" size={14} /> : <Search size={14} />} Search
        </button>
      </div>
      {found && (
        found.length === 0 ? <p className="text-xs text-slate-400">No contract found with this number.</p> : (
          <ul className="space-y-1">
            {found.map((c) => (
              <li key={c.guid} className="flex items-center justify-between gap-3 rounded-lg border border-slate-100 bg-slate-50/60 px-3 py-2 text-xs">
                <span className="min-w-0">
                  <b className="text-slate-800">{c.contractNumber}</b>
                  {c.generatedDate ? <span className="text-slate-400"> &middot; {String(c.generatedDate).slice(0, 10)}</span> : null}
                  {c.firm ? <span className="text-slate-500"> &middot; {c.firm}</span> : null}
                  {c.companyName ? <span className="ml-1 text-[10px] font-bold text-sky-700 bg-sky-50 border border-sky-100 rounded-full px-1.5 py-0.5">{c.companyName}</span> : null}
                </span>
                {c.inThisGroup ? <span className="shrink-0 font-bold text-emerald-600">In this group</span>
                  : c.otherGroup ? <span className="shrink-0 font-bold text-amber-700" title="Take it out of that group first">In group: {c.otherGroup}</span>
                  : <button type="button" onClick={() => add(c)} disabled={addingGuid === c.guid} className="shrink-0 rounded-md bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 px-3 py-1 font-bold text-white flex items-center gap-1">
                      {addingGuid === c.guid ? <Loader2 className="animate-spin" size={12} /> : <Plus size={12} />} Add
                    </button>}
              </li>
            ))}
          </ul>
        )
      )}
    </div>
  );
}
