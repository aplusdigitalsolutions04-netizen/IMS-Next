"use client";
import React, { useEffect, useState } from "react";
import Swal from "sweetalert2";
import { Loader2, X, Merge } from "lucide-react";
import { contractGroupsService } from "@/lib/services/contractGroupsService";

const errMsg = (err, fallback) => err?.response?.data?.message || fallback;

// Groups of the same buyer (same matching combination), usually one per company from before groups were shared.
// For each set the user picks the group to keep; the others move into it and are hidden. Nothing else changes.
export default function MergeGroupsModal({ onClose, onMerged }) {
  const [clusters, setClusters] = useState(null);
  const [target, setTarget] = useState({}); // cluster index -> group guid to keep
  const [busy, setBusy] = useState(-1);

  const load = async () => {
    try {
      const list = await contractGroupsService.mergePreview();
      setClusters(list);
      setTarget(Object.fromEntries(list.map((c, i) => [i, c[0].guid])));
    } catch (err) {
      setClusters([]);
      Swal.fire("Could not load", errMsg(err, "Failed to look for groups to merge."), "error");
    }
  };
  useEffect(() => { load(); }, []);

  const merge = async (i) => {
    const set = clusters[i];
    const keep = set.find((g) => g.guid === target[i]);
    const others = set.filter((g) => g.guid !== target[i]);
    const ok = await Swal.fire({
      title: `Merge into "${keep.name}"?`, text: `${others.length} other group${others.length > 1 ? "s" : ""} will move into it and be hidden. No contract or order changes.`,
      showCancelButton: true, confirmButtonText: "Merge",
    });
    if (!ok.isConfirmed) return;
    setBusy(i);
    try {
      await contractGroupsService.merge({ targetGuid: keep.guid, sourceGuids: others.map((g) => g.guid) });
      onMerged();
      await load();
    } catch (err) {
      Swal.fire("Could not merge", errMsg(err, "Failed to merge."), "error");
    } finally {
      setBusy(-1);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-3" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="bg-white rounded-2xl shadow-2xl w-[min(900px,96vw)] max-h-[90vh] flex flex-col">
        <div className="flex items-center justify-between px-5 py-3 border-b border-slate-200">
          <h3 className="font-black text-slate-800 flex items-center gap-2"><Merge size={18} /> Merge groups of the same buyer</h3>
          <button onClick={onClose} className="p-1 rounded hover:bg-slate-100"><X size={18} /></button>
        </div>
        <div className="p-5 overflow-y-auto space-y-4">
          {clusters === null && <Loader2 className="animate-spin" />}
          {clusters && clusters.length === 0 && <p className="text-sm text-slate-500">No groups of the same buyer are waiting to be merged.</p>}
          {clusters?.map((set, i) => (
            <div key={set.map((g) => g.guid).join("-")} className="border border-slate-200 rounded-xl overflow-hidden">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-[10px] font-black uppercase tracking-wide text-slate-500">
                  <tr><th className="p-2.5 w-24 text-left">Keep</th><th className="p-2.5 text-left">Group</th><th className="p-2.5 text-left">Company</th><th className="p-2.5 text-right">Contracts</th></tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {set.map((g) => (
                    <tr key={g.guid} className={target[i] === g.guid ? "bg-emerald-50/50" : ""}>
                      <td className="p-2.5"><input type="radio" name={`keep-${i}`} checked={target[i] === g.guid} onChange={() => setTarget({ ...target, [i]: g.guid })} /></td>
                      <td className="p-2.5 font-semibold text-slate-700">{g.name}</td>
                      <td className="p-2.5 text-slate-500">{g.companyName || "-"}</td>
                      <td className="p-2.5 text-right">{g.contractCount}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="px-3 py-2 bg-slate-50 flex justify-end">
                <button onClick={() => merge(i)} disabled={busy === i} className="bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white px-4 py-1.5 rounded-lg font-bold text-xs flex items-center gap-1.5">
                  {busy === i ? <Loader2 size={13} className="animate-spin" /> : null} Merge into the selected group
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
