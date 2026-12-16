"use client";
import React, { useEffect, useState } from "react";
import { ArrowUp, ArrowDown, Plus, Trash2, Save, Loader2, Lock, Clock } from "lucide-react";
import api from "@/lib/client/apiClient";
import { useToast } from "@/lib/client/ToastContext";
import { KIND_LABELS, rangeOfOption, loadDayFilterOptions, setDayFilterOptions } from "@/lib/client/dayFilter";
import Pagination from "@/components/common/Pagination";
import { usePaged } from "@/lib/client/usePaged";

const inputCls = "border border-slate-200 bg-white rounded-xl px-3 py-2 text-sm text-slate-800 outline-none focus:ring-2 focus:ring-indigo-200";
const fmt = (d) => d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
const preview = (o) => {
  const r = rangeOfOption(o);
  return r ? `${fmt(r.start)} to ${fmt(r.end)}` : "No date limit";
};

// Settings > Time Filter: the options of the time-filter dropdown on Dashboard, Order Processing, Billing, Dispatch, Stock In and Damaged.
// One list for every company. "Custom" (pick two dates) is fixed and always the last choice.
export default function DayFilterSettings() {
  const toast = useToast();
  const [rows, setRows] = useState(null);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const pg = usePaged(rows || [], { size: 10 });

  useEffect(() => {
    loadDayFilterOptions(true).then((list) => setRows(list.map((o) => ({ ...o }))));
  }, []);

  const change = (i, patch) => { setDirty(true); setRows((r) => r.map((x, k) => (k === i ? { ...x, ...patch } : x))); };
  const move = (i, d) => {
    const j = i + d;
    if (j < 0 || j >= rows.length) return;
    setDirty(true);
    setRows((r) => { const c = [...r]; [c[i], c[j]] = [c[j], c[i]]; return c; });
  };
  const remove = (i) => { setDirty(true); setRows((r) => r.filter((_, k) => k !== i)); };
  const add = () => { setDirty(true); setRows((r) => [...r, { key: "", label: "", kind: "days", days: 90 }]); pg.setPage(Math.ceil(((rows?.length || 0) + 1) / pg.pageSize)); };

  const save = async () => {
    setSaving(true);
    try {
      const res = await api.put("/day-filter-options", { options: rows.map((o) => ({ key: o.key, label: o.label, kind: o.kind, days: o.kind === "days" ? Number(o.days) : null })) });
      const list = res.data?.options || [];
      setRows(list.map((o) => ({ ...o })));
      setDayFilterOptions(list);
      setDirty(false);
      toast.success("Time filter saved. Every screen shows it now.");
    } catch (err) {
      toast.error(err?.response?.data?.message || err.message || "Could not save");
    } finally {
      setSaving(false);
    }
  };

  if (!rows) return <p className="text-sm text-slate-400 flex items-center gap-2"><Loader2 size={14} className="animate-spin" /> Loading…</p>;

  return (
    <div className="w-full space-y-4">
      <div className="rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden">
        <div className="flex items-center gap-2 border-b border-slate-100 bg-slate-50/70 px-5 py-3.5">
          <Clock size={16} className="text-indigo-600" />
          <h3 className="text-sm font-bold text-slate-800">Time filter options</h3>
          <span className="ml-auto text-[11px] text-slate-400">Same for every company</span>
        </div>
        <div className="divide-y divide-slate-100">
          {pg.rows.map((o, k) => { const i = pg.offset + k; return (
            <div key={`${o.key}-${i}`} className="flex flex-wrap items-center gap-2 px-5 py-3">
              <span className="w-7 shrink-0 text-right text-xs font-bold text-slate-400 tabular-nums" aria-label="Row number">{i + 1}</span>
              <div className="flex flex-col">
                <button type="button" onClick={() => move(i, -1)} disabled={i === 0} className="text-slate-400 hover:text-indigo-600 disabled:opacity-30" title="Move up"><ArrowUp size={14} /></button>
                <button type="button" onClick={() => move(i, 1)} disabled={i === rows.length - 1} className="text-slate-400 hover:text-indigo-600 disabled:opacity-30" title="Move down"><ArrowDown size={14} /></button>
              </div>
              <input value={o.label} onChange={(e) => change(i, { label: e.target.value })} placeholder="Name shown in the dropdown" maxLength={60} className={`${inputCls} w-56`} />
              <select value={o.kind} onChange={(e) => change(i, { kind: e.target.value, days: e.target.value === "days" ? (o.days || 30) : null })} className={`${inputCls} w-64`}>
                {Object.entries(KIND_LABELS).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
              </select>
              {o.kind === "days" && (
                <label className="flex items-center gap-1.5 text-xs text-slate-500">
                  Days <input type="number" min={1} max={3650} value={o.days ?? ""} onChange={(e) => change(i, { days: e.target.value })} className={`${inputCls} w-24`} />
                </label>
              )}
              <span className="ml-auto text-[11px] text-slate-400">{preview({ ...o, days: Number(o.days) })}</span>
              <button type="button" onClick={() => remove(i)} className="rounded-lg p-2 text-red-500 hover:bg-red-50" title="Remove"><Trash2 size={15} /></button>
            </div>
          ); })}
          <div className="flex items-center gap-2 bg-slate-50/60 px-5 py-3 text-sm text-slate-500">
            <Lock size={14} className="text-slate-400" />
            <b className="text-slate-600">Custom</b>
            <span className="text-xs">Fixed. Always the last choice: the person picks a start and an end date.</span>
          </div>
        </div>
        <Pagination currentPage={pg.page} pageSize={pg.pageSize} totalRecords={pg.total} onPageChange={pg.setPage} onPageSizeChange={pg.setPageSize} />
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 px-5 py-3.5">
          <button type="button" onClick={add} className="flex items-center gap-1.5 rounded-xl border border-dashed border-indigo-300 px-3 py-2 text-xs font-bold text-indigo-700 hover:bg-indigo-50"><Plus size={14} /> Add option</button>
          <div className="flex items-center gap-3">
            {dirty && <span className="text-xs font-medium text-amber-600">Unsaved changes</span>}
            <button type="button" onClick={save} disabled={saving || !dirty} className="flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2 text-sm font-bold text-white shadow-md shadow-indigo-200 hover:bg-indigo-700 disabled:opacity-50">
              {saving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />} Save
            </button>
          </div>
        </div>
      </div>
      <p className="text-xs text-slate-500">
        What you save here is the dropdown on Dashboard, Order Processing, Billing, Dispatch, Stock In and Damaged, for every company. A screen that was already open picks it up at once.
        &quot;Last N days&quot; counts today as day 1. Financial year runs 1 April to 31 March.
      </p>
    </div>
  );
}
