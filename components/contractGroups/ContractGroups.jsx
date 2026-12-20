"use client";
import React, { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useCompany } from "@/lib/client/CompanyContext";
import Swal from "sweetalert2";
import { Layers, Plus, Loader2, Pencil, Check, X, Trash2, Columns3, Sparkles, Merge, Type, Hash, CalendarDays, ListChecks } from "lucide-react";
import { contractGroupsService, MATCH_FIELD_OPTIONS } from "@/lib/services/contractGroupsService";
import Pagination from "./Pagination";
import ExcelTools from "./ExcelTools";
import MergeGroupsModal from "./MergeGroupsModal";
import { canGroup } from "@/lib/client/groupPermissions";

const fmtINR = (n) => `₹${Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const errMsg = (err, fallback) => err?.response?.data?.message || fallback;

// Adds a column of the group list table. A Dropdown column takes its choices one by one (each becomes a chip).
const COLUMN_TYPES = [
  { key: "text", label: "Text", hint: "Any words", icon: Type },
  { key: "number", label: "Number", hint: "Amounts, counts", icon: Hash },
  { key: "date", label: "Date", hint: "Pick a date", icon: CalendarDays },
  { key: "dropdown", label: "Dropdown", hint: "Choose from a list", icon: ListChecks },
];
function AddColumnModal({ existing, onClose, onAdded }) {
  const [label, setLabel] = useState("");
  const [type, setType] = useState("text");
  const [options, setOptions] = useState([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const addOption = (raw) => {
    const parts = String(raw).split(",").map((x) => x.trim()).filter(Boolean);
    if (!parts.length) return;
    setOptions((prev) => [...prev, ...parts.filter((x, i) => !prev.some((o) => o.toLowerCase() === x.toLowerCase()) && parts.findIndex((y) => y.toLowerCase() === x.toLowerCase()) === i)]);
    setDraft("");
  };

  const submit = async () => {
    const name = label.trim();
    const finalOptions = type === "dropdown" ? [...options, ...draft.split(",").map((x) => x.trim()).filter(Boolean).filter((x) => !options.some((o) => o.toLowerCase() === x.toLowerCase()))] : [];
    if (!name) { setError("Give the column a name."); return; }
    if ((existing || []).some((c) => String(c.label).trim().toLowerCase() === name.toLowerCase())) { setError(`A column named "${name}" already exists.`); return; }
    if (type === "dropdown" && finalOptions.length === 0) { setError("Add at least one choice for the dropdown."); return; }
    setBusy(true); setError("");
    try {
      await contractGroupsService.addColumn({ label: name, type, options: finalOptions });
      onAdded();
    } catch (err) {
      setError(errMsg(err, "Failed to add the column."));
    } finally { setBusy(false); }
  };

  const field = "w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-800 outline-none placeholder:text-slate-400 focus:border-indigo-400 focus:ring-4 focus:ring-indigo-100";
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-sm" onClick={() => !busy && onClose()}>
      <div className="w-full max-w-md overflow-hidden rounded-3xl bg-white shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50/60 px-6 py-4">
          <div className="flex items-center gap-3">
            <span className="rounded-xl bg-indigo-100 p-2 text-indigo-600"><Columns3 size={18} /></span>
            <div>
              <h3 className="text-base font-black text-slate-800">Add column</h3>
              <p className="text-xs text-slate-500">A new column in the groups list. Each group gets its own value.</p>
            </div>
          </div>
          <button onClick={onClose} disabled={busy} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"><X size={18} /></button>
        </div>

        <div className="space-y-4 px-6 py-5">
          <div>
            <label className="mb-1.5 block text-[11px] font-black uppercase tracking-wide text-slate-500">Column name <span className="text-rose-500">*</span></label>
            <input autoFocus value={label} onChange={(e) => { setLabel(e.target.value); setError(""); }} onKeyDown={(e) => { if (e.key === "Enter" && type !== "dropdown") submit(); }} placeholder="e.g. Contact person" className={field} />
          </div>

          <div>
            <label className="mb-1.5 block text-[11px] font-black uppercase tracking-wide text-slate-500">Type</label>
            <div className="grid grid-cols-2 gap-2">
              {COLUMN_TYPES.map((t) => (
                <button key={t.key} type="button" onClick={() => { setType(t.key); setError(""); }}
                  className={`flex items-center gap-2.5 rounded-xl border px-3 py-2.5 text-left transition ${type === t.key ? "border-indigo-300 bg-indigo-50 ring-2 ring-indigo-100" : "border-slate-200 hover:bg-slate-50"}`}>
                  <t.icon size={16} className={type === t.key ? "text-indigo-600" : "text-slate-400"} />
                  <span><span className={`block text-sm font-bold ${type === t.key ? "text-indigo-700" : "text-slate-700"}`}>{t.label}</span><span className="block text-[11px] text-slate-400">{t.hint}</span></span>
                </button>
              ))}
            </div>
          </div>

          {type === "dropdown" && (
            <div>
              <label className="mb-1.5 block text-[11px] font-black uppercase tracking-wide text-slate-500">Choices <span className="text-rose-500">*</span></label>
              {options.length > 0 && (
                <div className="mb-2 flex flex-wrap gap-1.5">
                  {options.map((o) => (
                    <span key={o} className="inline-flex items-center gap-1 rounded-full border border-indigo-100 bg-indigo-50 px-2.5 py-1 text-xs font-bold text-indigo-700">
                      {o}<button type="button" onClick={() => setOptions((p) => p.filter((x) => x !== o))} className="text-indigo-400 hover:text-rose-500" aria-label={`Remove ${o}`}><X size={12} /></button>
                    </span>
                  ))}
                </div>
              )}
              <div className="flex gap-2">
                <input value={draft} onChange={(e) => { setDraft(e.target.value); setError(""); }} onKeyDown={(e) => { if (e.key === "Enter" || e.key === ",") { e.preventDefault(); addOption(draft); } }} placeholder="Type a choice and press Enter" className={field} />
                <button type="button" onClick={() => addOption(draft)} disabled={!draft.trim()} className="shrink-0 rounded-xl border border-indigo-200 px-3.5 text-sm font-bold text-indigo-700 hover:bg-indigo-50 disabled:opacity-40">Add</button>
              </div>
              <p className="mt-1.5 text-[11px] text-slate-400">You can also paste several separated by commas.</p>
            </div>
          )}

          {error && <p className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-bold text-rose-700">{error}</p>}
        </div>

        <div className="flex justify-end gap-3 border-t border-slate-100 px-6 py-4">
          <button type="button" onClick={onClose} disabled={busy} className="rounded-xl px-5 py-2.5 text-sm font-bold text-slate-600 hover:bg-slate-100">Cancel</button>
          <button type="button" onClick={submit} disabled={busy} className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-6 py-2.5 text-sm font-bold text-white shadow-md shadow-indigo-100 hover:bg-indigo-700 disabled:opacity-60">
            {busy ? <Loader2 size={16} className="animate-spin" /> : <Plus size={16} />} Add column
          </button>
        </div>
      </div>
    </div>
  );
}

// After a group is made: ask (never automatically) whether to add it to Client Master. "No" leaves the group exactly as saved.
async function offerClientMaster(guid, name) {
  const ask = await Swal.fire({
    title: "Add to Client Master?",
    html: `Add <b>${String(name).replace(/[<>&]/g, "")}</b> as a client in Client Master (with the contact details you entered)? Orders that use this client will also show in this group.`,
    icon: "question", showCancelButton: true, confirmButtonText: "Yes, add", cancelButtonText: "No, only the group",
  });
  if (!ask.isConfirmed) return false;
  try {
    const res = await contractGroupsService.addClient(guid);
    await Swal.fire("Added", `Client added to Client Master.${res.ordersAdded ? ` ${res.ordersAdded} order row(s) of this client were added to the group.` : ""}`, "success");
    return true;
  } catch (err) {
    Swal.fire("Error", errMsg(err, "Failed to add client."), "error");
    return false;
  }
}

const EMPTY_DETAILS = { name: "", contactName: "", contactNumber: "", altContactNumber: "", department: "" };
const detailInp = "w-full bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-sm outline-none focus:ring-2 focus:ring-indigo-200";

// A group made by hand: its name and who to contact. Same look as the other pop-ups of this page.
function NewEmptyGroupModal({ columns, canAddField, onAddField, onClose, onSave }) {
  const [v, setV] = useState({ ...EMPTY_DETAILS, customValues: {} });
  const [busy, setBusy] = useState(false);
  const set = (k, val) => setV((p) => ({ ...p, [k]: val }));
  const setCustom = (g, val) => setV((p) => ({ ...p, customValues: { ...p.customValues, [g]: val } }));
  const submit = async (e) => {
    e?.preventDefault();
    if (!v.name.trim()) return Swal.fire("Name required", "Enter a group name.", "warning");
    setBusy(true);
    try { await onSave(v); } finally { setBusy(false); }
  };
  return (
    <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm z-50 flex items-center justify-center p-4" onClick={() => !busy && onClose()}>
      <form onSubmit={submit} onClick={(e) => e.stopPropagation()} className="bg-white rounded-3xl shadow-xl w-full max-w-lg overflow-hidden flex flex-col max-h-[90vh]">
        <div className="p-5 border-b border-slate-100 flex items-start justify-between bg-slate-50/50">
          <div>
            <h2 className="text-lg font-bold text-slate-800">New empty group</h2>
            <p className="text-xs text-slate-500 mt-1">No contracts are picked yet. Open the group and search a contract by its number to add it (any firm), or use Import (Excel).</p>
          </div>
          <button type="button" onClick={onClose} className="p-2 text-slate-400 hover:bg-slate-100 rounded-full"><X size={18} /></button>
        </div>
        <div className="p-5 overflow-y-auto space-y-4">
          <label className="block text-xs font-bold text-slate-500">Group name <span className="text-rose-500">*</span>
            <input autoFocus value={v.name} onChange={(e) => set("name", e.target.value)} placeholder="e.g. Buyer name - tender" className={`${detailInp} mt-1`} />
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-xs font-bold text-slate-500">Contact person name
              <input value={v.contactName} onChange={(e) => set("contactName", e.target.value)} className={`${detailInp} mt-1`} />
            </label>
            <label className="block text-xs font-bold text-slate-500">Department
              <input value={v.department} onChange={(e) => set("department", e.target.value)} className={`${detailInp} mt-1`} />
            </label>
            <label className="block text-xs font-bold text-slate-500">Contact number
              <input value={v.contactNumber} onChange={(e) => set("contactNumber", e.target.value)} inputMode="tel" className={`${detailInp} mt-1`} />
            </label>
            <label className="block text-xs font-bold text-slate-500">Alternate number
              <input value={v.altContactNumber} onChange={(e) => set("altContactNumber", e.target.value)} inputMode="tel" className={`${detailInp} mt-1`} />
            </label>
          </div>
          {(columns.length > 0 || canAddField) && (
            <div className="border-t border-slate-100 pt-4">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-[11px] font-black uppercase tracking-wide text-slate-400">Extra fields</span>
                {canAddField && <button type="button" onClick={onAddField} className="flex items-center gap-1 rounded-lg bg-indigo-50 px-2.5 py-1 text-xs font-bold text-indigo-700 hover:bg-indigo-100"><Plus size={12} /> Add new field</button>}
              </div>
              {columns.length === 0 ? <p className="text-xs text-slate-400">No extra field yet. Use &ldquo;Add new field&rdquo; to make one (it also appears in the groups table).</p> : (
                <div className="grid gap-3 sm:grid-cols-2">
                  {columns.map((c) => (
                    <label key={c.guid} className="block text-xs font-bold text-slate-500">{c.label}
                      {c.type === "dropdown" ? (
                        <select value={v.customValues[c.guid] ?? ""} onChange={(e) => setCustom(c.guid, e.target.value)} className={`${detailInp} mt-1`}>
                          <option value="">—</option>
                          {(c.options || []).map((o) => <option key={o} value={o}>{o}</option>)}
                        </select>
                      ) : (
                        <input type={c.type === "number" ? "number" : c.type === "date" ? "date" : "text"} value={v.customValues[c.guid] ?? ""} onChange={(e) => setCustom(c.guid, e.target.value)} className={`${detailInp} mt-1`} />
                      )}
                    </label>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
        <div className="px-5 py-4 border-t border-slate-100 flex justify-end gap-3">
          <button type="button" onClick={onClose} disabled={busy} className="px-5 py-2.5 rounded-xl font-bold text-sm text-slate-600 hover:bg-slate-100">Cancel</button>
          <button type="submit" disabled={busy} className="bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white px-6 py-2.5 rounded-xl font-bold text-sm flex items-center gap-2">
            {busy ? <Loader2 className="animate-spin" size={16} /> : <Plus size={16} />} Create
          </button>
        </div>
      </form>
    </div>
  );
}

function CreateGroupModal({ onClose, onCreated }) {
  const [step, setStep] = useState(1); // 1 = pick the combinations, 2 = contact details of each group
  const [details, setDetails] = useState({}); // { [clusterIndex]: { name, contactName, contactNumber, altContactNumber, department } }
  const [fields, setFields] = useState(["buyerGstin", "department", "organisation"]);
  const [clusters, setClusters] = useState(null);
  const [selected, setSelected] = useState(new Set());
  const [includeSingle, setIncludeSingle] = useState(false); // also list contracts that have no other contract matching them: each can become a group of one
  const [finding, setFinding] = useState(false);
  const [creating, setCreating] = useState(false);
  // Contracts the person leaves out of a combination (with the reason), per combination: { [clusterIndex]: [{ guid, contractNumber, reason }] }.
  // One put back before saving is kept in `reincluded` (with its reason) so the group's history shows both steps.
  const [excluded, setExcluded] = useState({});
  const [reincluded, setReincluded] = useState({});
  const [openCl, setOpenCl] = useState({});
  const keptOf = (cl, i) => cl.contracts.filter((c) => !(excluded[i] || []).some((x) => x.guid === c.guid));

  const askReason = async (title, text) => {
    const r = await Swal.fire({ title, text, input: "text", inputPlaceholder: "Reason (required)", showCancelButton: true, confirmButtonText: "Save", inputValidator: (v) => (String(v || "").trim() ? null : "A reason is required.") });
    return r.isConfirmed ? String(r.value).trim() : null;
  };
  const excludeContract = async (i, c) => {
    const reason = await askReason(`Leave ${c.contractNumber} out of this group?`, "It will not be added when the group is created, and it will not be suggested for this group again. You can include it again below.");
    if (!reason) return;
    setExcluded((p) => ({ ...p, [i]: [...(p[i] || []), { guid: c.guid, contractNumber: c.contractNumber, reason }] }));
    setReincluded((p) => ({ ...p, [i]: (p[i] || []).filter((x) => x.guid !== c.guid) }));
  };
  const includeContract = async (i, x) => {
    const reason = await askReason(`Include ${x.contractNumber} again?`, "A reason is required for putting it back.");
    if (!reason) return;
    setExcluded((p) => ({ ...p, [i]: (p[i] || []).filter((e) => e.guid !== x.guid) }));
    setReincluded((p) => ({ ...p, [i]: [...(p[i] || []), { guid: x.guid, contractNumber: x.contractNumber, reason }] }));
  };

  const toggleField = (k) => {
    setFields((prev) => (prev.includes(k) ? prev.filter((x) => x !== k) : [...prev, k]));
    setClusters(null);
    setSelected(new Set());
    setExcluded({}); setReincluded({}); setOpenCl({});
  };

  const find = async () => {
    setFinding(true);
    try {
      const result = await contractGroupsService.suggest(fields, includeSingle);
      setClusters(result);
      setSelected(new Set());
      setExcluded({}); setReincluded({}); setOpenCl({});
    } catch (err) {
      Swal.fire("Error", errMsg(err, "Failed to find combinations."), "error");
    } finally {
      setFinding(false);
    }
  };

  const toggleCluster = (i) =>
    setSelected((prev) => {
      const next = new Set(prev);
      next.has(i) ? next.delete(i) : next.add(i);
      return next;
    });

  // Next: every picked combination gets its own contact form, filled with what the contracts already say
  const goNext = () => {
    const d = {};
    for (const i of selected) { const cl = clusters[i]; d[i] = { ...EMPTY_DETAILS, name: details[i]?.name ?? "", department: details[i]?.department ?? (cl.sample?.department || ""), ...(details[i] || {}) }; }
    setDetails(d);
    setStep(2);
  };
  const setDetail = (i, k, v) => setDetails((p) => ({ ...p, [i]: { ...p[i], [k]: v } }));

  const createSelected = async () => {
    setCreating(true);
    let made = 0;
    const createdGroups = [];
    try {
      for (const i of selected) {
        const cl = clusters[i];
        const kept = keptOf(cl, i);
        if (kept.length < 1) throw Object.assign(new Error("short"), { response: { data: { message: `"${cl.label}" has no contract left after leaving some out.` } } });
        const dt = details[i] || {};
        const res = await contractGroupsService.create({
          name: dt.name, contactName: dt.contactName, contactNumber: dt.contactNumber, altContactNumber: dt.altContactNumber, department: dt.department,
          matchFields: fields, matchValues: cl.matchValues, contractGuids: kept.map((c) => c.guid),
          excluded: (excluded[i] || []).map((x) => ({ guid: x.guid, reason: x.reason })), reincluded: (reincluded[i] || []).map((x) => ({ guid: x.guid, reason: x.reason })),
        });
        made += 1;
        createdGroups.push({ guid: res.guid, name: dt.name || cl.label });
      }
      await Swal.fire("Created", `${made} group${made > 1 ? "s" : ""} created.`, "success");
      for (const g of createdGroups) await offerClientMaster(g.guid, g.name);
      onCreated();
    } catch (err) {
      Swal.fire("Error", errMsg(err, "Failed to create group."), "error");
      if (made > 0) onCreated();
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm z-50 flex items-center justify-center p-4">
      <div className="bg-white rounded-3xl shadow-xl w-full max-w-3xl overflow-hidden flex flex-col max-h-[90vh]">
        <div className="p-6 border-b border-slate-100 flex items-center justify-between bg-slate-50/50">
          <div>
            <h2 className="text-xl font-bold text-slate-800">Create Groups</h2>
            <p className="text-sm text-slate-500 mt-1">Contracts that share the same value in every chosen field are grouped together.</p>
          </div>
          <button onClick={onClose} className="p-2 text-slate-400 hover:bg-slate-100 rounded-full"><X size={20} /></button>
        </div>

        <div className="p-6 overflow-y-auto flex-1 space-y-5">
          {step === 2 && (
            <div className="space-y-4">
              <p className="text-sm text-slate-500">Who should be contacted for each group? You can leave any of these empty.</p>
              {[...selected].map((i) => (
                <div key={i} className="rounded-2xl border border-slate-200 p-4">
                  <div className="mb-3 text-sm font-black text-slate-800">{clusters[i].label} <span className="text-xs font-bold text-indigo-600">({keptOf(clusters[i], i).length} contracts)</span></div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="block text-xs font-bold text-slate-500 sm:col-span-2">Group name (optional, the buyer name is used if empty)
                      <input value={details[i]?.name || ""} onChange={(e) => setDetail(i, "name", e.target.value)} className={`${detailInp} mt-1`} />
                    </label>
                    <label className="block text-xs font-bold text-slate-500">Contact person name
                      <input value={details[i]?.contactName || ""} onChange={(e) => setDetail(i, "contactName", e.target.value)} className={`${detailInp} mt-1`} />
                    </label>
                    <label className="block text-xs font-bold text-slate-500">Department
                      <input value={details[i]?.department || ""} onChange={(e) => setDetail(i, "department", e.target.value)} className={`${detailInp} mt-1`} />
                    </label>
                    <label className="block text-xs font-bold text-slate-500">Contact number
                      <input value={details[i]?.contactNumber || ""} onChange={(e) => setDetail(i, "contactNumber", e.target.value)} inputMode="tel" className={`${detailInp} mt-1`} />
                    </label>
                    <label className="block text-xs font-bold text-slate-500">Alternate number
                      <input value={details[i]?.altContactNumber || ""} onChange={(e) => setDetail(i, "altContactNumber", e.target.value)} inputMode="tel" className={`${detailInp} mt-1`} />
                    </label>
                  </div>
                </div>
              ))}
            </div>
          )}
          <div className={step === 1 ? "space-y-5" : "hidden"}>
          <div>
            <div className="text-xs font-bold text-slate-500 uppercase tracking-wide mb-2">Match on (combination)</div>
            <div className="flex flex-wrap gap-2">
              {MATCH_FIELD_OPTIONS.map((f) => (
                <label key={f.key} className={`cursor-pointer text-sm font-semibold px-3.5 py-2 rounded-xl border transition-colors ${fields.includes(f.key) ? "bg-indigo-50 border-indigo-300 text-indigo-700" : "bg-white border-slate-200 text-slate-500 hover:bg-slate-50"}`}>
                  <input type="checkbox" className="hidden" checked={fields.includes(f.key)} onChange={() => toggleField(f.key)} /> {f.label}
                </label>
              ))}
            </div>
            <label className="mt-3 flex items-center gap-2 text-xs font-semibold text-slate-600 cursor-pointer">
              <input type="checkbox" className="w-4 h-4" checked={includeSingle} onChange={(e) => { setIncludeSingle(e.target.checked); setClusters(null); setSelected(new Set()); setExcluded({}); setReincluded({}); setOpenCl({}); }} />
              Also show single contracts (no other contract matches) so a group can be made from one contract
            </label>
            <button onClick={find} disabled={finding || fields.length === 0} className="mt-4 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white px-5 py-2.5 rounded-xl font-bold text-sm flex items-center gap-2">
              {finding ? <Loader2 className="animate-spin" size={16} /> : <Sparkles size={16} />} Find combinations
            </button>
          </div>

          {clusters && (
            clusters.length === 0 ? (
              <div className="text-center text-sm text-slate-400 py-8 border border-dashed border-slate-200 rounded-2xl">{includeSingle ? "No ungrouped contract found." : "No combination with 2 or more ungrouped contracts found. Tick \u201cAlso show single contracts\u201d to make a group from one contract."}</div>
            ) : (
              <div className="space-y-2">
                <div className="text-xs font-bold text-slate-500 uppercase tracking-wide">{clusters.length} combination{clusters.length > 1 ? "s" : ""} found</div>
                {clusters.map((cl, i) => (
                  <div key={i} className={`rounded-2xl border transition-colors ${selected.has(i) ? "border-indigo-300 bg-indigo-50/50" : "border-slate-200"}`}>
                  <label className="flex items-start gap-3 p-3.5 cursor-pointer">
                    <input type="checkbox" className="mt-1 w-4 h-4" checked={selected.has(i)} onChange={() => toggleCluster(i)} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-black text-slate-800 truncate">{cl.label}</span>
                        <span className="text-[11px] font-bold text-indigo-600 bg-indigo-50 border border-indigo-100 rounded-full px-2 py-0.5 shrink-0">{keptOf(cl, i).length} contracts{(excluded[i] || []).length ? ` (${(excluded[i] || []).length} left out)` : ""}</span>
                      </div>
                      <div className="text-[11px] text-slate-400 mt-1 break-words">
                        {MATCH_FIELD_OPTIONS.filter((f) => cl.sample[f.key]).map((f) => `${f.label}: ${cl.sample[f.key]}`).join("  ·  ")}
                      </div>
                    </div>
                  </label>
                  <div className="px-3.5 pb-3 -mt-1">
                    <button type="button" onClick={() => setOpenCl((p) => ({ ...p, [i]: !p[i] }))} className="text-[11px] font-bold text-indigo-600 hover:underline">{openCl[i] ? "Hide contracts" : "See contracts / leave some out"}</button>
                    {openCl[i] && (
                      <ul className="mt-2 space-y-1">
                        {keptOf(cl, i).map((c) => (
                          <li key={c.guid} className="flex items-center justify-between gap-2 rounded-lg bg-white px-3 py-1.5 text-xs border border-slate-100">
                            <span className="min-w-0 truncate"><b className="text-slate-800">{c.contractNumber}</b>{c.generatedDate ? <span className="text-slate-400"> &middot; {String(c.generatedDate).slice(0, 10)}</span> : null}</span>
                            <button type="button" onClick={() => excludeContract(i, c)} className="shrink-0 rounded-md border border-rose-200 px-2 py-0.5 text-[11px] font-bold text-rose-600 hover:bg-rose-50">Leave out</button>
                          </li>
                        ))}
                      </ul>
                    )}
                    {(excluded[i] || []).length > 0 && (
                      <div className="mt-2 rounded-xl border border-amber-200 bg-amber-50 p-2.5">
                        <p className="text-[11px] font-black uppercase tracking-wide text-amber-800">You left out {(excluded[i] || []).length} contract{(excluded[i] || []).length > 1 ? "s" : ""}</p>
                        <ul className="mt-1.5 space-y-1">
                          {(excluded[i] || []).map((x) => (
                            <li key={x.guid} className="flex flex-wrap items-center justify-between gap-2 text-xs">
                              <span className="min-w-0"><b className="text-amber-900">{x.contractNumber}</b> <span className="text-amber-800/80">&mdash; {x.reason}</span></span>
                              <button type="button" onClick={() => includeContract(i, x)} className="shrink-0 rounded-md border border-emerald-300 bg-white px-2 py-0.5 text-[11px] font-bold text-emerald-700 hover:bg-emerald-50">Include again</button>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {keptOf(cl, i).length < 1 && <p className="mt-1.5 text-[11px] font-bold text-rose-600">No contract left: this combination cannot become a group.</p>}
                  </div>
                  </div>
                ))}
              </div>
            )
          )}
          </div>
        </div>

        <div className="px-6 py-4 border-t border-slate-100 flex justify-end gap-3">
          <button onClick={onClose} className="px-5 py-2.5 rounded-xl font-bold text-sm text-slate-600 hover:bg-slate-100">Cancel</button>
          {step === 2 && <button onClick={() => setStep(1)} disabled={creating} className="px-5 py-2.5 rounded-xl font-bold text-sm text-slate-600 border border-slate-200 hover:bg-slate-50">Back</button>}
          {step === 1 ? (
            <button onClick={goNext} disabled={selected.size === 0 || [...selected].some((i) => keptOf(clusters[i], i).length < 1)} className="bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white px-6 py-2.5 rounded-xl font-bold text-sm flex items-center gap-2">
              Next{selected.size > 1 ? ` (${selected.size} groups)` : ""}
            </button>
          ) : (
            <button onClick={createSelected} disabled={creating || selected.size === 0} className="bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white px-6 py-2.5 rounded-xl font-bold text-sm flex items-center gap-2">
              {creating ? <Loader2 className="animate-spin" size={16} /> : <Plus size={16} />} Create {selected.size || ""} group{selected.size > 1 ? "s" : ""}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export default function ContractGroups() {
  const router = useRouter();
  const { availableCompanies } = useCompany();
  const [viewCompany, setViewCompany] = useState(""); // "" = the company you are working in, "all", or a company guid
  const [canViewOthersApi, setCanViewOthersApi] = useState(false);
  // Shown once the server confirms multi-company access, or straight away for anyone with several companies
  // (so a failed/slow first load never hides it).
  const canViewOthers = canViewOthersApi || (availableCompanies || []).length > 1;
  const [groups, setGroups] = useState([]);
  const [columns, setColumns] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [showCreate, setShowCreate] = useState(false);
  const [showAddColumn, setShowAddColumn] = useState(false);
  const [showMerge, setShowMerge] = useState(false);
  const [editingGuid, setEditingGuid] = useState(null);
  const [draft, setDraft] = useState({ name: "", customValues: {}, contactName: "", contactNumber: "", altContactNumber: "", department: "" });
  const [saving, setSaving] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  // a group made by hand: only a name; its lines are typed in or imported from Excel on the group's page
  const [showEmpty, setShowEmpty] = useState(false);
  const createEmpty = () => setShowEmpty(true);
  const saveEmpty = async (v) => {
    try {
      const res = await contractGroupsService.create({ empty: true, name: v.name, contactName: v.contactName, department: v.department, contactNumber: v.contactNumber, altContactNumber: v.altContactNumber, customValues: v.customValues });
      setShowEmpty(false);
      await load();
      await offerClientMaster(res.guid, v.name);
      router.push(`/contracts/groups/${res.guid}`);
    } catch (err) { Swal.fire("Error", errMsg(err, "Failed to create the group."), "error"); }
  };

  const load = useCallback(async () => {
    try {
      const data = await contractGroupsService.list(viewCompany);
      setCanViewOthersApi(!!data.canViewOtherCompanies);
      setGroups(data.groups);
      setColumns(data.columns);
      setError("");
    } catch (err) {
      setError(errMsg(err, "Failed to load groups."));
    } finally {
      setLoading(false);
    }
  }, [viewCompany]);

  useEffect(() => { load(); }, [load]);

  const startEdit = (g) => {
    setEditingGuid(g.guid);
    setDraft({ name: g.name, customValues: { ...g.customValues }, contactName: g.contactName || "", contactNumber: g.contactNumber || "", altContactNumber: g.altContactNumber || "", department: g.department || "" });
  };

  const saveEdit = async (g) => {
    const name = draft.name.trim();
    if (!name) return Swal.fire("Name required", "Please give the group a name.", "warning");
    setSaving(true);
    try {
      await contractGroupsService.update(g.guid, { name, customValues: draft.customValues, contactName: draft.contactName, contactNumber: draft.contactNumber, altContactNumber: draft.altContactNumber, department: draft.department });
      setEditingGuid(null);
      await load();

      // A new/changed name on a group that isn't a Client Master client yet —
      // ask first; the client is only ever created on an explicit "Yes".
      if (!g.clientGuid) { await offerClientMaster(g.guid, name); await load(); }
    } catch (err) {
      Swal.fire("Error", errMsg(err, "Failed to save."), "error");
    } finally {
      setSaving(false);
    }
  };

  const deleteGroup = async (g) => {
    const ok = await Swal.fire({ title: "Delete group?", text: `"${g.name}" will be removed. Contracts and orders are not affected.`, icon: "warning", showCancelButton: true, confirmButtonText: "Delete" });
    if (!ok.isConfirmed) return;
    try { await contractGroupsService.remove(g.guid); await load(); } catch (err) { Swal.fire("Error", errMsg(err, "Failed to delete."), "error"); }
  };

  const addColumn = () => setShowAddColumn(true);

  const deleteColumn = async (col) => {
    const ok = await Swal.fire({ title: `Remove "${col.label}" column?`, icon: "warning", showCancelButton: true, confirmButtonText: "Remove" });
    if (!ok.isConfirmed) return;
    try { await contractGroupsService.deleteColumn(col.guid); await load(); } catch (err) { Swal.fire("Error", errMsg(err, "Failed to remove column."), "error"); }
  };

  const maxPage = Math.max(1, Math.ceil(groups.length / pageSize));
  const currentPage = Math.min(page, maxPage);
  const pagedGroups = groups.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  const renderCustomInput = (col) => {
    const v = draft.customValues[col.guid] ?? "";
    const set = (val) => setDraft((d) => ({ ...d, customValues: { ...d.customValues, [col.guid]: val } }));
    const cls = "w-full min-w-[110px] bg-white border border-slate-200 rounded-lg px-2 py-1.5 text-xs outline-none focus:ring-2 focus:ring-indigo-100";
    if (col.type === "dropdown") {
      return (
        <select value={v} onChange={(e) => set(e.target.value)} className={cls}>
          <option value="">—</option>
          {(col.options || []).map((o) => <option key={o} value={o}>{o}</option>)}
        </select>
      );
    }
    return <input type={col.type === "number" ? "number" : col.type === "date" ? "date" : "text"} value={v} onChange={(e) => set(e.target.value)} className={cls} />;
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <div className="bg-gradient-to-br from-indigo-500 to-purple-600 p-3.5 rounded-2xl shadow-md shadow-indigo-100 text-white"><Layers size={24} /></div>
          <div>
            <h2 className="text-2xl font-black text-slate-800 tracking-tight">Contract Groups</h2>
            <p className="text-slate-500 font-medium text-sm mt-0.5">Group contracts of the same buyer and track margin &amp; commission.</p>
          </div>
        </div>
        <div className="flex gap-2 flex-wrap items-center">
          {canGroup("allow_group_edit") && <button onClick={addColumn} className="bg-white border border-slate-200 hover:bg-slate-50 text-slate-600 px-4 py-2.5 rounded-xl font-bold text-sm flex items-center gap-2"><Columns3 size={16} /> Add column</button>}
          {canViewOthersApi && canGroup("allow_group_merge") && <button onClick={() => setShowMerge(true)} className="bg-white border border-slate-200 hover:bg-slate-50 text-slate-600 px-4 py-2.5 rounded-xl font-bold text-sm flex items-center gap-2"><Merge size={16} /> Merge same-buyer groups</button>}
          {canGroup("allow_group_create") && <button onClick={() => setShowCreate(true)} className="bg-indigo-600 hover:bg-indigo-700 text-white px-5 py-2.5 rounded-xl font-bold text-sm flex items-center gap-2 shadow-md shadow-indigo-100"><Plus size={16} /> Create group</button>}
          {canGroup("allow_group_create") && <button onClick={createEmpty} className="bg-white border border-indigo-200 hover:bg-indigo-50 text-indigo-700 px-4 py-2.5 rounded-xl font-bold text-sm flex items-center gap-2" title="Make a group by hand (no combination); fill it later by typing lines or importing an Excel file into it"><Plus size={16} /> Empty group</button>}
        </div>
      </div>

      {/* Company filter — always on screen. Others' groups can be viewed by anyone with multi-company access. */}
      <div className="flex flex-wrap items-center gap-3 bg-white border border-slate-200 rounded-2xl px-4 py-3 shadow-sm">
        <span className="text-xs font-black uppercase tracking-wide text-slate-500">Company</span>
        <select
          value={viewCompany}
          disabled={!canViewOthers}
          onChange={(e) => { setViewCompany(e.target.value); setPage(1); setLoading(true); }}
          title={canViewOthers ? "Which company's groups to show" : "You only have access to your own company"}
          className="border border-slate-200 bg-slate-50 px-3 py-2 rounded-xl text-sm font-semibold text-slate-700 outline-none focus:ring-2 focus:ring-indigo-200 min-w-[260px] disabled:opacity-60"
        >
          <option value="">Groups with this company (current)</option>
          {canViewOthers && <option value="all">All companies</option>}
          {canViewOthers && (availableCompanies || []).map((c) => <option key={c.guid} value={c.guid}>{c.name}</option>)}
        </select>
        <div className="ml-auto">
          <ExcelTools
            exportPath="/contract-groups/export"
            exportQuery={viewCompany ? `?companyGuid=${encodeURIComponent(viewCompany)}` : ""}
            templatePath="/contract-groups/template"
            importPath="/contract-groups/import"
            onImported={load}
            canExport={canGroup("allow_group_export")} canImport={canGroup("allow_group_create")}
          />
        </div>
        <span className="text-xs text-slate-400 w-full">
          {viewCompany === "all" ? "Showing every group. A group holds the same buyer's contracts from all companies." : viewCompany ? "Showing the groups that include this company's contracts." : "Showing the groups that include the company selected in the top bar."}
        </span>
      </div>

      {error && <div className="text-sm font-bold text-rose-600 bg-rose-50 border border-rose-100 rounded-xl px-4 py-3">{error}</div>}

      <div className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-black text-slate-500 uppercase tracking-wider">
              <th className="p-3 w-12">#</th>
              <th className="p-3 w-20">Edit</th>
              <th className="p-3">Group name</th>
              {canViewOthers && <th className="p-3">Company</th>}
              <th className="p-3">Contact person</th>
              <th className="p-3">Contact no.</th>
              <th className="p-3">Alt. no.</th>
              <th className="p-3">Department</th>
              <th className="p-3 text-center">No. of contracts</th>
              <th className="p-3 text-center">Total order value</th>
              <th className="p-3 text-center">Pending dispatch</th>
              {columns.map((c) => (
                <th key={c.guid} className="p-3">
                  <span className="inline-flex items-center gap-1">{c.label}
                    {canGroup("allow_group_edit") && <button onClick={() => deleteColumn(c)} title="Remove column" className="text-slate-300 hover:text-rose-500"><X size={12} /></button>}
                  </span>
                </th>
              ))}
              <th className="p-3 w-24"></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading ? (
              <tr><td colSpan={11 + columns.length + (canViewOthers ? 1 : 0)} className="p-12 text-center"><Loader2 className="animate-spin text-indigo-600 inline" size={22} /></td></tr>
            ) : groups.length === 0 ? (
              <tr><td colSpan={11 + columns.length + (canViewOthers ? 1 : 0)} className="p-12 text-center text-slate-400 text-sm">No groups yet. Click “Create group” to find contracts of the same buyer.</td></tr>
            ) : pagedGroups.map((g, gi) => {
              const editing = editingGuid === g.guid;
              return (
                <tr
                  key={g.guid}
                  onClick={() => { if (!editing) router.push(`/contracts/groups/${g.guid}`); }}
                  className={`hover:bg-indigo-50/40 ${editing ? "" : "cursor-pointer"}`}
                >
                  <td className="p-3 text-xs font-bold text-slate-400">{(currentPage - 1) * pageSize + gi + 1}</td>
                  <td className="p-3" onClick={(e) => e.stopPropagation()}>
                    {editing ? (
                      <div className="flex gap-1">
                        <button onClick={() => saveEdit(g)} disabled={saving} className="p-1.5 text-emerald-600 hover:bg-emerald-50 rounded-lg" title="Save">{saving ? <Loader2 size={15} className="animate-spin" /> : <Check size={15} />}</button>
                        <button onClick={() => setEditingGuid(null)} className="p-1.5 text-slate-400 hover:bg-slate-100 rounded-lg" title="Cancel"><X size={15} /></button>
                      </div>
                    ) : (
                      canGroup("allow_group_edit") ? <button onClick={() => startEdit(g)} className="p-1.5 text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 rounded-lg" title="Edit"><Pencil size={15} /></button> : null
                    )}
                  </td>
                  <td className="p-3">
                    {editing ? (
                      <input value={draft.name} onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))} placeholder="Group name" className="w-full min-w-[200px] bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-sm font-semibold outline-none focus:ring-2 focus:ring-indigo-100" autoFocus />
                    ) : (
                      <button type="button" className="text-left font-bold text-slate-800 hover:text-indigo-600">
                        {g.name}
                        {g.clientGuid && <span className="ml-2 text-[10px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-100 rounded-full px-1.5 py-0.5">Client</span>}
                      </button>
                    )}
                  </td>
                  {canViewOthers && <td className="p-3 text-xs font-semibold text-slate-500 whitespace-nowrap">{g.companyName}</td>}
                  {[["contactName", "Name"], ["contactNumber", "Number"], ["altContactNumber", "Alt. number"], ["department", "Department"]].map(([k, ph]) => (
                    <td key={k} className="p-3 text-xs" onClick={editing ? (e) => e.stopPropagation() : undefined}>
                      {editing ? <input value={draft[k] || ""} onChange={(e) => setDraft((d) => ({ ...d, [k]: e.target.value }))} placeholder={ph} className="w-full min-w-[120px] bg-white border border-slate-200 rounded-lg px-2 py-1.5 text-sm outline-none focus:ring-2 focus:ring-indigo-200" /> : (g[k] || <span className="text-slate-300">—</span>)}
                    </td>
                  ))}
                  <td className="p-3 text-center font-bold">{g.contractCount}</td>
                  <td className="p-3 text-center font-bold text-emerald-700">{fmtINR(g.totalOrderValue)}</td>
                  <td className="p-3 text-center font-bold text-amber-700">{g.pendingDispatch}</td>
                  {columns.map((c) => (
                    <td key={c.guid} className="p-3 text-xs">{editing ? renderCustomInput(c) : (g.customValues[c.guid] || <span className="text-slate-300">—</span>)}</td>
                  ))}
                  <td className="p-3" onClick={(e) => e.stopPropagation()}>
                    <div className="flex items-center justify-end">
                      {canGroup("allow_group_delete") && !g.hasPaid && <button onClick={() => deleteGroup(g)} className="p-1.5 text-slate-300 hover:text-rose-600 hover:bg-rose-50 rounded-lg" title="Delete group"><Trash2 size={15} /></button>}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {!loading && groups.length > 0 && (
          <Pagination total={groups.length} page={currentPage} pageSize={pageSize} onPage={setPage} onPageSize={(n) => { setPageSize(n); setPage(1); }} />
        )}
      </div>

      {showMerge && <MergeGroupsModal onClose={() => setShowMerge(false)} onMerged={load} />}
      {showEmpty && <NewEmptyGroupModal columns={columns} canAddField={canGroup("allow_group_edit")} onAddField={addColumn} onClose={() => setShowEmpty(false)} onSave={saveEmpty} />}
      {showAddColumn && <AddColumnModal existing={columns} onClose={() => setShowAddColumn(false)} onAdded={() => { setShowAddColumn(false); load(); }} />}
      {showCreate && <CreateGroupModal onClose={() => setShowCreate(false)} onCreated={() => { setShowCreate(false); load(); }} />}
    </div>
  );
}
