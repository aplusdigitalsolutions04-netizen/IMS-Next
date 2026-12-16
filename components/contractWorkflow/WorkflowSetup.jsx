"use client";
import React, { useEffect, useState } from "react";
import Swal from "sweetalert2";
import { Workflow, Plus, Trash2, ArrowUp, ArrowDown, Loader2, Save, Check, Lock, ChevronDown, UserCheck, CalendarOff, ClipboardCheck, PhoneCall, Users, Clock } from "lucide-react";
import { contractWorkflowService } from "@/lib/services/contractWorkflowService";
import OrderStagesSetup from "@/components/contractWorkflow/OrderStagesSetup";

// Every button of a stage, in the order they appear on the Contract Workflow board. "confirm" is always on.
const EMPLOYEE_BUTTONS = [
  ["confirm", "Confirm stage"],
  ["reject", "Reject"],
  ["email", "Send Email"],
  ["courier", "Send by Courier"],
  ["followup", "Log follow-up"],
];
const ADMIN_BUTTONS = [
  ["reassign", "Reassign"],
  ["extend", "Extend deadline"],
  ["hold", "Hold"],
  ["skip", "Skip stage"],
  ["sendback", "Send back a stage"],
  ["cancel", "Cancel workflow"],
];
const SWITCHABLE = [...EMPLOYEE_BUTTONS, ...ADMIN_BUTTONS].map(([k]) => k).filter((k) => k !== "confirm");

// "What this stage does" comes from the stage kinds below (the admin can rename, change, delete and add kinds). A kind says
// when its stage is finished. These are the things the system can tell about an order.
const FINISH_OPTIONS = [
  ["manual", "A person presses Confirm"],
  ["orderChoice", "A person chooses: make the draft order, or confirm it"],
  ["draftExists", "The draft order exists"],
  ["orderConfirmed", "The order is confirmed in Order Processing"],
  ["billingDone", "Billing sends the order for packing"],
  ["dispatchDone", "The order is dispatched"],
  ["orderStatus", "The order reaches a status I choose"],
  ["logisticsStatus", "The order's logistics status reaches one I choose"],
];
const FINISH_HINT = {
  manual: "The employee presses Confirm.",
  orderChoice: "On the board the employee chooses: make the draft order (the stage is done), or confirm it (the usual Confirm Draft popup opens, where they can also send it straight to Billing). The stage is done when the order is confirmed.",
  draftExists: "The draft order is made from the contract by itself; the stage finishes when it exists.",
  orderConfirmed: "The employee opens the draft order in Order Processing and confirms it with serial numbers. The stage finishes by itself when it is confirmed.",
  billingDone: "Finishes by itself when Billing sends the order for packing.",
  dispatchDone: "Finishes by itself when the order is dispatched.",
  orderStatus: "Finishes by itself when the order's status becomes one of the chosen ones.",
  logisticsStatus: "Finishes by itself when the order's logistics status becomes one of the chosen ones.",
};
const blankStage = (name = "", maxDays = 2, stageType = "normal", afterConfirm = "") => ({ guid: "", name, assigneeGuid: "", assignees: [], backupGuid: "", maxDays, isActive: true, allowedActions: [...SWITCHABLE], stageType, afterConfirm, reminderMail: false, requireDocument: false, customButtons: [] });
// the whole path of a contract, from upload to dispatch
const standardFlow = (kinds = []) => [
  blankStage("Contract confirmation", 2),
  blankStage("Client confirmation", 7),
  blankStage("Draft or confirm order", 2, kinds.some((k) => k.key === "order") ? "order" : "confirm"),
  blankStage("Billing", 1, "billing"),
  blankStage("Dispatch", 3, "dispatch"),
];
const errMsg = (err, fallback) => err?.response?.data?.message || err?.message || fallback;
const fieldCls = "w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-800 outline-none transition placeholder:text-slate-400 hover:border-slate-300 focus:border-indigo-400 focus:ring-4 focus:ring-indigo-100";
const labelCls = "mb-1.5 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-500";

