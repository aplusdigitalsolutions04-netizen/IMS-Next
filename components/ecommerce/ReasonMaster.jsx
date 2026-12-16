"use client";
import React, { useCallback, useEffect, useState } from "react";
import { ListChecks, Plus, Loader2, Trash2, Pencil, Check, X, ToggleLeft, ToggleRight, Sparkles } from "lucide-react";
import Swal from "sweetalert2";
import { ecomReasonService } from "@/lib/services/ecomReasonService";
import { getStoredUser } from "@/lib/client/auth";
import Pagination from "@/components/common/Pagination";
import { confirmSoftDelete, DeletedToggle, RestoreButton, deletedNote } from "./softDelete";

const errMsg = (err, fallback) => err?.response?.data?.message || err?.message || fallback;

export default function ReasonMaster() {
  const currentUser = getStoredUser();
  const canDelete = currentUser?.role?.toLowerCase() === "admin" || !!currentUser?.allow_delete_ecomReasons;

  const [rows, setRows] = useState([]);
  const [showDeleted, setShowDeleted] = useState(false);
  const [deletedCount, setDeletedCount] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [loading, setLoading] = useState(true);
  const [newName, setNewName] = useState("");
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [editValue, setEditValue] = useState("");
  const [busyId, setBusyId] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await ecomReasonService.list({ deleted: showDeleted });
      setRows(res.data || []);
      setDeletedCount(res.deletedCount || 0);
    } catch (err) {
      Swal.fire("Error", errMsg(err, "Failed to load reasons"), "error");
    } finally {
      setLoading(false);
    }
  }, [showDeleted]);

  useEffect(() => {
    const t = setTimeout(load, 0);
    return () => clearTimeout(t);
  }, [load]);

  const run = async (id, fn, fail) => {
    setBusyId(id);
    try { await fn(); await load(); } catch (err) { Swal.fire("Error", errMsg(err, fail), "error"); } finally { setBusyId(null); }
  };

  const add = async (e) => {
    e.preventDefault();
    if (!newName.trim()) return;
    setAdding(true);
    try {
      await ecomReasonService.add(newName.trim());
      setNewName("");
      await load();
    } catch (err) {
      Swal.fire("Error", errMsg(err, "Failed to add reason"), "error");
    } finally {
      setAdding(false);
    }
  };

  const saveEdit = (row) => run(row.guid, async () => {
    await ecomReasonService.update(row.guid, { name: editValue });
    setEditingId(null);
  }, "Failed to rename reason");

  const remove = async (row) => {
    if (!(await confirmSoftDelete({ title: `Delete "${row.name}"?`, text: "It is hidden from the Stock Out dropdown. Orders that used it keep showing it, and you can restore it from Deleted." }))) return;
    run(row.guid, () => ecomReasonService.remove(row.guid), "Failed to delete reason");
  };

  return (
    <div className="p-4 md:p-6 space-y-4">
      <div className="flex items-center gap-3">
        <div className="w-10 h-10 rounded-xl bg-indigo-100 flex items-center justify-center"><ListChecks size={20} className="text-indigo-600" /></div>
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-slate-800">E-commerce Reason Master</h1>
          <p className="text-xs text-slate-500">Reasons shown on the Stock Out screen when the product or quantity sent is different from what was ordered.</p>
        </div>
      </div>

      {(canDelete || deletedCount > 0) && (
        <div className="flex">
          <DeletedToggle active={showDeleted} count={deletedCount} onChange={(v) => { setShowDeleted(v); setPage(1); }} />
        </div>
      )}

      {!showDeleted && <form onSubmit={add} className="flex gap-2">
        <input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="New reason, e.g. Out of stock" maxLength={150}
          className="flex-1 px-3 py-2 text-sm border border-slate-300 rounded-lg outline-none focus:ring-2 focus:ring-indigo-500" />
        <button type="submit" disabled={adding || !newName.trim()} className="flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-50">
          {adding ? <Loader2 size={14} className="animate-spin" /> : <Plus size={16} />} Add
        </button>
      </form>}

      <div className="border border-slate-200 rounded-2xl overflow-hidden bg-white shadow-sm">
        {rows.length > 0 && (
          <div className="flex items-center gap-3 px-4 py-2.5 bg-slate-50 border-b border-slate-200 text-xs font-bold text-slate-500 uppercase tracking-wider">
            <span className="w-8 text-center">#</span><span>Reason</span>
          </div>
        )}
        <div className="divide-y divide-slate-100">
        {loading ? (
          <div className="p-8 text-center text-slate-400"><Loader2 className="inline animate-spin" size={18} /></div>
        ) : rows.length === 0 ? (
          showDeleted ? <div className="p-8 text-center text-sm text-slate-400">No deleted reasons.</div> :
          <div className="p-8 text-center space-y-3">
            <p className="text-sm text-slate-500">No reasons yet.</p>
            <button onClick={() => run("defaults", ecomReasonService.addDefaults, "Failed to add starter reasons")}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-lg hover:bg-indigo-100">
              <Sparkles size={14} /> Add starter reasons
            </button>
          </div>
        ) : rows.slice((page - 1) * pageSize, page * pageSize).map((r, idx) => (
          <div key={r.guid} className="flex items-center gap-3 px-4 py-2.5">
            <span className="w-8 text-center text-xs font-semibold text-slate-400">{(page - 1) * pageSize + idx + 1}</span>
            {showDeleted ? (
              <>
                <span className="flex-1 text-sm text-slate-400 line-through">{r.name}</span>
                <span className="text-[11px] text-slate-400">{deletedNote(r)}</span>
                {canDelete && <RestoreButton busy={busyId === r.guid} onClick={() => run(r.guid, () => ecomReasonService.restore(r.guid), "Failed to restore reason")} />}
              </>
            ) : editingId === r.guid ? (
              <>
                <input value={editValue} onChange={(e) => setEditValue(e.target.value)} maxLength={150} autoFocus
                  className="flex-1 px-2 py-1.5 text-sm border border-indigo-300 rounded-lg outline-none" />
                <button onClick={() => saveEdit(r)} disabled={busyId === r.guid} className="p-1.5 text-emerald-600 hover:bg-emerald-50 rounded-lg"><Check size={16} /></button>
                <button onClick={() => setEditingId(null)} className="p-1.5 text-slate-400 hover:bg-slate-100 rounded-lg"><X size={16} /></button>
              </>
            ) : (
              <>
                <span className={`flex-1 text-sm ${r.isActive ? "text-slate-700 font-medium" : "text-slate-400 line-through"}`}>{r.name}</span>
                {r.usedCount > 0 && <span className="text-[11px] text-slate-400">used {r.usedCount}×</span>}
                <button onClick={() => run(r.guid, () => ecomReasonService.update(r.guid, { isActive: !r.isActive }), "Failed to update reason")}
                  title={r.isActive ? "Switch off" : "Switch on"} className={`p-1 ${r.isActive ? "text-emerald-600" : "text-slate-400"}`}>
                  {r.isActive ? <ToggleRight size={22} /> : <ToggleLeft size={22} />}
                </button>
                <button onClick={() => { setEditingId(r.guid); setEditValue(r.name); }} title="Rename" className="p-1.5 text-slate-500 hover:bg-indigo-50 hover:text-indigo-600 rounded-lg"><Pencil size={15} /></button>
                {canDelete && <button onClick={() => remove(r)} title="Delete" className="p-1.5 text-slate-500 hover:bg-red-50 hover:text-red-600 rounded-lg"><Trash2 size={15} /></button>}
              </>
            )}
          </div>
        ))}
        </div>
        <Pagination currentPage={page} pageSize={pageSize} totalRecords={rows.length} onPageChange={setPage} onPageSizeChange={(n) => { setPageSize(n); setPage(1); }} />
      </div>
    </div>
  );
}
