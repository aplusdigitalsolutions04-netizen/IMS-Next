"use client";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, Columns3, Edit2, HardHat, Loader2, MapPin, Package, Phone, Plus, Search, Trash2, X } from "lucide-react";
import Swal from "sweetalert2";
import { installerService } from "@/lib/services/installerService";
import api from "@/lib/client/apiClient";
import { hasPermission } from "@/lib/client/rbac";

const INDIAN_STATES = [
  "Andhra Pradesh", "Arunachal Pradesh", "Assam", "Bihar", "Chhattisgarh", "Goa", "Gujarat", "Haryana", "Himachal Pradesh", "Jharkhand",
  "Karnataka", "Kerala", "Madhya Pradesh", "Maharashtra", "Manipur", "Meghalaya", "Mizoram", "Nagaland", "Odisha", "Punjab", "Rajasthan",
  "Sikkim", "Tamil Nadu", "Telangana", "Tripura", "Uttar Pradesh", "Uttarakhand", "West Bengal", "Andaman and Nicobar Islands", "Chandigarh",
  "Dadra and Nagar Haveli and Daman and Diu", "Delhi", "Jammu and Kashmir", "Ladakh", "Lakshadweep", "Puducherry",
];
// The pincode directory writes some states a little differently ("Jammu & Kashmir"): use our own spelling when it matches.
const normState = (n) => String(n || "").toLowerCase().replace(/&/g, "and").replace(/\s+/g, " ").trim();
const matchState = (name) => INDIAN_STATES.find((s) => normState(s) === normState(name)) || String(name || "").trim();
const EMPTY = { guid: null, state: "", city: "", name: "", companyName: "", address: "", phone: "", pincode: "", assignments: [{ department: "", fees: "", date: "", items: [] }], customValues: {} };
const inputCls = "w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm outline-none transition focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100";
const labelCls = "mb-1.5 block text-xs font-semibold text-slate-600";
const uniqueSorted = (list) => [...new Set(list.filter(Boolean))].sort((a, b) => a.localeCompare(b));
const errMsg = (e, d) => e?.response?.data?.message || e?.message || d;
const money = (n) => (n === null || n === undefined ? "-" : `₹${Number(n).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`);
const fmtDate = (s) => (/^\d{4}-\d{2}-\d{2}$/.test(s || "") ? new Date(`${s}T00:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : s);
const cellValue = (col, v) => {
  if (v === undefined || v === null || v === "") return "-";
  return col.type === "date" ? fmtDate(v) : String(v);
};

// A dropdown with search: opens on click showing every saved value, narrows as you type, and a value that is not in the list
// can be typed and used ("+ Add ... as new"). Once an installer is saved with it, it shows in this list for everyone.
function ComboBox({ value, onChange, options, placeholder, addLabel = "value" }) {
  const [open, setOpen] = useState(false);
  const q = value.trim().toLowerCase();
  const shown = options.filter((o) => !q || o.toLowerCase().includes(q));
  const exact = options.some((o) => o.toLowerCase() === q);
  return (
    <div className="relative">
      <input
        className={inputCls}
        value={value}
        placeholder={placeholder}
        autoComplete="off"
        onChange={(e) => { onChange(e.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={(e) => { if (e.key === "Escape") setOpen(false); if (e.key === "Enter" && open) { e.preventDefault(); if (shown.length === 1) { onChange(shown[0]); } setOpen(false); } }}
      />
      <ChevronDown size={16} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-slate-400" />
      {open && (shown.length > 0 || (q && !exact)) && (
        <ul className="absolute z-30 mt-1 max-h-56 w-full overflow-y-auto rounded-lg border border-slate-200 bg-white py-1 shadow-lg">
          {shown.map((o) => (
            // onMouseDown (not onClick) so the pick happens before the input loses focus and closes the list
            <li key={o} onMouseDown={(e) => { e.preventDefault(); onChange(o); setOpen(false); }}
              className={`cursor-pointer px-3 py-2 text-sm hover:bg-indigo-50 hover:text-indigo-700 ${o === value ? "bg-indigo-50 font-bold text-indigo-700" : "text-slate-700"}`}>{o}</li>
          ))}
          {q && !exact && (
            <li onMouseDown={(e) => { e.preventDefault(); setOpen(false); }} className="cursor-pointer border-t border-slate-100 px-3 py-2 text-sm font-bold text-emerald-700 hover:bg-emerald-50">
              + Add &quot;{value.trim()}&quot; as a new {addLabel}
            </li>
          )}
        </ul>
      )}
    </div>
  );
}

// Picks items for one department & fees line: search the Item Master (serialized and non-serialized), set a quantity for each.
function ItemPicker({ items, onChange }) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(false);
  const timer = useRef(null);
  const chosen = new Set(items.map((i) => i.itemId));

  useEffect(() => {
    if (!open) return undefined;
    clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      setLoading(true);
      try {
        const { data } = await api.get("/installer-items", { params: { search: q.trim() } });
        setResults(data.data || []);
      } catch { setResults([]); } finally { setLoading(false); }
    }, 250);
    return () => clearTimeout(timer.current);
  }, [q, open]);

  const add = (it) => { onChange([...items, { itemId: it.itemId, itemName: it.itemName, serialized: it.serialized, qty: 1 }]); setQ(""); };
  const setQty = (i, v) => onChange(items.map((x, k) => (k === i ? { ...x, qty: v } : x)));
  const shown = results.filter((r) => !chosen.has(r.itemId));

  return (
    <div className="space-y-2">
      <div className="relative">
        <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
        <input className={`${inputCls} pl-9`} value={q} autoComplete="off" placeholder="Search an item to add (serialized or non-serialized)..."
          onChange={(e) => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)} onBlur={() => setOpen(false)} />
        {open && (
          <ul className="absolute z-30 mt-1 max-h-60 w-full overflow-y-auto rounded-lg border border-slate-200 bg-white py-1 shadow-lg">
            {loading && <li className="flex items-center gap-2 px-3 py-2 text-sm text-slate-400"><Loader2 size={13} className="animate-spin" /> Searching...</li>}
            {!loading && shown.length === 0 && <li className="px-3 py-2 text-sm text-slate-400">No item found</li>}
            {shown.map((r) => (
              <li key={r.itemId} onMouseDown={(e) => { e.preventDefault(); add(r); }} className="flex cursor-pointer items-center justify-between gap-2 px-3 py-2 text-sm text-slate-700 hover:bg-indigo-50">
                <span className="min-w-0">
                  <span className="block truncate font-semibold">{r.itemName}</span>
                  <span className="block truncate text-[11px] text-slate-400">{[r.brandName, r.categoryName].filter(Boolean).join(" · ")}</span>
                </span>
                <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold ${r.serialized ? "bg-violet-100 text-violet-700" : "bg-amber-100 text-amber-700"}`}>{r.serialized ? "Serialized" : "Non-serialized"}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
      {items.length > 0 && (
        <div className="space-y-1.5">
          {items.map((it, i) => (
            <div key={`${it.itemId}-${i}`} className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5">
              <Package size={14} className="shrink-0 text-slate-400" />
              <span className="min-w-0 flex-1 truncate text-sm font-semibold text-slate-700">{it.itemName}</span>
              <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold ${it.serialized ? "bg-violet-100 text-violet-700" : "bg-amber-100 text-amber-700"}`}>{it.serialized ? "Serialized" : "Non-serialized"}</span>
              <label className="flex shrink-0 items-center gap-1 text-[11px] font-semibold text-slate-500">Qty
                <input type="number" min="1" step="1" value={it.qty} onChange={(e) => setQty(i, e.target.value)} className="w-16 rounded-md border border-slate-200 px-1.5 py-1 text-sm text-slate-800 outline-none focus:border-indigo-400" />
              </label>
              <button type="button" onClick={() => onChange(items.filter((_, k) => k !== i))} title="Remove item" className="rounded-md p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"><X size={14} /></button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// Popup with every department & fees line of one technician, and the items of each.
// A cell that can hold several values (states, cities, addresses): what was typed for the technician first, then what the installation jobs show.
// One value is shown plainly; more than one shows the first with a "+N" button that opens the rest.
function Multi({ stored, derived, icon = false, clamp = false }) {
  const [open, setOpen] = useState(false);
  const all = [...new Set([stored, ...(derived || [])].map((x) => String(x || "").trim()).filter(Boolean))];
  if (!all.length) return "-";
  const first = clamp ? <span className="line-clamp-2" title={all[0]}>{all[0]}</span> : <span className="inline-flex items-center gap-1">{icon && <MapPin size={12} className="text-slate-400" />}{all[0]}</span>;
  return (
    <div>
      <div className="flex items-start gap-1.5">
        {first}
        {all.length > 1 && <button type="button" onClick={() => setOpen((o) => !o)} title={open ? "Show less" : all.slice(1).join("\n")} className="shrink-0 rounded-full border border-indigo-200 bg-indigo-50 px-1.5 py-0.5 text-[10px] font-bold text-indigo-700 hover:bg-indigo-100">{open ? "less" : `+${all.length - 1}`}</button>}
      </div>
      {open && <ul className="mt-1 space-y-0.5 text-xs text-slate-500">{all.slice(1).map((x) => <li key={x} className={clamp ? "" : "whitespace-nowrap"}>{x}</li>)}</ul>}
    </div>
  );
}

const STATUS_STYLE = {
  Working: "border-amber-200 bg-amber-50 text-amber-700",
  Free: "border-emerald-200 bg-emerald-50 text-emerald-700",
  "No jobs yet": "border-slate-200 bg-slate-50 text-slate-500",
};
const JOB_STYLE = { completed: "bg-emerald-100 text-emerald-700", pending: "bg-amber-100 text-amber-700", scheduled: "bg-sky-100 text-sky-700", "in progress": "bg-violet-100 text-violet-700" };
const day = (v) => (v ? fmtDate(String(v).slice(0, 10)) : "-");

// The technician's installations: addresses worked at, a state-wise breakdown (click a state to see only its jobs) and every past job.
function WorkSection({ row }) {
  const [data, setData] = useState(null);
  const [failed, setFailed] = useState(false);
  const [state, setState] = useState("");
  useEffect(() => {
    let alive = true;
    installerService.work(row.guid).then((d) => { if (alive) setData(d); }).catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [row.guid]);

  if (failed) return <p className="text-xs text-rose-600">Could not load the work history.</p>;
  if (!data) return <div className="flex justify-center py-6"><Loader2 className="animate-spin text-slate-400" size={18} /></div>;
  const live = data.jobs.filter((j) => !j.cancelled);
  const shownJobs = state ? live.filter((j) => (j.state || "Not mentioned") === state) : live;
  const shownAddresses = state ? data.addresses.filter((a) => (a.state || "Not mentioned") === state) : data.addresses;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className={`rounded-full border px-3 py-1 text-xs font-bold ${STATUS_STYLE[data.summary.status] || STATUS_STYLE["No jobs yet"]}`}>{data.summary.status}</span>
        <span className="text-xs text-slate-500">{data.summary.total} job{data.summary.total === 1 ? "" : "s"} &middot; {data.summary.done} done &middot; {data.summary.open} open &middot; {data.summary.addresses} address{data.summary.addresses === 1 ? "" : "es"}</span>
      </div>

      {data.states.length > 0 && (
        <div>
          <p className="mb-2 text-xs font-bold uppercase tracking-wide text-indigo-500">By state <span className="font-medium normal-case text-slate-400">(click a state to see only its work)</span></p>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => setState("")} className={`rounded-xl border px-3 py-1.5 text-xs font-bold ${!state ? "border-indigo-400 bg-indigo-600 text-white" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"}`}>All states</button>
            {data.states.map((s) => (
              <button key={s.state} type="button" onClick={() => setState(state === s.state ? "" : s.state)} className={`rounded-xl border px-3 py-1.5 text-left text-xs ${state === s.state ? "border-indigo-400 bg-indigo-50" : "border-slate-200 bg-white hover:bg-slate-50"}`}>
                <span className="block font-bold text-slate-800">{s.state}</span>
                <span className="text-[11px] text-slate-500">{s.jobs} job{s.jobs === 1 ? "" : "s"} &middot; {s.done} done{s.open ? ` · ${s.open} open` : ""}{s.charges ? ` · ${money(s.charges)}` : ""}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      <div>
        <p className="mb-2 text-xs font-bold uppercase tracking-wide text-indigo-500">Addresses worked at ({shownAddresses.length})</p>
        {shownAddresses.length === 0 ? <p className="text-xs text-slate-400">No address found{state ? " in this state" : ""}.</p> : (
          <ul className="space-y-1.5">
            {shownAddresses.map((a, i) => (
              <li key={i} className="flex items-start justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50/60 px-3 py-2 text-xs">
                <span className="min-w-0 text-slate-700"><MapPin size={12} className="mr-1 inline text-slate-400" />{a.address}</span>
                <span className="shrink-0 text-right font-semibold text-slate-500">{a.jobs} job{a.jobs === 1 ? "" : "s"}{a.last ? <><br /><span className="font-normal text-slate-400">last {day(a.last)}</span></> : null}</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div>
        <p className="mb-2 text-xs font-bold uppercase tracking-wide text-indigo-500">Past work ({shownJobs.length})</p>
        {shownJobs.length === 0 ? <p className="text-xs text-slate-400">No work{state ? " in this state" : " yet"}.</p> : (
          <div className="overflow-x-auto rounded-lg border border-slate-200">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-[10px] font-bold uppercase tracking-wide text-slate-500"><tr><th className="px-3 py-2">Order</th><th className="px-3 py-2">Customer</th><th className="px-3 py-2">State</th><th className="px-3 py-2">Status</th><th className="px-3 py-2">Date</th><th className="px-3 py-2 text-right">Charges</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {shownJobs.map((j) => (
                  <tr key={j.orderGuid} title={j.address}>
                    <td className="whitespace-nowrap px-3 py-2 font-bold text-slate-800">{j.orderId || "-"}</td>
                    <td className="px-3 py-2 text-slate-600">{j.customer || "-"}</td>
                    <td className="whitespace-nowrap px-3 py-2 text-slate-600">{j.state || "-"}</td>
                    <td className="px-3 py-2"><span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${JOB_STYLE[j.status.toLowerCase()] || "bg-slate-100 text-slate-600"}`}>{j.status}</span></td>
                    <td className="whitespace-nowrap px-3 py-2 text-slate-500">{day(j.installationDate || j.scheduledDate)}</td>
                    <td className="whitespace-nowrap px-3 py-2 text-right font-semibold text-slate-700">{j.charges === null ? "-" : money(j.charges)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

function DetailsModal({ row, onClose }) {
  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-900/50 p-4" onClick={onClose}>
      <div className="flex max-h-[94vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl bg-white shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4">
          <div>
            <h3 className="text-lg font-bold text-slate-900">{row.name}</h3>
            <p className="text-xs text-slate-500">{[row.companyName, row.city, row.state, row.phone].filter(Boolean).join(" · ")}</p>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"><X size={18} /></button>
        </div>
        <div className="flex-1 space-y-3 overflow-y-auto px-6 py-5">
          <WorkSection row={row} />
          <p className="border-t border-slate-100 pt-4 text-xs font-bold uppercase tracking-wide text-indigo-500">Department &amp; fees ({row.assignments.length})</p>
          {row.assignments.map((a, k) => (
            <div key={k} className="rounded-xl border border-slate-200 bg-slate-50/60 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-base font-bold text-slate-900">{a.department || "No department"}</span>
                <span className="flex items-center gap-2">
                  {a.date && <span className="text-xs font-medium text-slate-400">since {fmtDate(a.date)}</span>}
                  <span className="rounded-full bg-emerald-50 px-3 py-1 text-sm font-extrabold text-emerald-700">{money(a.fees)}</span>
                </span>
              </div>
              {(a.items || []).length > 0 ? (
                <table className="mt-3 w-full overflow-hidden rounded-lg border border-slate-200 bg-white text-left text-sm">
                  <thead className="bg-slate-50 text-[11px] font-bold uppercase tracking-wide text-slate-500"><tr><th className="px-3 py-2">Item</th><th className="px-3 py-2">Type</th><th className="w-20 px-3 py-2 text-right">Qty</th></tr></thead>
                  <tbody className="divide-y divide-slate-100">
                    {a.items.map((it, i) => (
                      <tr key={i}>
                        <td className="px-3 py-2 font-semibold text-slate-800">{it.itemName}</td>
                        <td className="px-3 py-2"><span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${it.serialized ? "bg-violet-100 text-violet-700" : "bg-amber-100 text-amber-700"}`}>{it.serialized ? "Serialized" : "Non-serialized"}</span></td>
                        <td className="px-3 py-2 text-right font-bold text-slate-700">{it.qty}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : <p className="mt-2 text-xs text-slate-400">No items added.</p>}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

// One input for an extra column, by its type.
function CustomField({ col, value, onChange }) {
  const v = value ?? "";
  if (col.type === "dropdown") {
    return (
      <select className={inputCls} value={v} onChange={(e) => onChange(e.target.value)}>
        <option value="">Select...</option>
        {(col.options || []).map((o) => <option key={o} value={o}>{o}</option>)}
      </select>
    );
  }
  return <input className={inputCls} type={col.type === "number" ? "number" : col.type === "date" ? "date" : "text"} value={v} onChange={(e) => onChange(e.target.value)} />;
}

// Columns screen: add a new column when a new detail is needed, rename it, or remove it.
function ColumnsDrawer({ columns, canManage, canDelete, onClose, onChanged }) {
  const [label, setLabel] = useState("");
  const [type, setType] = useState("text");
  const [options, setOptions] = useState("");
  const [editId, setEditId] = useState(null);
  const [edit, setEdit] = useState({ label: "", options: "" });
  const [busy, setBusy] = useState(false);

  const run = async (fn, okMsg) => {
    setBusy(true);
    try {
      await fn();
      await onChanged();
      if (okMsg) Swal.fire({ toast: true, position: "top-end", icon: "success", title: okMsg, showConfirmButton: false, timer: 1500 });
      return true;
    } catch (err) {
      Swal.fire("Error", errMsg(err, "Something went wrong"), "error");
      return false;
    } finally {
      setBusy(false);
    }
  };
  const add = async (e) => {
    e.preventDefault();
    if (!label.trim()) return;
    const ok = await run(() => installerService.addColumn({ label: label.trim(), type, options }), "Column added");
    if (ok) { setLabel(""); setType("text"); setOptions(""); }
  };
  const saveEdit = async (c) => {
    if (!edit.label.trim()) return;
    if (await run(() => installerService.updateColumn(c.guid, { label: edit.label.trim(), options: edit.options }), "Column updated")) setEditId(null);
  };
  const remove = async (c) => {
    const ok = await Swal.fire({ title: "Delete column?", text: `"${c.label}" will be removed from the table. The values already saved are kept.`, icon: "warning", showCancelButton: true, confirmButtonColor: "#e11d48", confirmButtonText: "Yes, delete" });
    if (ok.isConfirmed) run(() => installerService.removeColumn(c.guid), "Column deleted");
  };

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-900/50 p-4" onClick={onClose}>
      <div className="flex max-h-[94vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl bg-white shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4">
          <h3 className="text-lg font-bold text-slate-900">Installer Master columns</h3>
          <button type="button" onClick={onClose} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"><X size={18} /></button>
        </div>
        <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
          <p className="text-xs text-slate-500">
            The fixed columns are State, City, Name, Address, Phone, Pincode, Department and Fees. When you need one more detail (for example Experience, Aadhaar, Joining date, Rating), add a column here. It then shows in the table and in the Add / Edit form.
          </p>
          {canManage && (
            <form onSubmit={add} className="space-y-3 rounded-xl border border-indigo-100 bg-indigo-50/40 p-4">
              <p className="text-sm font-bold text-slate-800">Add a new column</p>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                <div className="md:col-span-2">
                  <label className={labelCls}>Column name</label>
                  <input className={inputCls} value={label} maxLength={100} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. Experience (years)" />
                </div>
                <div>
                  <label className={labelCls}>Type</label>
                  <select className={inputCls} value={type} onChange={(e) => setType(e.target.value)}>
                    <option value="text">Text</option>
                    <option value="number">Number</option>
                    <option value="date">Date</option>
                    <option value="dropdown">Dropdown</option>
                  </select>
                </div>
              </div>
              {type === "dropdown" && (
                <div>
                  <label className={labelCls}>Options (comma separated)</label>
                  <input className={inputCls} value={options} onChange={(e) => setOptions(e.target.value)} placeholder="e.g. Yes, No, Maybe" />
                </div>
              )}
              <button type="submit" disabled={busy || !label.trim()} className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-bold text-white hover:bg-indigo-700 disabled:opacity-50">
                {busy ? <Loader2 size={15} className="animate-spin" /> : <Plus size={15} />} Add column
              </button>
            </form>
          )}

          <div className="overflow-hidden rounded-xl border border-slate-200">
            <table className="min-w-full text-left text-sm">
              <thead className="bg-slate-50 text-[11px] font-bold uppercase tracking-wide text-slate-500">
                <tr><th className="w-12 px-4 py-2.5 text-center">#</th><th className="px-4 py-2.5">Column</th><th className="px-4 py-2.5">Type</th><th className="w-32 px-4 py-2.5 text-center">Action</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {columns.length === 0 && <tr><td colSpan={4} className="px-4 py-8 text-center text-slate-400">No extra column yet.</td></tr>}
                {columns.map((c, i) => (
                  <tr key={c.guid}>
                    <td className="px-4 py-2.5 text-center text-xs font-bold text-slate-400">{i + 1}</td>
                    <td className="px-4 py-2.5 font-semibold text-slate-800">
                      {editId === c.guid ? (
                        <div className="space-y-2">
                          <input autoFocus className={inputCls} value={edit.label} onChange={(e) => setEdit((p) => ({ ...p, label: e.target.value }))} />
                          {c.type === "dropdown" && <input className={inputCls} value={edit.options} onChange={(e) => setEdit((p) => ({ ...p, options: e.target.value }))} placeholder="Options, comma separated" />}
                        </div>
                      ) : (
                        <>
                          {c.label}
                          {c.type === "dropdown" && <div className="mt-0.5 text-[11px] font-normal text-slate-400">{(c.options || []).join(", ")}</div>}
                        </>
                      )}
                    </td>
                    <td className="px-4 py-2.5 capitalize text-slate-600">{c.type}</td>
                    <td className="px-4 py-2.5">
                      <div className="flex items-center justify-center gap-1">
                        {editId === c.guid ? (
                          <>
                            <button type="button" disabled={busy} onClick={() => saveEdit(c)} className="rounded-lg bg-indigo-600 px-2.5 py-1 text-xs font-bold text-white hover:bg-indigo-700">Save</button>
                            <button type="button" onClick={() => setEditId(null)} className="rounded-lg px-2 py-1 text-xs font-semibold text-slate-500 hover:bg-slate-100">Cancel</button>
                          </>
                        ) : (
                          <>
                            {canManage && <button type="button" onClick={() => { setEditId(c.guid); setEdit({ label: c.label, options: (c.options || []).join(", ") }); }} title="Rename" className="rounded-lg p-1.5 text-slate-400 hover:bg-indigo-50 hover:text-indigo-600"><Edit2 size={15} /></button>}
                            {canDelete && <button type="button" onClick={() => remove(c)} title="Delete" className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"><Trash2 size={15} /></button>}
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}

// Installer Master: the technicians who do installations. Uses the Client Master permission, so no new role setting is needed.
export default function InstallerMaster({ currentUser }) {
  const [rows, setRows] = useState([]);
  const [columns, setColumns] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [stateFilter, setStateFilter] = useState("");
  const [deptFilter, setDeptFilter] = useState("");
  const [form, setForm] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [showColumns, setShowColumns] = useState(false);
  const [details, setDetails] = useState(null); // the installer whose Department & Fees popup is open
  const [pinStatus, setPinStatus] = useState(""); // "", "looking", "notfound"

  const canManage = hasPermission(currentUser, "clientMaster") || !!currentUser?.allow_edit_clientMaster;
  const canDelete = currentUser?.role === "Admin" || !!currentUser?.allow_delete_clientMaster;

  const load = async () => {
    try {
      const res = await installerService.list();
      setRows(Array.isArray(res.data) ? res.data : []);
      setColumns(Array.isArray(res.columns) ? res.columns : []);
    } catch (err) {
      Swal.fire("Error", errMsg(err, "Could not load installers"), "error");
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { load(); }, []);

  const states = useMemo(() => uniqueSorted(rows.map((r) => r.state)), [rows]);
  const departments = useMemo(() => uniqueSorted(rows.flatMap((r) => (r.assignments || []).map((a) => a.department))), [rows]);
  const cities = useMemo(() => uniqueSorted(rows.filter((r) => !form?.state || r.state === form.state).map((r) => r.city)), [rows, form?.state]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (stateFilter && r.state !== stateFilter) return false;
      if (deptFilter && !(r.assignments || []).some((a) => a.department === deptFilter)) return false;
      if (!q) return true;
      const custom = Object.values(r.customValues || {}).map(String);
      return [r.name, r.companyName, r.city, r.state, r.phone, r.pincode, r.address, ...(r.assignments || []).map((a) => a.department), ...custom].some((v) => (v || "").toLowerCase().includes(q));
    });
  }, [rows, search, stateFilter, deptFilter]);

  const openForm = (r = null) => {
    setError("");
    setPinStatus("");
    setForm(r
      ? { guid: r.guid, state: r.state || "", city: r.city || "", name: r.name || "", companyName: r.companyName || "", address: r.address || "", phone: r.phone || "", pincode: r.pincode || "", assignments: (r.assignments?.length ? r.assignments : [{ department: "", fees: "", date: "", items: [] }]).map((a) => ({ department: a.department || "", fees: a.fees ?? "", date: a.date || "", items: (a.items || []).map((it) => ({ ...it })) })), customValues: { ...(r.customValues || {}) } }
      : { ...EMPTY, customValues: {} });
  };
  const set = (k) => (e) => setForm((p) => ({ ...p, [k]: e.target.value }));

  const setAssignment = (i, patch) => setForm((p) => ({ ...p, assignments: p.assignments.map((a, k) => (k === i ? { ...a, ...patch } : a)) }));

  // Typing a 6-digit pincode fills the state and city (both stay editable). Only a pincode the person types triggers this,
  // so opening a saved installer never changes its state or city.
  const onPincode = async (e) => {
    const pin = e.target.value.replace(/\D/g, "").slice(0, 6);
    setForm((p) => ({ ...p, pincode: pin }));
    if (pin.length !== 6) { setPinStatus(""); return; }
    setPinStatus("looking");
    try {
      const { data } = await api.get(`/pincode-lookup?pincode=${pin}`);
      if (data.city || data.state) {
        setForm((p) => (p.pincode === pin ? { ...p, state: data.state ? matchState(data.state) : p.state, city: data.city || p.city } : p));
        setPinStatus("");
      } else setPinStatus("notfound");
    } catch {
      setPinStatus("notfound");
    }
  };

  const save = async (e) => {
    e.preventDefault();
    setError("");
    if (!form.name.trim()) { setError("Name of the technician is required."); return; }
    const phone = form.phone.replace(/\D/g, "");
    if (phone && phone.length !== 10) { setError("Phone number must be 10 digits."); return; }
    const pincode = form.pincode.replace(/\D/g, "");
    if (pincode && pincode.length !== 6) { setError("Pincode must be 6 digits."); return; }
    if (form.assignments.some((a) => a.fees !== "" && (!Number.isFinite(Number(a.fees)) || Number(a.fees) < 0))) { setError("Fees must be a number, 0 or more."); return; }
    setSaving(true);
    try {
      const payload = { state: form.state, city: form.city, name: form.name, companyName: form.companyName, address: form.address, phone, pincode, assignments: form.assignments, customValues: form.customValues };
      if (form.guid) await installerService.update(form.guid, payload);
      else await installerService.add(payload);
      setForm(null);
      await load();
    } catch (err) {
      setError(errMsg(err, "Could not save"));
    } finally {
      setSaving(false);
    }
  };

  const remove = async (r) => {
    const ok = await Swal.fire({ title: "Delete installer?", text: `${r.name} will be removed from the list.`, icon: "warning", showCancelButton: true, confirmButtonColor: "#e11d48", cancelButtonColor: "#64748b", confirmButtonText: "Yes, delete" });
    if (!ok.isConfirmed) return;
    try {
      await installerService.remove(r.guid);
      Swal.fire({ toast: true, position: "top-end", icon: "success", title: "Installer deleted", showConfirmButton: false, timer: 1500 });
      load();
    } catch (err) {
      Swal.fire("Error", errMsg(err, "Failed to delete"), "error");
    }
  };

  const baseHeads = ["State", "City", "Name of technician", "Company", "Phone", "Pincode", "Address", "Department & Fees", "Status & Work"];

  return (
    <div className="flex flex-1 flex-col text-slate-900">
      <div className="flex flex-1 flex-col overflow-hidden rounded-lg border border-slate-200 bg-white shadow-sm ring-1 ring-slate-100">
        <div className="border-b border-slate-100 bg-white px-5 py-5">
          <div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
            <div>
              <h1 className="flex items-center gap-2 text-2xl font-extrabold tracking-tight text-slate-950"><HardHat size={26} className="text-indigo-600" /> Installer Master</h1>
              <p className="mt-1 text-sm font-medium text-slate-500">Technicians who do installations: where they are, how to reach them, which department they install for, and their fees.</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button onClick={() => setShowColumns(true)} className="inline-flex items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-sm font-bold text-slate-700 shadow-sm transition hover:bg-slate-50">
                <Columns3 size={18} /> Columns{columns.length ? ` (${columns.length})` : ""}
              </button>
              <button onClick={() => openForm()} disabled={!canManage} className="inline-flex items-center justify-center gap-2 rounded-lg bg-slate-950 px-4 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-slate-800 disabled:opacity-60">
                <Plus size={18} /> Add Installer
              </button>
            </div>
          </div>
        </div>

        <div className="flex flex-col gap-3 border-b border-slate-100 bg-slate-50/50 p-4 sm:flex-row sm:items-center">
          <div className="relative w-full max-w-md">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={18} />
            <input type="text" placeholder="Search name, company, city, phone, pincode, department..." value={search} onChange={(e) => setSearch(e.target.value)} className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-10 pr-4 text-sm outline-none transition focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100" />
          </div>
          <select value={stateFilter} onChange={(e) => setStateFilter(e.target.value)} className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus:border-indigo-400">
            <option value="">All states</option>
            {states.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
          <select value={deptFilter} onChange={(e) => setDeptFilter(e.target.value)} className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus:border-indigo-400">
            <option value="">All departments</option>
            {departments.map((d) => <option key={d} value={d}>{d}</option>)}
          </select>
          <span className="text-xs font-semibold text-slate-400 sm:ml-auto">{filtered.length} of {rows.length}</span>
        </div>

        {loading ? (
          <div className="flex min-h-64 flex-1 items-center justify-center"><Loader2 className="animate-spin text-indigo-600" size={32} /></div>
        ) : filtered.length === 0 ? (
          <div className="flex min-h-64 flex-1 flex-col items-center justify-center text-slate-500">
            <HardHat size={48} className="mb-4 text-slate-300" />
            <p className="text-lg font-semibold">{rows.length ? "No installer matches" : "No installers yet"}</p>
            {!rows.length && canManage && <p className="mt-1 text-sm">Click Add Installer to add the first one.</p>}
          </div>
        ) : (
          <div className="flex-1 overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200">
              <thead className="bg-slate-50">
                <tr>
                  <th className="w-12 px-4 py-3 text-left text-xs font-bold uppercase tracking-wider text-slate-500">#</th>
                  {baseHeads.map((h) => <th key={h} className="whitespace-nowrap px-4 py-3 text-left text-xs font-bold uppercase tracking-wider text-slate-500">{h}</th>)}
                  {columns.map((c) => <th key={c.guid} className="whitespace-nowrap px-4 py-3 text-left text-xs font-bold uppercase tracking-wider text-indigo-500">{c.label}</th>)}
                  <th className="w-24 px-4 py-3 text-center text-xs font-bold uppercase tracking-wider text-slate-500">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {filtered.map((r, i) => (
                  <tr key={r.guid} className="transition-colors hover:bg-slate-50/70">
                    <td className="px-4 py-3 text-xs font-bold text-slate-400">{i + 1}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-sm text-slate-700"><Multi stored={r.state} derived={r.work?.states} /></td>
                    <td className="whitespace-nowrap px-4 py-3 text-sm text-slate-700"><Multi stored={r.city} derived={r.work?.cities} icon /></td>
                    <td className="whitespace-nowrap px-4 py-3 text-sm font-bold text-slate-900">{r.name}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-sm text-slate-700">{r.companyName || "-"}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-sm text-slate-700">{r.phone ? <a href={`tel:${r.phone}`} className="inline-flex items-center gap-1 hover:text-indigo-600"><Phone size={12} className="text-slate-400" />{r.phone}</a> : "-"}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-sm text-slate-700">{r.pincode || "-"}</td>
                    <td className="max-w-xs px-4 py-3 text-sm text-slate-600"><Multi stored={r.address} derived={r.work?.addressList} clamp /></td>
                    <td className="px-4 py-3 text-sm">
                      {(r.assignments || []).length === 0 ? "-" : (
                        // one line: shown as it is; more than one: a count. Either way a click opens the full list in a popup.
                        <button type="button" onClick={() => setDetails(r)} title="Click to see everything" className="text-left">
                          {r.assignments.length === 1 ? (
                            <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-indigo-100 bg-indigo-50 py-0.5 pl-2.5 pr-2 text-xs font-bold text-indigo-700 hover:bg-indigo-100">
                              {r.assignments[0].department || "No department"}
                              <span className="text-emerald-700">{money(r.assignments[0].fees)}</span>
                              {(r.assignments[0].items || []).length > 0 && <span className="font-medium text-slate-400">· {r.assignments[0].items.length} item{r.assignments[0].items.length === 1 ? "" : "s"}</span>}
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full bg-indigo-600 px-3 py-1 text-xs font-bold text-white hover:bg-indigo-700">
                              {r.assignments.length} departments <span className="font-medium text-indigo-200">view</span>
                            </span>
                          )}
                        </button>
                      )}
                    </td>
                    <td className="px-4 py-3 text-sm">
                      <button type="button" onClick={() => setDetails(r)} title="Click to see work, addresses and state-wise details" className="text-left">
                        <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-bold hover:brightness-95 ${STATUS_STYLE[r.work?.status] || STATUS_STYLE["No jobs yet"]}`}>
                          {r.work?.status || "No jobs yet"}
                          {r.work?.total > 0 && <span className="font-medium opacity-80">&middot; {r.work.total} job{r.work.total === 1 ? "" : "s"}</span>}
                          {r.work?.addresses > 1 && <span className="font-medium opacity-80">&middot; {r.work.addresses} addresses</span>}
                        </span>
                      </button>
                    </td>
                    {columns.map((c) => <td key={c.guid} className="whitespace-nowrap px-4 py-3 text-sm text-slate-700">{cellValue(c, r.customValues?.[c.guid])}</td>)}
                    <td className="px-4 py-3">
                      <div className="flex items-center justify-center gap-1">
                        {canManage && <button onClick={() => openForm(r)} title="Edit" className="rounded-lg p-1.5 text-slate-400 hover:bg-indigo-50 hover:text-indigo-600"><Edit2 size={15} /></button>}
                        {canDelete && <button onClick={() => remove(r)} title="Delete" className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"><Trash2 size={15} /></button>}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {form && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-900/50 p-4" onClick={() => !saving && setForm(null)}>
          <form onSubmit={save} onClick={(e) => e.stopPropagation()} className="flex max-h-[94vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4">
              <h3 className="text-lg font-bold text-slate-900">{form.guid ? "Edit installer" : "Add installer"}</h3>
              <button type="button" onClick={() => setForm(null)} disabled={saving} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"><X size={18} /></button>
            </div>
            <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5">
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div className="md:col-span-2">
                  <label className={labelCls}>Name of technician <span className="text-red-500">*</span></label>
                  <input className={inputCls} value={form.name} maxLength={250} onChange={set("name")} autoFocus />
                </div>
                <div className="md:col-span-2">
                  <label className={labelCls}>Company name <span className="font-normal text-slate-400">(optional)</span></label>
                  <input className={inputCls} value={form.companyName} maxLength={250} onChange={set("companyName")} placeholder="Leave blank if the technician has no company" />
                </div>
                <div>
                  <label className={labelCls}>State</label>
                  <ComboBox value={form.state} onChange={(v) => setForm((p) => ({ ...p, state: v }))} options={uniqueSorted([...INDIAN_STATES, ...states])} placeholder="Select or type a state" addLabel="state" />
                </div>
                <div>
                  <label className={labelCls}>City</label>
                  <ComboBox value={form.city} onChange={(v) => setForm((p) => ({ ...p, city: v }))} options={cities} placeholder="Select or type a city" addLabel="city" />
                </div>
                <div>
                  <label className={labelCls}>Phone number</label>
                  <input className={inputCls} value={form.phone} inputMode="numeric" maxLength={14} onChange={set("phone")} placeholder="10 digits" />
                </div>
                <div>
                  <label className={labelCls}>Pincode</label>
                  <input className={inputCls} value={form.pincode} inputMode="numeric" maxLength={6} onChange={onPincode} placeholder="6 digits" />
                  {pinStatus === "looking" && <p className="mt-1 flex items-center gap-1 text-[11px] text-slate-400"><Loader2 size={11} className="animate-spin" /> Finding state and city...</p>}
                  {pinStatus === "notfound" && <p className="mt-1 text-[11px] text-amber-600">State and city not found for this pincode. Please fill them in.</p>}
                </div>
                <div className="md:col-span-2">
                  <label className={labelCls}>Address</label>
                  <textarea className={inputCls} rows={2} value={form.address} maxLength={1000} onChange={set("address")} />
                </div>
                <div className="md:col-span-2">
                  <div className="mb-2 flex items-center justify-between">
                    <label className="block text-xs font-semibold text-slate-600">Installation in which department &amp; fees</label>
                    <button type="button" onClick={() => setForm((p) => ({ ...p, assignments: [...p.assignments, { department: "", fees: "", date: "", items: [] }] }))} className="inline-flex items-center gap-1 rounded-lg bg-indigo-50 px-2.5 py-1 text-xs font-bold text-indigo-700 hover:bg-indigo-100"><Plus size={13} /> Add department &amp; fees</button>
                  </div>
                  <div className="space-y-2.5 rounded-xl border border-slate-200 bg-slate-50/60 p-3">
                    {form.assignments.map((a, k) => (
                      <div key={k} className="space-y-2 rounded-xl border border-slate-200 bg-white p-3">
                        <div className="grid grid-cols-1 items-start gap-2 md:grid-cols-[1fr_130px_150px_auto]">
                          <ComboBox value={a.department} onChange={(v) => setAssignment(k, { department: v })} options={departments} placeholder="Select or type a department" addLabel="department" />
                          <input className={inputCls} type="number" min="0" step="0.01" value={a.fees} onChange={(e) => setAssignment(k, { fees: e.target.value })} placeholder="Fees (₹)" />
                          <input className={inputCls} type="date" value={a.date} onChange={(e) => setAssignment(k, { date: e.target.value })} title="Since (optional)" />
                          <button type="button" disabled={form.assignments.length === 1} onClick={() => setForm((p) => ({ ...p, assignments: p.assignments.filter((_, i) => i !== k) }))} title="Remove" className="rounded-lg p-2.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-30"><Trash2 size={16} /></button>
                        </div>
                        <ItemPicker items={a.items || []} onChange={(items) => setAssignment(k, { items })} />
                      </div>
                    ))}
                    <p className="text-[11px] text-slate-400">One technician stays one entry. If the technician works in another department, or the fees change, add another line here (the date is optional and shows &quot;since&quot;).</p>
                  </div>
                </div>
              </div>

              {columns.length > 0 && (
                <div className="border-t border-slate-100 pt-4">
                  <p className="mb-3 text-xs font-bold uppercase tracking-wide text-indigo-500">More details</p>
                  <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                    {columns.map((c) => (
                      <div key={c.guid}>
                        <label className={labelCls}>{c.label}</label>
                        <CustomField col={c} value={form.customValues?.[c.guid]} onChange={(v) => setForm((p) => ({ ...p, customValues: { ...p.customValues, [c.guid]: v } }))} />
                      </div>
                    ))}
                  </div>
                </div>
              )}
              {error && <p className="rounded-lg border border-red-200 bg-red-50 p-2 text-sm text-red-700">{error}</p>}
            </div>
            <div className="flex justify-end gap-2 border-t border-slate-100 bg-slate-50/60 px-6 py-4">
              <button type="button" disabled={saving} onClick={() => setForm(null)} className="rounded-lg px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-100">Cancel</button>
              <button type="submit" disabled={saving} className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-6 py-2 text-sm font-bold text-white hover:bg-indigo-700 disabled:opacity-60">
                {saving && <Loader2 size={14} className="animate-spin" />} Save
              </button>
            </div>
          </form>
        </div>
      )}

      {details && <DetailsModal row={details} onClose={() => setDetails(null)} />}
      {showColumns && <ColumnsDrawer columns={columns} canManage={canManage} canDelete={canDelete} onClose={() => setShowColumns(false)} onChanged={load} />}
    </div>
  );
}