function ButtonChip({ label, on, locked, onToggle }) {
  if (locked) {
    return <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-100 px-3 py-1.5 text-xs font-bold text-slate-500" title="Always on"><Lock size={11} /> {label}</span>;
  }
  return (
    <button type="button" onClick={onToggle}
      className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-bold transition ${on ? "border-indigo-600 bg-indigo-600 text-white shadow-sm hover:bg-indigo-700" : "border-slate-200 bg-white text-slate-400 line-through hover:border-slate-300 hover:text-slate-500"}`}>
      {on ? <Check size={12} /> : null} {label}
    </button>
  );
}

function Section({ icon: Icon, title, hint, children, tone = "indigo" }) {
  const tones = { indigo: "bg-indigo-50 text-indigo-600", amber: "bg-amber-50 text-amber-600", emerald: "bg-emerald-50 text-emerald-600", violet: "bg-violet-50 text-violet-600" };
  return (
    <section className="flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div className="flex items-start gap-3 border-b border-slate-100 px-5 py-4">
        <div className={`mt-0.5 rounded-xl p-2.5 ${tones[tone] || tones.indigo}`}><Icon size={18} /></div>
        <div className="min-w-0">
          <h2 className="text-base font-bold text-slate-900">{title}</h2>
          {hint && <p className="mt-0.5 text-xs leading-relaxed text-slate-500">{hint}</p>}
        </div>
      </div>
      <div className="flex-1 space-y-4 px-5 py-4">{children}</div>
    </section>
  );
}

// The categories an employee looks after, chosen from a searchable list (Item Master has many, with long names). Several employees may have
// the same category: the list shows who else has it. Quick actions: all, none, "the rest" (not given to the other employees of the stage),
// and "same as" another employee of the stage.
function CategoryPicker({ all, selected, others, onChange }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const shown = all.filter((c) => c.toLowerCase().includes(q.trim().toLowerCase()));
  const givenElsewhere = new Set(others.flatMap((o) => o.categories));
  const rest = all.filter((c) => !givenElsewhere.has(c));
  const toggle = (c) => onChange(selected.includes(c) ? selected.filter((x) => x !== c) : [...selected, c]);
  const withOthers = (c) => others.filter((o) => o.categories.includes(c)).map((o) => o.name);
  const quick = "rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-bold text-slate-600 hover:border-indigo-300 hover:text-indigo-700";
  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => setOpen((v) => !v)} className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-bold text-indigo-700 hover:bg-indigo-100">
          <ChevronDown size={13} className={`transition-transform ${open ? "rotate-180" : ""}`} />
          {selected.length === 0 ? "Choose categories (any category now)" : `${selected.length} of ${all.length} categories chosen`}
        </button>
        {selected.length > 0 && !open && (
          <span className="flex flex-wrap items-center gap-1">
            {selected.slice(0, 4).map((c) => <span key={c} className="max-w-[16rem] truncate rounded-full bg-indigo-600 px-2 py-0.5 text-[10px] font-bold text-white" title={c}>{c}</span>)}
            {selected.length > 4 && <span className="text-[11px] font-bold text-slate-400">+{selected.length - 4} more</span>}
          </span>
        )}
      </div>

      {open && (
        <div className="mt-2 rounded-xl border border-slate-200 bg-slate-50/70 p-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search a category..." className="min-w-[10rem] flex-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs outline-none focus:border-indigo-400" />
            <button type="button" className={quick} onClick={() => onChange([...all])}>Select all</button>
            <button type="button" className={quick} onClick={() => onChange([])}>Clear</button>
            {others.length > 0 && (
              <button type="button" className={quick} title="Every category that none of the other employees of this stage has" onClick={() => onChange(rest)}>Select the rest ({rest.length})</button>
            )}
            {others.length > 0 && (
              <select value="" onChange={(e) => { const o = others.find((x) => x.id === e.target.value); if (o) onChange([...o.categories]); }} className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-[11px] font-bold text-slate-600 outline-none">
                <option value="">Same as...</option>
                {others.map((o) => <option key={o.id} value={o.id}>{o.name} ({o.categories.length})</option>)}
              </select>
            )}
          </div>
          <div className="mt-2 grid max-h-72 grid-cols-1 gap-1 overflow-y-auto pr-1 sm:grid-cols-2">
            {shown.length === 0 && <p className="col-span-2 py-3 text-center text-xs text-slate-400">No category matches &ldquo;{q}&rdquo;.</p>}
            {shown.map((c) => {
              const on = selected.includes(c);
              const who = withOthers(c);
              return (
                <label key={c} className={`flex cursor-pointer items-start gap-2 rounded-lg border px-2.5 py-1.5 text-xs ${on ? "border-indigo-300 bg-indigo-50" : "border-slate-200 bg-white hover:border-indigo-200"}`}>
                  <input type="checkbox" checked={on} onChange={() => toggle(c)} className="mt-0.5 h-3.5 w-3.5 accent-indigo-600" />
                  <span className="min-w-0">
                    <span className="block break-words font-semibold text-slate-700">{c}</span>
                    {who.length > 0 && <span className="block text-[10px] font-bold text-amber-600">also: {who.join(", ")}</span>}
                  </span>
                </label>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

function Toggle({ checked, onChange, label }) {
  return (
    <label className="flex cursor-pointer select-none items-center gap-2 text-xs font-semibold text-slate-600">
      <button type="button" role="switch" aria-checked={checked} onClick={() => onChange(!checked)}
        className={`relative h-5 w-9 rounded-full transition ${checked ? "bg-emerald-500" : "bg-slate-300"}`}>
        <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all ${checked ? "left-[18px]" : "left-0.5"}`} />
      </button>
      {label}
    </label>
  );
}


export default function WorkflowSetup() {
  const [stages, setStages] = useState([]);
  const [employees, setEmployees] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [denied, setDenied] = useState("");
  const [dirty, setDirty] = useState(false);
  const [orderTaskAssignee, setOrderTaskAssignee] = useState("");
  const [backupAfterLateDays, setBackupAfterLateDays] = useState(1);
  const [leaves, setLeaves] = useState([]);
  const [buttons, setButtons] = useState([]); // custom buttons: [{ guid, name, kind: "note" | "complete" }]
  const [categories, setCategories] = useState([]); // Item Master categories an employee can be given
  const [kinds, setKinds] = useState([]); // stage kinds: [{ key, name, finishWhen, finishValue, startAction }]
  const [orderStatuses, setOrderStatuses] = useState([]);
  const [logisticsStatuses, setLogisticsStatuses] = useState([]);
  const [methods, setMethods] = useState([]); // client confirmation methods (Call, Mail, ...)
  const [openStages, setOpenStages] = useState({}); // stage index -> the card is open for editing
  const [openButtons, setOpenButtons] = useState({}); // stage index -> buttons panel expanded

  const applyConfig = (r) => {
    setOrderTaskAssignee(r.orderTaskAssigneeGuid || "");
    setBackupAfterLateDays(r.backupAfterLateDays ?? 1);
    setMethods(r.confirmMethods || []);
    setKinds((r.stageTypes || []).map((t) => ({ ...t })));
    setCategories(r.categories || []);
    setButtons((r.customButtons || []).map((b) => ({ ...b })));
    setOrderStatuses(r.orderStatuses || []);
    setLogisticsStatuses(r.logisticsStatuses || []);
    setLeaves((r.leaves || []).map((l) => ({ userGuid: l.userGuid, untilDate: l.untilDate, note: l.note || "" })));
    setStages(r.stages.map((s) => ({ ...s, assigneeGuid: s.assigneeGuid || "", assignees: (s.assignees && s.assignees.length ? s.assignees : (s.assigneeGuid ? [{ userGuid: s.assigneeGuid, categories: [], backupGuid: s.backupGuid || "" }] : [])).map((a) => ({ userGuid: a.userGuid, categories: a.categories || [], backupGuid: a.backupGuid || "" })), backupGuid: s.backupGuid || "", allowedActions: s.allowedActions || [...SWITCHABLE], stageType: s.stageType || "normal", afterConfirm: s.afterConfirm || "", reminderMail: !!s.reminderMail, requireDocument: !!s.requireDocument, customButtons: s.customButtons || [] })));
    setEmployees(r.employees);
  };

  useEffect(() => {
    contractWorkflowService.getConfig()
      .then(applyConfig)
      .catch((err) => setDenied(errMsg(err, "Could not load the workflow setup.")))
      .finally(() => setLoading(false));
  }, []);

  const touch = () => setDirty(true);
  const change = (i, patch) => { setStages((prev) => prev.map((s, idx) => (idx === i ? { ...s, ...patch } : s))); touch(); };
  const toggleButton = (i, key) => {
    const cur = stages[i].allowedActions || [];
    change(i, { allowedActions: cur.includes(key) ? cur.filter((a) => a !== key) : [...cur, key] });
  };
  const move = (i, dir) => {
    setStages((prev) => {
      const next = [...prev];
      const j = i + dir;
      if (j < 0 || j >= next.length) return prev;
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });
    setOpenButtons({}); setOpenStages({});
    touch();
  };
  const remove = (i) => { setStages((prev) => prev.filter((_, idx) => idx !== i)); setOpenButtons({}); setOpenStages({}); touch(); };
  const add = () => { setOpenStages((o) => ({ ...o, [stages.length]: true })); setStages((prev) => [...prev, blankStage()]); touch(); };
  const addStandard = () => { setStages(standardFlow(kinds)); touch(); };
  const addOrderStages = () => { setStages((prev) => [...prev, ...standardFlow(kinds).slice(2).filter((n) => kinds.some((k) => k.key === n.stageType) && !prev.some((p) => p.stageType === n.stageType))]); touch(); };
  const newGuid = () => (typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => { const r = (Math.random() * 16) | 0; return (c === "x" ? r : (r & 3) | 8).toString(16); }));
  const addButton = () => { setButtons((p) => [...p, { guid: newGuid(), name: "", kind: "note" }]); touch(); };
  const changeButton = (i, patch) => { setButtons((p) => p.map((b, j) => (j === i ? { ...b, ...patch } : b))); touch(); };
  const removeButton = (i) => {
    const gone = buttons[i]?.guid;
    setButtons((p) => p.filter((_, j) => j !== i));
    setStages((prev) => prev.map((st) => ({ ...st, customButtons: (st.customButtons || []).filter((g) => g !== gone) })));
    touch();
  };
  const toggleCustom = (i, guid) => change(i, { customButtons: (stages[i].customButtons || []).includes(guid) ? stages[i].customButtons.filter((g) => g !== guid) : [...(stages[i].customButtons || []), guid] });
  const changeLeave = (i, patch) => { setLeaves((prev) => prev.map((x, j) => (j === i ? { ...x, ...patch } : x))); touch(); };

  const save = async () => {
    setSaving(true);
    try {
      await contractWorkflowService.saveConfig(
        stages.map((s) => ({ ...s, assigneeGuid: (s.assignees || []).find((a) => a.userGuid)?.userGuid || s.assigneeGuid || null, assignees: (s.assignees || []).filter((a) => a.userGuid), backupGuid: s.backupGuid || null })),
        orderTaskAssignee,
        { backupAfterLateDays, leaves: leaves.filter((l) => l.userGuid && l.untilDate), confirmMethods: methods.map((m) => m.trim()).filter(Boolean), stageTypes: kinds, customButtons: buttons.filter((b) => String(b.name || "").trim()) }
      );
      applyConfig(await contractWorkflowService.getConfig());
      setDirty(false);
      Swal.fire("Saved", "Workflow setup saved. New contracts will follow it.", "success");
    } catch (err) {
      Swal.fire("Error", errMsg(err, "Could not save."), "error");
    } finally {
      setSaving(false);
    }
  };

  const active = stages.filter((s) => s.isActive);
  const totalDays = active.reduce((sum, s) => sum + (Number(s.maxDays) || 0), 0);
  const unassigned = active.filter((s) => !(s.assignees || []).some((a) => a.userGuid) && !s.assigneeGuid && !s.backupGuid).length;
  const kindOf = (s) => kinds.find((k) => k.key === (s.stageType || "normal"));
  const hasFinish = (...ws) => active.some((s) => ws.includes(kindOf(s)?.finishWhen));
  const hasOrderStages = active.some((s) => kindOf(s) && kindOf(s).finishWhen !== "manual");
  // the employees of a stage: each one can be limited to product categories (nothing chosen = any category)
  const setAssignees = (i, list) => change(i, { assignees: list, assigneeGuid: list.find((a) => a.userGuid)?.userGuid || "" });
  const addAssignee = (i) => setAssignees(i, [...(stages[i].assignees || []), { userGuid: "", categories: [], backupGuid: "" }]);
  const patchAssignee = (i, k, patch) => setAssignees(i, (stages[i].assignees || []).map((a, j) => (j === k ? { ...a, ...patch } : a)));
  const removeAssignee = (i, k) => setAssignees(i, (stages[i].assignees || []).filter((_, j) => j !== k));
  const toggleCategory = (i, k, cat) => {
    const a = (stages[i].assignees || [])[k];
    patchAssignee(i, k, { categories: a.categories.includes(cat) ? a.categories.filter((c) => c !== cat) : [...a.categories, cat] });
  };
  const changeKind = (i, patch) => { setKinds((prev) => prev.map((k, j) => (j === i ? { ...k, ...patch } : k))); touch(); };
  const kindInUse = (k) => stages.some((s) => (s.stageType || "normal") === k.key);
  const addKind = () => { setKinds((prev) => [...prev, { key: "", name: "", finishWhen: "manual", finishValue: "", startAction: "" }]); touch(); };
  const toggleStatus = (i, status) => {
    const cur = String(kinds[i].finishValue || "").split(",").map((x) => x.trim()).filter(Boolean);
    const has = cur.some((x) => x.toLowerCase() === status.toLowerCase());
    changeKind(i, { finishValue: (has ? cur.filter((x) => x.toLowerCase() !== status.toLowerCase()) : [...cur, status]).join(", ") });
  };

  return (
    <div className="text-slate-900">
      {/* ---------------- hero */}
      <div className="overflow-hidden rounded-2xl bg-gradient-to-r from-indigo-600 via-indigo-500 to-violet-500 text-white shadow-sm">
        <div className="flex flex-col gap-4 px-6 py-6 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-start gap-4">
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-white/20"><Workflow size={26} /></span>
            <div>
              <h1 className="text-2xl font-extrabold tracking-tight">Workflow Setup</h1>
              <p className="mt-1 max-w-2xl text-sm text-white/85">
                Every uploaded contract goes through these stages, in this order. For each stage choose what it does, who handles it, how many days it gets and which buttons it shows. Draft order, Confirm order, Billing and Dispatch finish by themselves when the order moves on.
              </p>
            </div>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {dirty && <span className="rounded-full bg-amber-300/95 px-3 py-1 text-xs font-bold text-amber-950">Unsaved changes</span>}
            <button onClick={add} disabled={loading || !!denied || stages.length >= 10} className="inline-flex items-center gap-2 rounded-xl bg-white/15 px-4 py-2.5 text-sm font-bold text-white ring-1 ring-white/30 transition hover:bg-white/25 disabled:opacity-50"><Plus size={16} /> Add stage</button>
            <button onClick={save} disabled={saving || !dirty || !!denied} className="inline-flex items-center gap-2 rounded-xl bg-white px-5 py-2.5 text-sm font-bold text-indigo-700 shadow-sm transition hover:bg-indigo-50 disabled:opacity-50">
              {saving ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />} Save
            </button>
          </div>
        </div>
        {!loading && !denied && stages.length > 0 && (
          <div className="grid grid-cols-2 gap-px bg-white/15 text-center sm:grid-cols-4">
            {[
              ["Stages", active.length],
              ["Max timeline", `${totalDays} day${totalDays === 1 ? "" : "s"}`],
              ["Unassigned", unassigned],
              ["Client methods", methods.length],
            ].map(([k, v]) => (
              <div key={k} className="bg-indigo-700/25 px-4 py-3">
                <div className="text-lg font-extrabold leading-tight">{v}</div>
                <div className="text-[11px] font-semibold uppercase tracking-wide text-white/75">{k}</div>
              </div>
            ))}
          </div>
        )}
      </div>

      {loading ? (
        <div className="flex min-h-64 items-center justify-center"><Loader2 className="animate-spin text-indigo-600" size={32} /></div>
      ) : denied ? (
        <div className="mt-5 flex min-h-64 items-center justify-center rounded-2xl border border-slate-200 bg-white text-sm font-semibold text-slate-500">{denied}</div>
      ) : stages.length === 0 ? (
        <div className="mt-5 flex min-h-64 flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-slate-300 bg-white text-slate-500">
          <Workflow size={48} className="text-slate-300" />
          <p className="text-lg font-semibold">No stages yet - uploaded contracts do not start a workflow.</p>
          <button onClick={addStandard} className="rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-bold text-white hover:bg-indigo-700">Create the standard flow (contract, client, draft or confirm order, billing, dispatch)</button>
        </div>
      ) : (
        <div className="mt-5 space-y-6">
          {/* ---------------- stages as a timeline */}
          <div className="relative space-y-4 pl-0 sm:pl-12">
            <div className="absolute bottom-6 left-[19px] top-6 hidden w-0.5 bg-gradient-to-b from-indigo-300 via-indigo-200 to-transparent sm:block" />
            {stages.map((s, i) => {
              const onCount = SWITCHABLE.filter((k) => (s.allowedActions || []).includes(k)).length;
              const expanded = !!openButtons[i];
              return (
                <div key={s.guid || i} className="relative">
                  <span className={`absolute -left-12 top-4 hidden h-10 w-10 items-center justify-center rounded-full text-sm font-black text-white shadow-md ring-4 ring-slate-50 sm:flex ${s.isActive ? "bg-indigo-600" : "bg-slate-400"}`}>{i + 1}</span>
                  <div className={`overflow-hidden rounded-2xl border shadow-sm ${s.isActive ? "border-slate-200 bg-white" : "border-slate-200 bg-slate-50 opacity-80"}`}>
                    <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 bg-slate-50/70 px-4 py-3">
                      <span className="rounded-full bg-indigo-100 px-3 py-1 text-[11px] font-black uppercase tracking-wide text-indigo-700 sm:hidden">Stage {i + 1}</span>
                      <input value={s.name} onChange={(e) => change(i, { name: e.target.value })} placeholder="Stage name, e.g. Contract confirmation"
                        className="min-w-[14rem] flex-1 rounded-lg border border-transparent bg-transparent px-2 py-1.5 text-base font-bold text-slate-900 outline-none hover:border-slate-200 focus:border-indigo-400 focus:bg-white focus:ring-4 focus:ring-indigo-100" />
                      <Toggle checked={!!s.isActive} onChange={(v) => change(i, { isActive: v })} label={s.isActive ? "Active" : "Inactive"} />
                      <button type="button" onClick={() => setOpenStages((o) => ({ ...o, [i]: !o[i] }))}
                        className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-bold transition ${openStages[i] ? "border-indigo-300 bg-indigo-50 text-indigo-700" : "border-slate-200 bg-white text-slate-700 hover:border-indigo-300"}`}>
                        <ChevronDown size={14} className={`transition-transform ${openStages[i] ? "rotate-180" : ""}`} /> {openStages[i] ? "Close" : "Edit"}
                      </button>
                      <div className="flex items-center rounded-xl border border-slate-200 bg-white">
                        <button onClick={() => move(i, -1)} disabled={i === 0} className="rounded-l-xl p-2 text-slate-500 hover:bg-slate-100 disabled:opacity-30" title="Move up"><ArrowUp size={15} /></button>
                        <button onClick={() => move(i, 1)} disabled={i === stages.length - 1} className="border-x border-slate-200 p-2 text-slate-500 hover:bg-slate-100 disabled:opacity-30" title="Move down"><ArrowDown size={15} /></button>
                        <button onClick={() => remove(i)} className="rounded-r-xl p-2 text-rose-600 hover:bg-rose-50" title="Delete stage"><Trash2 size={15} /></button>
                      </div>
                    </div>

                    {/* summary: what the stage is, who has it, how long, and what is switched on - readable without opening the card */}
                    <div className="flex flex-wrap items-center gap-1.5 px-4 py-2.5 text-[11px] font-bold">
                      <span className="rounded-full bg-indigo-100 px-2.5 py-1 text-indigo-700">{kindOf(s)?.name || "A person confirms it"}</span>
                      {(() => {
                        const names = (s.assignees || []).filter((a) => a.userGuid).map((a) => employees.find((e) => e.id === a.userGuid)?.name || "Employee");
                        return names.length === 0
                          ? <span className="rounded-full bg-amber-100 px-2.5 py-1 text-amber-800">No employee</span>
                          : <span className="rounded-full bg-slate-100 px-2.5 py-1 text-slate-700">{names.slice(0, 2).join(", ")}{names.length > 2 ? ` +${names.length - 2}` : ""}</span>;
                      })()}
                      <span className="rounded-full bg-slate-100 px-2.5 py-1 text-slate-700">{s.maxDays || 0} day{Number(s.maxDays) === 1 ? "" : "s"}</span>
                      {s.reminderMail && <span className="rounded-full bg-sky-100 px-2.5 py-1 text-sky-700">Reminder mail</span>}
                      {s.requireDocument && <span className="rounded-full bg-violet-100 px-2.5 py-1 text-violet-700">Document needed</span>}
                      <span className="rounded-full bg-slate-100 px-2.5 py-1 text-slate-500">{onCount + 1} buttons</span>
                    </div>

                    {openStages[i] && (<div className="border-t border-slate-100">
                    <div className="border-b border-slate-100 bg-indigo-50/30 px-4 py-2 text-[11px] font-black uppercase tracking-wide text-indigo-700">1 &middot; What this stage does</div>
                    <div className="grid grid-cols-1 gap-4 border-b border-slate-100 bg-indigo-50/30 px-4 py-3 sm:grid-cols-3">
                      <div>
                        <label className={labelCls}>What this stage does</label>
                        <select value={s.stageType || "normal"} onChange={(e) => change(i, { stageType: e.target.value, afterConfirm: "" })} className={fieldCls}>
                          {kinds.map((k) => <option key={k.key || k.name} value={k.key}>{k.name || "(unnamed)"}</option>)}
                        </select>
                      </div>
                      <p className="self-end text-xs leading-relaxed text-slate-500 sm:col-span-2">{FINISH_HINT[kindOf(s)?.finishWhen || "manual"]}{kindOf(s)?.startAction === "createDraft" ? " It starts by making the draft order from the contract." : ""}</p>
                    </div>

                    <div className="border-b border-t border-slate-100 bg-slate-50 px-4 py-2 text-[11px] font-black uppercase tracking-wide text-slate-600">2 &middot; Who handles it</div>
                    <div className="space-y-4 px-4 py-4">
                      <div>
                        <label className={labelCls}><UserCheck size={12} /> Employees {(s.assignees || []).length > 1 ? <span className="ml-1 normal-case font-semibold text-slate-400">(a contract goes to the employee of its product category; with no match, to the one with the least open work)</span> : null}</label>
                        <div className="space-y-2">
                          {(s.assignees || []).length === 0 && <p className="text-xs text-slate-400">- not set -</p>}
                          {(s.assignees || []).map((a, k) => (
                            <div key={k} className="rounded-xl border border-slate-200 bg-white p-2.5">
                              <div className="flex items-center gap-2">
                                <select value={a.userGuid} onChange={(e) => patchAssignee(i, k, { userGuid: e.target.value })} className={fieldCls}>
                                  <option value="">- choose employee -</option>
                                  {employees.filter((e) => e.id === a.userGuid || !(s.assignees || []).some((x) => x.userGuid === e.id)).map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
                                </select>
                                <button type="button" onClick={() => removeAssignee(i, k)} title="Remove this employee" className="shrink-0 rounded-lg border border-rose-200 p-2 text-rose-600 hover:bg-rose-50"><Trash2 size={14} /></button>
                              </div>
                              <div className="mt-2 flex flex-wrap items-center gap-2">
                                <label className="text-[10px] font-bold uppercase tracking-wide text-slate-400">Backup of this employee</label>
                                <select value={a.backupGuid || ""} onChange={(e) => patchAssignee(i, k, { backupGuid: e.target.value })} className="min-w-[12rem] rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 outline-none focus:border-indigo-400">
                                  <option value="">{s.backupGuid ? "- the stage's backup -" : "- none -"}</option>
                                  {employees.filter((e) => e.id !== a.userGuid).map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
                                </select>
                                <span className="text-[11px] text-slate-400">takes over when this employee is on leave, or the stage is very late</span>
                              </div>
                              <div className="mt-2">
                                <p className="mb-1 text-[10px] font-bold uppercase tracking-wide text-slate-400">Looks after these product categories {a.categories.length === 0 ? <span className="normal-case font-semibold text-slate-400">(none chosen = any category)</span> : null}</p>
                                {categories.length === 0 ? <p className="text-[11px] text-slate-400">No categories in Item Master yet.</p> : (
                                  <CategoryPicker
                                    all={categories} selected={a.categories}
                                    others={(s.assignees || []).map((x, j) => ({ ...x, j })).filter((x) => x.j !== k && x.userGuid).map((x) => ({ id: x.userGuid, name: employees.find((e) => e.id === x.userGuid)?.name || "Employee", categories: x.categories }))}
                                    onChange={(list) => patchAssignee(i, k, { categories: list })}
                                  />
                                )}
                              </div>
                            </div>
                          ))}
                          <button type="button" onClick={() => addAssignee(i)} className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-white px-3 py-1.5 text-xs font-bold text-indigo-700 hover:bg-indigo-50"><Plus size={13} /> Add an employee</button>
                        </div>
                      </div>
                      <div className="max-w-md">
                        <label className={labelCls}><Users size={12} /> Backup for the stage <span className="ml-1 normal-case font-semibold text-slate-400">(for an employee who has no backup of his own)</span></label>
                        <select value={s.backupGuid} onChange={(e) => change(i, { backupGuid: e.target.value })} className={fieldCls}>
                          <option value="">- none -</option>
                          {employees.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
                        </select>
                      </div>
                    </div>

                    <div className="border-b border-t border-slate-100 bg-slate-50 px-4 py-2 text-[11px] font-black uppercase tracking-wide text-slate-600">3 &middot; Time and alerts</div>
                    <div className="grid grid-cols-1 gap-3 px-4 py-4 sm:grid-cols-3">
                      <div className="rounded-xl border border-slate-200 p-3">
                        <label className={labelCls}><Clock size={12} /> Max days</label>
                        <input type="number" min={1} max={90} value={s.maxDays} onChange={(e) => change(i, { maxDays: e.target.value })} className={fieldCls} />
                        <p className="mt-1.5 text-[11px] text-slate-400">The stage is late after this many days.</p>
                      </div>
                      <div className="rounded-xl border border-slate-200 p-3">
                        <p className="mb-1 text-xs font-bold text-slate-700">Reminder mail</p>
                        <Toggle checked={!!s.reminderMail} onChange={(v) => change(i, { reminderMail: v })} label={s.reminderMail ? "Mail on" : "Mail off"} />
                        <p className="mt-1.5 text-[11px] text-slate-400">Also mail the employee a day before the deadline, and when it is late. (The app notification always goes.)</p>
                      </div>
                      <div className="rounded-xl border border-slate-200 p-3">
                        <p className="mb-1 text-xs font-bold text-slate-700">Document needed</p>
                        <Toggle checked={!!s.requireDocument} onChange={(v) => change(i, { requireDocument: v })} label={s.requireDocument ? "Required" : "Not needed"} />
                        <p className="mt-1.5 text-[11px] text-slate-400">The stage cannot be completed until a document (for example the signed PO) is attached on the board.</p>
                      </div>
                    </div>

                    <div className="border-b border-t border-slate-100 bg-slate-50 px-4 py-2 text-[11px] font-black uppercase tracking-wide text-slate-600">4 &middot; Buttons</div>
                    {buttons.length > 0 && (
                      <div className="border-t border-slate-100 px-4 py-3">
                        <p className="mb-2 text-xs font-bold text-slate-700">Custom buttons on this stage</p>
                        <div className="flex flex-wrap gap-2">
                          {buttons.filter((b) => String(b.name || "").trim()).map((b) => (
                            <ButtonChip key={b.guid} label={`${b.name}${b.kind === "complete" ? " (finishes the stage)" : ""}`} on={(s.customButtons || []).includes(b.guid)} onToggle={() => toggleCustom(i, b.guid)} />
                          ))}
                        </div>
                      </div>
                    )}

                    <div className="border-t border-slate-100">
                      <button type="button" onClick={() => setOpenButtons((p) => ({ ...p, [i]: !p[i] }))}
                        className="flex w-full items-center justify-between px-4 py-3 text-left transition hover:bg-slate-50">
                        <span className="text-xs font-bold text-slate-700">Buttons on this stage <span className="ml-1 rounded-full bg-indigo-50 px-2 py-0.5 font-bold text-indigo-600">{onCount + 1} of {SWITCHABLE.length + 1} on</span></span>
                        <ChevronDown size={16} className={`text-slate-400 transition-transform ${expanded ? "rotate-180" : ""}`} />
                      </button>
                      {expanded && (
                        <div className="space-y-4 border-t border-slate-100 bg-slate-50/60 px-4 py-4">
                          <div className="flex flex-wrap items-center gap-3 text-[11px] font-bold">
                            <button type="button" onClick={() => change(i, { allowedActions: [...SWITCHABLE] })} className="text-indigo-600 hover:underline">Switch all on</button>
                            <button type="button" onClick={() => change(i, { allowedActions: [] })} className="text-slate-500 hover:underline">Switch all off</button>
                            <span className="font-medium text-slate-400">A button that is off is not shown on this stage and cannot be used.</span>
                          </div>
                          <div>
                            <p className="mb-2 text-[11px] font-black uppercase tracking-wide text-slate-500">Employee buttons</p>
                            <div className="flex flex-wrap gap-2">
                              {EMPLOYEE_BUTTONS.map(([key, label]) => (
                                <ButtonChip key={key} label={label} locked={key === "confirm"} on={(s.allowedActions || []).includes(key)} onToggle={() => toggleButton(i, key)} />
                              ))}
                            </div>
                          </div>
                          <div>
                            <p className="mb-2 text-[11px] font-black uppercase tracking-wide text-slate-500">Admin controls <span className="font-semibold normal-case text-slate-400">(only an admin sees these)</span></p>
                            <div className="flex flex-wrap gap-2">
                              {ADMIN_BUTTONS.map(([key, label]) => (
                                <ButtonChip key={key} label={label} on={(s.allowedActions || []).includes(key)} onToggle={() => toggleButton(i, key)} />
                              ))}
                            </div>
                            <p className="mt-2 text-[11px] font-medium text-slate-400">Assigning an employee to a stage that has none, and Resume on a held contract, always stay available.</p>
                          </div>
                        </div>
                      )}
                    </div>
                    </div>)}
                  </div>
                </div>
              );
            })}
          </div>

          {unassigned > 0 && (
            <div className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-medium text-amber-900">
              <UserCheck size={18} className="mt-0.5 shrink-0 text-amber-600" />
              <div>{unassigned} stage{unassigned === 1 ? " has" : "s have"} no employee - those contracts will wait in &quot;Needs assignment&quot;.</div>
            </div>
          )}

          <div className="grid gap-5 lg:grid-cols-2">
            {/* ---------------- backup and leave */}
            <Section icon={CalendarOff} tone="amber" title="Backup employee and leave"
              hint="A stage goes to its backup employee on its own when the stage's employee has been deleted, has no access to this company, is on leave, or is too late.">
              <div className="flex flex-wrap items-center gap-2 rounded-xl bg-slate-50 px-4 py-3 text-sm text-slate-700">
                <span>Move a late stage to the backup after</span>
                <input type="number" min={0} max={30} value={backupAfterLateDays} onChange={(e) => { setBackupAfterLateDays(e.target.value); touch(); }}
                  className="w-20 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm outline-none focus:border-indigo-400 focus:ring-4 focus:ring-indigo-100" />
                <span>day(s) past its deadline</span>
                <span className="text-xs text-slate-400">(0 = never)</span>
              </div>
              <div>
                <div className="mb-2 flex items-center justify-between">
                  <p className="text-xs font-bold text-slate-700">Employees on leave</p>
                  <button type="button" onClick={() => { setLeaves([...leaves, { userGuid: "", untilDate: "", note: "" }]); touch(); }} className="inline-flex items-center gap-1 rounded-lg bg-indigo-50 px-2.5 py-1 text-xs font-bold text-indigo-600 hover:bg-indigo-100"><Plus size={13} /> Add</button>
                </div>
                {leaves.length === 0 && <p className="rounded-xl border border-dashed border-slate-200 py-4 text-center text-xs italic text-slate-400">Nobody is on leave.</p>}
                <div className="space-y-2">
                  {leaves.map((l, i) => (
                    <div key={i} className="grid grid-cols-1 items-center gap-2 rounded-xl border border-slate-100 bg-slate-50/60 p-2 sm:grid-cols-[1fr_9.5rem_1fr_auto]">
                      <select value={l.userGuid} onChange={(e) => changeLeave(i, { userGuid: e.target.value })} className={fieldCls}>
                        <option value="">Choose employee...</option>
                        {employees.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
                      </select>
                      <input type="date" value={l.untilDate} onChange={(e) => changeLeave(i, { untilDate: e.target.value })} className={fieldCls} title="On leave until (including this day)" />
                      <input value={l.note} onChange={(e) => changeLeave(i, { note: e.target.value })} placeholder="Note (optional)" className={fieldCls} />
                      <button type="button" onClick={() => { setLeaves(leaves.filter((_, j) => j !== i)); touch(); }} className="rounded-lg p-2 text-rose-600 hover:bg-rose-50" title="Remove"><Trash2 size={16} /></button>
                    </div>
                  ))}
                </div>
              </div>
            </Section>

            {/* ---------------- client confirmation methods */}
            <Section icon={PhoneCall} tone="emerald" title="Client confirmation methods"
              hint='The choices in "Client confirmed by" and in "Log follow-up", for example Call, Mail, WhatsApp. Old contracts keep the method they were saved with.'>
              <div className="space-y-2">
                {methods.map((m, i) => (
                  <div key={i} className="flex items-center gap-2">
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-slate-100 text-xs font-black text-slate-500">{i + 1}</span>
                    <input value={m} maxLength={40} onChange={(e) => { setMethods(methods.map((x, j) => (j === i ? e.target.value : x))); touch(); }} placeholder="e.g. WhatsApp"
                      className={fieldCls} />
                    <button type="button" disabled={i === 0} onClick={() => { const n = [...methods]; [n[i - 1], n[i]] = [n[i], n[i - 1]]; setMethods(n); touch(); }} className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 disabled:opacity-30" title="Move up"><ArrowUp size={15} /></button>
                    <button type="button" disabled={i === methods.length - 1} onClick={() => { const n = [...methods]; [n[i + 1], n[i]] = [n[i], n[i + 1]]; setMethods(n); touch(); }} className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 disabled:opacity-30" title="Move down"><ArrowDown size={15} /></button>
                    <button type="button" disabled={methods.length <= 1} onClick={() => { setMethods(methods.filter((_, j) => j !== i)); touch(); }} className="rounded-lg p-1.5 text-rose-600 hover:bg-rose-50 disabled:opacity-30" title="Remove"><Trash2 size={15} /></button>
                  </div>
                ))}
              </div>
              <button type="button" disabled={methods.length >= 20} onClick={() => { setMethods([...methods, ""]); touch(); }} className="inline-flex items-center gap-1 rounded-lg bg-indigo-50 px-2.5 py-1 text-xs font-bold text-indigo-600 hover:bg-indigo-100 disabled:opacity-40"><Plus size={13} /> Add method</button>
            </Section>
          </div>

          {!hasOrderStages && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-indigo-200 bg-indigo-50 px-4 py-3 text-sm font-medium text-indigo-900">
              <span>Want the draft/confirm order, billing and dispatch to be stages of this flow too?</span>
              <button type="button" onClick={addOrderStages} className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-bold text-white hover:bg-indigo-700">Add these 3 stages</button>
            </div>
          )}

          <Section icon={ClipboardCheck} tone="indigo" title="Custom buttons"
            hint="Your own buttons for the board, for example &quot;Documents received&quot;. Choose what pressing one does, then switch it on for the stages that should show it (inside each stage above).">
            <div className="space-y-2">
              {buttons.map((b, i) => (
                <div key={b.guid} className="grid grid-cols-1 gap-2 rounded-xl border border-slate-200 bg-slate-50/60 p-3 sm:grid-cols-[1.4fr_1.4fr_auto]">
                  <input value={b.name} onChange={(e) => changeButton(i, { name: e.target.value })} placeholder="Button name, e.g. Documents received" className={fieldCls} />
                  <select value={b.kind} onChange={(e) => changeButton(i, { kind: e.target.value })} className={fieldCls}>
                    <option value="note">Only writes a note in the history</option>
                    <option value="complete">Finishes the stage (with the note)</option>
                  </select>
                  <button type="button" onClick={() => removeButton(i)} className="rounded-lg border border-rose-200 px-3 py-2 text-xs font-bold text-rose-600 hover:bg-rose-50"><Trash2 size={13} /></button>
                </div>
              ))}
              <button type="button" onClick={addButton} className="inline-flex items-center gap-2 rounded-xl border border-indigo-200 bg-white px-3 py-2 text-xs font-bold text-indigo-700 hover:bg-indigo-50"><Plus size={13} /> Add a custom button</button>
            </div>
          </Section>

          <Section icon={Workflow} tone="violet" title="Stage kinds (what a stage can do)"
            hint="These are the choices in &quot;What this stage does&quot;. Add your own: say when the stage is finished, and whether it makes the draft order when it starts. &quot;A person presses Confirm&quot; must stay.">
            <div className="space-y-3">
              {kinds.map((k, i) => (
                <div key={k.key || `new${i}`} className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/60 p-3">
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_1.4fr_1fr_auto]">
                    <input value={k.name} onChange={(e) => changeKind(i, { name: e.target.value })} placeholder="Name, e.g. Quality check" className={fieldCls} />
                    <select value={k.finishWhen} onChange={(e) => changeKind(i, { finishWhen: e.target.value, finishValue: ["orderStatus", "logisticsStatus"].includes(e.target.value) ? k.finishValue : "" })} className={fieldCls}>
                      {FINISH_OPTIONS.map(([v, label]) => <option key={v} value={v}>Finished when: {label}</option>)}
                    </select>
                    <select value={k.startAction || ""} onChange={(e) => changeKind(i, { startAction: e.target.value })} className={fieldCls} title="What happens when the stage starts">
                      <option value="">When it starts: nothing</option>
                      <option value="createDraft">When it starts: make the draft order</option>
                    </select>
                    <button type="button" disabled={k.key === "normal" || (k.key && kindInUse(k))}
                      onClick={() => { setKinds(kinds.filter((_, j) => j !== i)); touch(); }}
                      title={k.key === "normal" ? "This one must stay" : k.key && kindInUse(k) ? "A stage uses it" : "Delete"}
                      className="rounded-lg p-2 text-rose-600 hover:bg-rose-50 disabled:opacity-30"><Trash2 size={15} /></button>
                  </div>
                  {["orderStatus", "logisticsStatus"].includes(k.finishWhen) && (
                    <div>
                      <input value={k.finishValue || ""} onChange={(e) => changeKind(i, { finishValue: e.target.value })} placeholder="Statuses, separated by commas" className={fieldCls} />
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {(k.finishWhen === "orderStatus" ? orderStatuses : logisticsStatuses).map((st) => {
                          const on = String(k.finishValue || "").toLowerCase().split(",").map((x) => x.trim()).includes(st.toLowerCase());
                          return <button type="button" key={st} onClick={() => toggleStatus(i, st)} className={`rounded-full border px-2.5 py-1 text-[11px] font-bold ${on ? "border-indigo-600 bg-indigo-600 text-white" : "border-slate-200 bg-white text-slate-600 hover:border-indigo-300"}`}>{st}</button>;
                        })}
                        {(k.finishWhen === "orderStatus" ? orderStatuses : logisticsStatuses).length === 0 && <span className="text-[11px] text-slate-400">No statuses found yet; type them above.</span>}
                      </div>
                    </div>
                  )}
                </div>
              ))}
              <button type="button" onClick={addKind} disabled={kinds.length >= 30} className="inline-flex items-center gap-1 rounded-lg border border-dashed border-indigo-300 px-3 py-1.5 text-xs font-bold text-indigo-700 hover:bg-indigo-50 disabled:opacity-50"><Plus size={13} /> Add a stage kind</button>
            </div>
          </Section>

          <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-slate-200 bg-white px-5 py-4 shadow-sm">
            <span className="rounded-xl bg-indigo-50 p-2.5 text-indigo-600"><Users size={18} /></span>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-bold text-slate-900">Who can manage the workflow</p>
              <p className="text-xs text-slate-500">Admins always can. To let someone else set up the stages and use the admin controls on the board (hold, skip, reassign, extend, cancel), give them the <b>&quot;Manage Contract Workflow&quot;</b> permission in <b>Manage Roles</b> (a whole role) or in <b>Users</b> (one person).</p>
            </div>
          </div>

          {/* ---------------- after confirmation (older way, only when no stage handles it) */}
          {!hasFinish("draftExists", "orderConfirmed") && (
          <Section icon={ClipboardCheck} tone="violet" title="After the client confirms"
            hint="The draft order is created once you say yes on the board. This person then gets a task to pick serial numbers and confirm it for billing and dispatch.">
            <div className="max-w-md">
              <label className={labelCls}>Give the task &quot;confirm the draft order&quot; to</label>
              <select value={orderTaskAssignee} onChange={(e) => { setOrderTaskAssignee(e.target.value); touch(); }} className={fieldCls}>
                <option value="">- nobody (only the admins are notified) -</option>
                {employees.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
              </select>
            </div>
          </Section>
          )}

          {/* Billing and Dispatch as separate settings: only while they are not stages of the flow above */}
          {!hasFinish("billingDone", "dispatchDone") && <OrderStagesSetup />}

          <p className="rounded-xl bg-slate-100 px-4 py-3 text-xs font-medium text-slate-500">
            Days a stage does not use are added to the next stage (e.g. a 2-day stage finished in 1 day gives the next stage 1 extra day). Changes apply to contracts uploaded from now on. A contract already in progress keeps the buttons its current stage started with.
          </p>
        </div>
      )}

      {/* the Save button stays in reach while there are unsaved changes, however far down the page the person is */}
      {dirty && !loading && !denied && (
        <div className="sticky bottom-4 z-30 mt-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-white/95 px-5 py-3 shadow-xl backdrop-blur">
          <span className="text-sm font-bold text-amber-800">You have unsaved changes.</span>
          <button onClick={save} disabled={saving} className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-indigo-700 disabled:opacity-50">
            {saving ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />} Save changes
          </button>
        </div>
      )}
    </div>
  );
}
