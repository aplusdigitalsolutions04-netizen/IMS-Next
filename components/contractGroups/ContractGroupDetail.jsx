"use client";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import Swal from "sweetalert2";
import { ArrowLeft, Loader2, Trash2, RefreshCw, Plus, Settings2, X, RotateCcw, Palette, BadgeCheck, Undo2 } from "lucide-react";
import api from "@/lib/client/apiClient";
import { contractGroupsService } from "@/lib/services/contractGroupsService";
import AddContractBox from "./AddContractBox";
import Pagination from "./Pagination";
import ExcelTools from "./ExcelTools";

const n = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const fmt = (v) => n(v).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtDate = (d) => {
  if (!d) return "-";
  const dt = new Date(d);
  return Number.isNaN(dt.getTime()) ? String(d) : dt.toLocaleDateString("en-IN");
};
import { canGroup } from "@/lib/client/groupPermissions";
const errMsg = (err, fallback) => err?.response?.data?.message || fallback;
const CANCELLED = new Set(["Cancelled", "Order Cancelled"]);
// the colours a row can be highlighted with (a person sets them; a reverted payment sets amber)
const HL = { amber: "bg-amber-100/80", rose: "bg-rose-100/80", emerald: "bg-emerald-100/80", sky: "bg-sky-100/80", violet: "bg-violet-100/80", slate: "bg-slate-200/80" };
const HL_DOT = { amber: "bg-amber-400", rose: "bg-rose-400", emerald: "bg-emerald-400", sky: "bg-sky-400", violet: "bg-violet-400", slate: "bg-slate-400" };
// widths in px of the table columns, in order: select, #, action, date, firm, contract, item, qty, landing, total landing, short, delivered, order amount,
// GST, per unit, sort qty amt, delivered qty amt, sort W/T, delivered W/T, after less, comm %, total commission, commission, status
const COL_W = [38, 42, 92, 118, 200, 190, 300, 82, 100, 118, 72, 90, 110, 66, 100, 116, 116, 116, 116, 128, 100, 120, 120, 140];
const TABLE_W = COL_W.reduce((a, b) => a + b, 0);

// Same formulas as the margin sheet's "DGGI JAIPUR" tab. GST % is per row
// (default 18) because some items are 0% tax.
const calc = (r, lessPct = 20, commPct = 10) => {
  const qty = n(r.orderQty), landing = n(r.landingPrice), delivered = n(r.qtyDelivered), amount = n(r.orderAmount);
  const g = 1 + n(r.gstPct) / 100;
  // a column typed over by hand (r.overrides) replaces the calculated value; the columns after it follow the new value
  const ov = r.overrides || {};
  const pick = (key, value) => (ov[key] !== undefined && ov[key] !== null && ov[key] !== "" && Number.isFinite(Number(ov[key])) ? Number(ov[key]) : value);
  const totalLanding = pick("totalLanding", qty * landing);
  const short = pick("short", qty - delivered);
  const perUnit = pick("perUnit", qty ? amount / qty : 0);
  const sortAmt = pick("sortAmt", perUnit * short);
  const delAmt = pick("delAmt", perUnit * delivered);
  const sortWT = pick("sortWT", sortAmt / g);
  const delWT = pick("delWT", delAmt / g);
  const afterLess = pick("afterLess", sortWT * (1 - n(lessPct) / 100));
  // "Comm on Delivered" is a PERCENTAGE per row (the group's default unless typed over); the Commission column is the AMOUNT: delivered
  // amount W/T x that percentage. A commission typed in by hand before this existed (r.commission) is kept as it was.
  const pct = pick("commPct", n(commPct));
  const commission = pick("commission", n(r.commission) > 0 ? n(r.commission) : delWT * pct / 100);
  const totalComm = pick("totalComm", afterLess + commission);
  return { totalLanding, short, perUnit, sortAmt, delAmt, sortWT, delWT, afterLess, commPct: pct, commission, totalComm };
};

export const STATUS_COLORS = {
  slate: "bg-slate-100 text-slate-700 border-slate-200",
  emerald: "bg-emerald-100 text-emerald-700 border-emerald-200",
  rose: "bg-rose-100 text-rose-700 border-rose-200",
  amber: "bg-amber-100 text-amber-700 border-amber-200",
  indigo: "bg-indigo-100 text-indigo-700 border-indigo-200",
  sky: "bg-sky-100 text-sky-700 border-sky-200",
  violet: "bg-violet-100 text-violet-700 border-violet-200",
  orange: "bg-orange-100 text-orange-700 border-orange-200",
};

// Master list behind the Commission Status dropdown: add / rename / recolor / remove.
function CommissionStatusManager({ statuses, onClose, onChanged }) {
  const [label, setLabel] = useState("");
  const [color, setColor] = useState("slate");
  const [busy, setBusy] = useState(false);
  const active = statuses.filter((x) => x.isActive);

  const run = async (fn) => {
    setBusy(true);
    try { await fn(); await onChanged(); } catch (err) { Swal.fire("Error", errMsg(err, "Failed."), "error"); } finally { setBusy(false); }
  };
  const add = () => run(async () => { await contractGroupsService.addStatus({ label, color }); setLabel(""); });
  const rename = (st) => run(async () => {
    const res = await Swal.fire({ title: "Rename status", input: "text", inputValue: st.label, showCancelButton: true, confirmButtonText: "Save" });
    if (res.isConfirmed && String(res.value || "").trim()) await contractGroupsService.updateStatus({ guid: st.guid, label: res.value });
  });
  const remove = (st) => run(async () => {
    const ok = await Swal.fire({ title: `Remove "${st.label}"?`, text: "Rows already using it keep showing it.", icon: "warning", showCancelButton: true, confirmButtonText: "Remove" });
    if (ok.isConfirmed) await contractGroupsService.deleteStatus(st.guid);
  });

  return (
    <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm z-50 flex items-center justify-center p-4">
      <div className="bg-white rounded-3xl shadow-xl w-full max-w-md overflow-hidden">
        <div className="p-5 border-b border-slate-100 flex items-center justify-between bg-slate-50/50">
          <div>
            <h3 className="text-lg font-bold text-slate-800">Commission Status master</h3>
            <p className="text-xs text-slate-500 mt-0.5">Options of the Commission Status dropdown.</p>
          </div>
          <button onClick={onClose} className="p-2 text-slate-400 hover:bg-slate-100 rounded-full"><X size={18} /></button>
        </div>
        <div className="p-5 space-y-4">
          <div className="space-y-2 max-h-64 overflow-y-auto">
            {active.length === 0 && <div className="text-sm text-slate-400 text-center py-4">No statuses yet.</div>}
            {active.map((st) => (
              <div key={st.guid} className="flex items-center gap-2">
                <span className={`flex-1 text-xs font-bold px-3 py-1.5 rounded-full border ${STATUS_COLORS[st.color] || STATUS_COLORS.slate}`}>{st.label}</span>
                <select value={st.color} disabled={busy} onChange={(e) => run(() => contractGroupsService.updateStatus({ guid: st.guid, color: e.target.value }))} className="border border-slate-200 rounded-lg px-1.5 py-1 text-xs bg-white">
                  {Object.keys(STATUS_COLORS).map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
                <button onClick={() => rename(st)} disabled={busy} className="text-xs font-bold text-indigo-600 hover:underline">Rename</button>
                <button onClick={() => remove(st)} disabled={busy} className="p-1 text-slate-300 hover:text-rose-600"><Trash2 size={14} /></button>
              </div>
            ))}
          </div>
          <div className="flex gap-2 pt-3 border-t border-slate-100">
            <input value={label} onChange={(e) => setLabel(e.target.value)} onKeyDown={(e) => e.key === "Enter" && label.trim() && add()} placeholder="New status (e.g. Partially Paid)" className="flex-1 border border-slate-200 rounded-xl px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-indigo-100" />
            <select value={color} onChange={(e) => setColor(e.target.value)} className="border border-slate-200 rounded-xl px-2 text-xs bg-white">
              {Object.keys(STATUS_COLORS).map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
            <button onClick={add} disabled={busy || !label.trim()} className="bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white px-4 rounded-xl text-sm font-bold">Add</button>
          </div>
        </div>
      </div>
    </div>
  );
}

// A small number box inside a table header: type, then leave the box (or press Enter) to save.
function PctInput({ value, onSave, readOnly = false }) {
  const [text, setText] = useState(String(value));
  useEffect(() => { setText(String(value)); }, [value]);
  return (
    <input
      value={text} inputMode="decimal" readOnly={readOnly} title={readOnly ? "You do not have permission to change this" : "Click to change this percentage"}
      onChange={(e) => setText(e.target.value.replace(/[^\d.]/g, ""))}
      onBlur={() => { if (text.trim() === "") setText(String(value)); else onSave(text); }}
      onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); if (e.key === "Escape") { setText(String(value)); e.currentTarget.blur(); } }}
      className="mx-0.5 w-11 rounded-md border border-indigo-200 bg-white px-1 py-0.5 text-center text-[11px] font-bold text-indigo-700 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
    />
  );
}

const inputCls = "w-full bg-transparent border border-transparent hover:border-slate-200 focus:border-indigo-300 focus:bg-white focus:ring-2 focus:ring-indigo-100 rounded px-1.5 py-1 text-xs outline-none";

export default function ContractGroupDetail() {
  const router = useRouter();
  const { id } = useParams();
  const [group, setGroup] = useState(null);
  // the percentages in the headers of "After ... % Less" and "Comm on Delivered (.../...%)": edited right in the header, kept per group
  const [settings, setSettings] = useState({ lessPct: 20, commPctA: 20, commPctB: 10 });
  const [payments, setPayments] = useState([]);
  const [selected, setSelected] = useState(new Set()); // rows ticked for a bulk action
  const [hlFor, setHlFor] = useState(null); // the row whose colour picker is open
  const [bulkStatus, setBulkStatus] = useState("");
  const [payModal, setPayModal] = useState(null); // { picked: Set, date, mode, reference, amount }
  const [payModes, setPayModes] = useState([]);
  const [paying, setPaying] = useState(false);
  useEffect(() => {
    api.get("/dropdown/COMMISSION_PAYMENT_MODE").then((r) => setPayModes((r.data?.data || []).map((o) => o.label).filter(Boolean))).catch(() => {});
  }, []);
  const [rows, setRows] = useState([]);
  const [suggestions, setSuggestions] = useState({ contracts: [], orders: [], duplicateGroups: [] });
  const [excluded, setExcluded] = useState([]); // contracts left out of this group, with the reason
  const [exclusionLog, setExclusionLog] = useState([]);
  const [merging, setMerging] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [pickContracts, setPickContracts] = useState(new Set());
  const [pickOrders, setPickOrders] = useState(new Set());
  const [adding, setAdding] = useState(false);
  const [statuses, setStatuses] = useState([]);
  const [showStatusMgr, setShowStatusMgr] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  const load = useCallback(async () => {
    try {
      const data = await contractGroupsService.get(id);
      setGroup(data.group);
      if (data.group?.settings) setSettings(data.group.settings);
      setPayments(data.payments || []);
      setSelected(new Set());
      setRows(data.rows);
      setSuggestions(data.suggestions);
      setExcluded(data.excluded || []);
      setExclusionLog(data.exclusionLog || []);
      setStatuses(data.commissionStatuses || []);
      setPickContracts(new Set());
      setPickOrders(new Set());
      setError("");
    } catch (err) {
      setError(errMsg(err, "Failed to load group."));
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => { if (id) load(); }, [id, load]);

  const setField = (rowGuid, key, value) => setRows((prev) => prev.map((r) => (r.guid === rowGuid ? { ...r, [key]: value } : r)));

  // Inline edit: saved on blur, only this group's own copy of the row changes.
  const saveField = async (row, key) => {
    try {
      await contractGroupsService.updateRow(id, row.guid, { [key]: row[key] });
    } catch (err) {
      Swal.fire("Error", errMsg(err, "Failed to save."), "error");
      load();
    }
  };

  // one percentage of the header: changes the screen at once and is saved for the group
  const saveSetting = async (key, value) => {
    const v = Number(value);
    if (!Number.isFinite(v) || v < 0 || v > 100) { Swal.fire("Percentage", "Enter a number from 0 to 100.", "warning"); return; }
    if (v === Number(settings[key])) return;
    const before = settings;
    setSettings({ ...settings, [key]: v });
    try { await contractGroupsService.update(id, { settings: { [key]: v } }); }
    catch (err) { setSettings(before); Swal.fire("Error", errMsg(err, "Could not save the percentage."), "error"); }
  };

  // ---- bulk actions on the ticked rows
  const pickedGuids = () => [...selected];
  const bulkSetStatus = async () => {
    try { await contractGroupsService.bulkRows(id, { action: "status", rowGuids: pickedGuids(), statusGuid: bulkStatus === "__none__" ? "" : bulkStatus }); setBulkStatus(""); await load(); }
    catch (err) { Swal.fire("Error", errMsg(err, "Could not change the status."), "error"); }
  };
  const bulkHighlight = async (color) => {
    try { await contractGroupsService.bulkRows(id, { action: "highlight", rowGuids: pickedGuids(), color }); await load(); }
    catch (err) { Swal.fire("Error", errMsg(err, "Could not highlight."), "error"); }
  };
  const bulkLeaveOut = async () => {
    const ok = await Swal.fire({
      title: `Leave ${selected.size} row${selected.size === 1 ? "" : "s"} out of the group?`,
      text: "Their contracts leave this group (the originals are not changed) and are listed below with this reason. Each can be included again with a reason.",
      icon: "warning", input: "text", inputPlaceholder: "Reason (required, one for all)", showCancelButton: true, confirmButtonText: "Leave out",
      inputValidator: (v) => (String(v || "").trim() ? null : "A reason is required."),
    });
    if (!ok.isConfirmed) return;
    try { await contractGroupsService.bulkRows(id, { action: "exclude", rowGuids: pickedGuids(), reason: String(ok.value).trim() }); await load(); }
    catch (err) { Swal.fire("Error", errMsg(err, "Could not leave them out."), "error"); }
  };

  // ---- commission paid: details are asked once, for all the rows marked Paid
  const openPayModal = () => {
    const total = readyToPay.reduce((a, r) => a + calc(r, settings.lessPct, settings.commPctB).totalComm, 0);
    setPayModal({ picked: new Set(readyToPay.map((r) => r.guid)), date: new Date().toISOString().slice(0, 10), mode: "", reference: "", amount: String(Math.round(total * 100) / 100), edited: false });
  };
  const payModalTotal = (m) => readyToPay.filter((r) => m.picked.has(r.guid)).reduce((a, r) => a + calc(r, settings.lessPct, settings.commPctB).totalComm, 0);
  const submitPayment = async () => {
    if (!payModal.mode) { Swal.fire("Payment mode", "Choose the payment mode.", "warning"); return; }
    setPaying(true);
    try {
      await contractGroupsService.pay(id, { rowGuids: [...payModal.picked], paidDate: payModal.date, mode: payModal.mode, reference: payModal.reference, amount: Number(payModal.amount) });
      setPayModal(null);
      await load();
      Swal.fire({ icon: "success", title: "Marked as paid", timer: 1400, showConfirmButton: false });
    } catch (err) { Swal.fire("Error", errMsg(err, "Could not save the payment."), "error"); }
    finally { setPaying(false); }
  };
  const revert = async (params, what) => {
    const ok = await Swal.fire({ title: `Revert ${what}?`, text: "They come back to the table above, highlighted, with no commission status, so they can be changed and paid again.", icon: "warning", showCancelButton: true, confirmButtonText: "Revert" });
    if (!ok.isConfirmed) return;
    try { await contractGroupsService.revertPayment(id, params); await load(); }
    catch (err) { Swal.fire("Error", errMsg(err, "Could not revert."), "error"); }
  };

  const removeRow = async (row) => {
    const ok = await Swal.fire({
      title: "Leave out of the group?",
      text: `${row.contractNumber} will be left out of this group (the original contract/order is not changed). It is listed below, and can be included again with a reason.`,
      icon: "warning", input: "text", inputPlaceholder: "Reason (required)", showCancelButton: true, confirmButtonText: "Leave out",
      inputValidator: (v) => (String(v || "").trim() ? null : "A reason is required."),
    });
    if (!ok.isConfirmed) return;
    try { await contractGroupsService.removeRow(id, row.guid, String(ok.value).trim()); await load(); } catch (err) { Swal.fire("Error", errMsg(err, "Failed to remove."), "error"); }
  };

  const includeAgain = async (x) => {
    const ok = await Swal.fire({
      title: `Include ${x.contractNumber} again?`, text: "It goes back into this group. A reason is required.",
      input: "text", inputPlaceholder: "Reason (required)", showCancelButton: true, confirmButtonText: "Include again",
      inputValidator: (v) => (String(v || "").trim() ? null : "A reason is required."),
    });
    if (!ok.isConfirmed) return;
    try { await contractGroupsService.includeAgain(id, x.sourceGuid, String(ok.value).trim()); await load(); } catch (err) { Swal.fire("Error", errMsg(err, "Could not include it again."), "error"); }
  };

  const refreshRow = async (row) => {
    const ok = await Swal.fire({
      title: "Refresh from contract?",
      text: "Date, firm, item, qty, landing price, delivered qty and order amount of this row will be re-read from the source. Your other edits (GST %, comm label) stay.",
      icon: "question", showCancelButton: true, confirmButtonText: "Refresh",
    });
    if (!ok.isConfirmed) return;
    try { await contractGroupsService.refreshRow(id, row.guid); await load(); } catch (err) { Swal.fire("Error", errMsg(err, "Failed to refresh."), "error"); }
  };

  const addSelected = async () => {
    setAdding(true);
    try {
      await contractGroupsService.addSources(id, { contractGuids: [...pickContracts], orderGuids: [...pickOrders] });
      await load();
    } catch (err) {
      Swal.fire("Error", errMsg(err, "Failed to add."), "error");
    } finally {
      setAdding(false);
    }
  };

  // Same-buyer groups (usually one per company, made before groups were shared) can be merged into this one.
  const mergeDuplicates = async () => {
    const dups = suggestions.duplicateGroups || [];
    const list = dups.map((d) => `${d.name} (${d.companyName || "-"}, ${d.contractCount} contract${d.contractCount === 1 ? "" : "s"})`).join("<br/>");
    const ok = await Swal.fire({
      title: "Merge these groups into this one?", html: `<div style="text-align:left;font-size:14px">${list}</div><p style="margin-top:10px;font-size:12px;color:#64748b">Their contracts move into <b>${group.name}</b> and the emptied groups are hidden. No contract or order changes.</p>`,
      showCancelButton: true, confirmButtonText: "Merge",
    });
    if (!ok.isConfirmed) return;
    setMerging(true);
    try {
      await contractGroupsService.merge({ targetGuid: id, sourceGuids: dups.map((d) => d.guid) });
      await load();
    } catch (err) {
      Swal.fire("Could not merge", errMsg(err, "Failed to merge."), "error");
    } finally {
      setMerging(false);
    }
  };

  const togglePick = (setter, guid) =>
    setter((prev) => {
      const next = new Set(prev);
      next.has(guid) ? next.delete(guid) : next.add(guid);
      return next;
    });

  const sumRows = (list) => {
    const t = { qty: 0, totalLanding: 0, short: 0, delivered: 0, amount: 0, sortAmt: 0, delAmt: 0, sortWT: 0, delWT: 0, afterLess: 0, totalComm: 0, commission: 0 };
    for (const r of list) {
      if (CANCELLED.has(r.sourceStatus)) continue;
      const c = calc(r, settings.lessPct, settings.commPctB);
      t.qty += n(r.orderQty); t.delivered += n(r.qtyDelivered); t.amount += n(r.orderAmount);
      t.totalLanding += c.totalLanding; t.short += c.short; t.sortAmt += c.sortAmt; t.delAmt += c.delAmt;
      t.sortWT += c.sortWT; t.delWT += c.delWT; t.afterLess += c.afterLess; t.totalComm += c.totalComm; t.commission += c.commission;
    }
    return t;
  };
  // Rows that were paid leave the main table (they are in "Paid" below); the totals under the table are of the unpaid ones.
  const mainRows = useMemo(() => rows.filter((r) => !r.paymentGuid), [rows]);
  const paidRows = useMemo(() => rows.filter((r) => r.paymentGuid), [rows]);
  const paidSources = useMemo(() => new Set(paidRows.map((r) => r.sourceGuid)), [paidRows]); // a paid contract cannot be left out of the group
  const totals = useMemo(() => sumRows(mainRows), [mainRows, settings]); // eslint-disable-line react-hooks/exhaustive-deps
  const grand = useMemo(() => sumRows(rows), [rows, settings]); // eslint-disable-line react-hooks/exhaustive-deps
  const paidTotal = useMemo(() => sumRows(paidRows), [paidRows, settings]); // eslint-disable-line react-hooks/exhaustive-deps
  const paidStatusGuids = useMemo(() => new Set(statuses.filter((x) => /^\s*paid\s*$/i.test(x.label)).map((x) => x.guid)), [statuses]);
  const readyToPay = mainRows.filter((r) => r.commStatusGuid && paidStatusGuids.has(r.commStatusGuid));

  const maxPage = Math.max(1, Math.ceil(mainRows.length / pageSize));
  const currentPage = Math.min(page, maxPage);
  const pagedRows = mainRows.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  // A calculated column, editable in the row: type a number to replace the calculated value (shown amber, with a button to go back).
  const round2 = (v) => Math.round(n(v) * 100) / 100;
  const setOverride = (r, key, value) => setRows((prev) => prev.map((x) => (x.guid === r.guid ? { ...x, overrides: { ...(x.overrides || {}), [key]: value } } : x)));
  const saveOverride = async (r, key) => {
    const v = r.overrides?.[key];
    try { await contractGroupsService.updateRow(id, r.guid, { overrides: { [key]: v === "" || v === undefined ? null : Number(v) } }); }
    catch (err) { Swal.fire("Error", errMsg(err, "Failed to save."), "error"); load(); }
  };
  const resetOverride = async (r, key) => {
    setRows((prev) => prev.map((x) => { if (x.guid !== r.guid) return x; const next = { ...(x.overrides || {}) }; delete next[key]; return { ...x, overrides: next }; }));
    try { await contractGroupsService.updateRow(id, r.guid, { overrides: { [key]: null } }); } catch (err) { Swal.fire("Error", errMsg(err, "Failed to save."), "error"); load(); }
  };
  const calcCell = (r, key, value, w = "w-24", suffix = "") => {
    const has = r.overrides && r.overrides[key] !== undefined && r.overrides[key] !== null && r.overrides[key] !== "";
    const editable = canGroup("allow_group_edit");
    return (
      <div className="group relative w-full">
        {suffix && <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[11px] font-bold text-slate-400">{suffix}</span>}
        <input type="number" step="any" readOnly={!editable} value={has ? r.overrides[key] : round2(value)}
          onChange={(e) => setOverride(r, key, e.target.value)} onBlur={() => saveOverride(r, key)}
          title={has ? "Typed by hand. Use the arrow to go back to the calculated value." : "Calculated. Type a number to replace it."}
          className={`${inputCls} text-center tabular-nums ${has ? "!border-amber-300 !bg-amber-50 font-bold" : ""}`} />
        {has && editable && <button type="button" onClick={() => resetOverride(r, key)} className="absolute -right-1 -top-1.5 hidden rounded-full border border-amber-200 bg-white p-0.5 text-amber-600 shadow group-hover:block" title="Back to the calculated value"><RotateCcw size={10} /></button>}
      </div>
    );
  };
  const numCell = (r, key, w = "w-20") => (
    <div className="w-full">
      <input type="number" step="any" readOnly={!canGroup("allow_group_edit")} value={r[key]} onChange={(e) => setField(r.guid, key, e.target.value)} onBlur={() => saveField(r, key)} className={`${inputCls} text-center`} />
    </div>
  );
  const textCell = (r, key, w) => (
    <div className="w-full">
      <input readOnly={!canGroup("allow_group_edit")} value={r[key]} title={String(r[key] ?? "")} onChange={(e) => setField(r.guid, key, e.target.value)} onBlur={() => saveField(r, key)} className={inputCls} />
    </div>
  );

  if (loading) return <div className="p-16 flex justify-center"><Loader2 className="animate-spin text-indigo-600" size={26} /></div>;
  if (error) return (
    <div className="space-y-4">
      <button onClick={() => router.push("/contracts/groups")} className="flex items-center gap-1.5 text-sm font-bold text-slate-500 hover:text-indigo-600"><ArrowLeft size={16} /> All Groups</button>
      <div className="text-sm font-bold text-rose-600 bg-rose-50 border border-rose-100 rounded-xl px-4 py-3">{error}</div>
    </div>
  );

  const suggestionCount = suggestions.contracts.length + suggestions.orders.length;
  const th = "p-2 text-[10px] font-black text-slate-500 uppercase tracking-wide leading-tight align-bottom";

  return (
    <div className="space-y-6">
      <button onClick={() => router.push("/contracts/groups")} className="flex items-center gap-1.5 text-sm font-bold text-slate-500 hover:text-indigo-600 transition-colors">
        <ArrowLeft size={16} /> All Groups
      </button>

      <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-sm flex flex-wrap items-center gap-6">
        <div className="min-w-0 flex-1">
          <h2 className="text-2xl font-black text-slate-800 tracking-tight truncate">{group.name}</h2>
          <p className="text-sm text-slate-400 font-medium mt-0.5">
            {new Set(rows.map((r) => r.sourceGuid)).size} contract/order{rows.length ? "s" : ""} · {rows.length} row{rows.length !== 1 ? "s" : ""}
            {group.companyName && <span className="ml-2 text-[10px] font-bold text-sky-700 bg-sky-50 border border-sky-100 rounded-full px-1.5 py-0.5">{group.companyName}</span>}
            {group.clientGuid && <span className="ml-2 text-[10px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-100 rounded-full px-1.5 py-0.5">Client Master</span>}
          </p>
        </div>
        <ExcelTools
          compact
          exportPath={`/contract-groups/${id}/export`}
          templatePath={`/contract-groups/${id}/template`}
          importPath={`/contract-groups/${id}/import`}
          onImported={load}
          canExport={canGroup("allow_group_export")} canImport={canGroup("allow_group_create")}
        />
        {canGroup("allow_group_edit") && <button onClick={() => setShowStatusMgr(true)} className="bg-white border border-slate-200 hover:bg-slate-50 text-slate-600 px-3.5 py-2.5 rounded-xl font-bold text-xs flex items-center gap-1.5"><Settings2 size={14} /> Commission statuses</button>}
        <div className="flex gap-3">
          <div className="bg-emerald-50 rounded-xl px-5 py-3 text-center"><div className="text-[10px] font-bold text-emerald-600 uppercase">Order value</div><div className="text-lg font-black text-emerald-700">₹{fmt(grand.amount)}</div></div>
          <div className="bg-amber-50 rounded-xl px-5 py-3 text-center"><div className="text-[10px] font-bold text-amber-600 uppercase">Pending qty</div><div className="text-lg font-black text-amber-700">{totals.short}</div></div>
          <div className="bg-indigo-50 rounded-xl px-5 py-3 text-center"><div className="text-[10px] font-bold text-indigo-600 uppercase">Commission</div><div className="text-lg font-black text-indigo-700">₹{fmt(grand.commission)}</div></div>
          {payments.length > 0 && <div className="bg-sky-50 rounded-xl px-5 py-3 text-center"><div className="text-[10px] font-bold text-sky-600 uppercase">Paid</div><div className="text-lg font-black text-sky-700">₹{fmt(payments.reduce((a, p) => a + p.amount, 0))}</div></div>}
        </div>
      </div>

      {canGroup("allow_group_create") && <AddContractBox groupId={id} onAdded={load} />}

      {suggestionCount > 0 && (
        <div className="bg-amber-50/60 border border-amber-200 rounded-2xl p-5 space-y-3">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div className="text-sm font-black text-amber-800">{suggestionCount} new matching item{suggestionCount > 1 ? "s" : ""} not in this group</div>
            {canGroup("allow_group_create") && <button onClick={addSelected} disabled={adding || (pickContracts.size + pickOrders.size === 0)} className="bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white px-4 py-2 rounded-xl font-bold text-xs flex items-center gap-1.5">
              {adding ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />} Add selected ({pickContracts.size + pickOrders.size})
            </button>}
            <button onClick={() => { setPickContracts(new Set(suggestions.contracts.map((c) => c.guid))); setPickOrders(new Set(suggestions.orders.map((o) => o.guid))); }} disabled={adding} className="text-xs font-bold text-amber-700 underline">Select all</button>
          </div>
          <div className="flex flex-wrap gap-2">
            {suggestions.contracts.map((c) => (
              <label key={c.guid} className={`flex items-center gap-2 text-xs font-semibold px-3 py-1.5 rounded-xl border cursor-pointer bg-white ${pickContracts.has(c.guid) ? "border-amber-400" : "border-slate-200"}`}>
                <input type="checkbox" checked={pickContracts.has(c.guid)} onChange={() => togglePick(setPickContracts, c.guid)} />
                Contract {c.contractNumber} <span className="text-slate-400 font-normal">· {c.companyName}</span>
              </label>
            ))}
            {suggestions.orders.map((o) => (
              <label key={o.guid} className={`flex items-center gap-2 text-xs font-semibold px-3 py-1.5 rounded-xl border cursor-pointer bg-white ${pickOrders.has(o.guid) ? "border-amber-400" : "border-slate-200"}`}>
                <input type="checkbox" checked={pickOrders.has(o.guid)} onChange={() => togglePick(setPickOrders, o.guid)} />
                Order {o.orderid} <span className="text-slate-400 font-normal">· {o.companyName} · {fmtDate(o.orderDate)}</span>
                {o.matchedBy === "name" && <span title="Matched by name only — verify" className="text-[9px] font-bold text-amber-700 bg-amber-50 border border-amber-100 rounded-full px-1.5 py-0.5">name match</span>}
              </label>
            ))}
          </div>
        </div>
      )}

      {(suggestions.duplicateGroups || []).length > 0 && (
        <div className="bg-sky-50/60 border border-sky-200 rounded-2xl p-4 flex items-center justify-between gap-3 flex-wrap">
          <div>
            <div className="text-sm font-black text-sky-900">Same buyer also has {suggestions.duplicateGroups.length} other group{suggestions.duplicateGroups.length > 1 ? "s" : ""}</div>
            <p className="text-xs text-sky-700/80 mt-0.5">{suggestions.duplicateGroups.map((d) => `${d.name} (${d.companyName || "-"}, ${d.contractCount})`).join(" · ")}</p>
          </div>
          <button onClick={mergeDuplicates} disabled={merging} className="bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white px-4 py-2 rounded-xl font-bold text-xs flex items-center gap-1.5">
            {merging ? <Loader2 size={14} className="animate-spin" /> : null} Merge into this group
          </button>
        </div>
      )}

      {readyToPay.length > 0 && canGroup("allow_group_payment") && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 px-5 py-3">
          <div className="flex items-center gap-2 text-sm font-bold text-emerald-900"><BadgeCheck size={18} className="text-emerald-600" /> {readyToPay.length} contract{readyToPay.length === 1 ? "" : "s"} marked Paid &middot; commission ₹{fmt(readyToPay.reduce((a, r) => a + calc(r, settings.lessPct, settings.commPctB).totalComm, 0))}</div>
          <button onClick={openPayModal} className="rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-emerald-700">Submit payment details</button>
        </div>
      )}

      {selected.size > 0 && (
        <div className="sticky top-2 z-20 flex flex-wrap items-center gap-3 rounded-2xl border border-indigo-200 bg-white/95 px-4 py-3 shadow-lg backdrop-blur">
          <span className="text-sm font-black text-indigo-800">{selected.size} selected</span>
          <button onClick={() => setSelected(new Set())} className="text-xs font-bold text-slate-500 hover:underline">Clear</button>
          {canGroup("allow_group_edit") && (
            <div className="flex items-center gap-1.5">
              <select value={bulkStatus} onChange={(e) => setBulkStatus(e.target.value)} className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-bold text-slate-700 outline-none">
                <option value="">Commission status...</option>
                <option value="__none__">- no status -</option>
                {statuses.filter((x) => x.isActive).map((x) => <option key={x.guid} value={x.guid}>{x.label}</option>)}
              </select>
              <button disabled={!bulkStatus} onClick={bulkSetStatus} className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-indigo-700 disabled:opacity-40">Apply</button>
            </div>
          )}
          {canGroup("allow_group_edit") && (
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-bold text-slate-500">Highlight</span>
              {Object.keys(HL).map((k) => <button key={k} onClick={() => bulkHighlight(k)} title={k} className={`h-5 w-5 rounded-full border-2 border-white shadow ring-1 ring-slate-300 ${HL_DOT[k]}`} />)}
              <button onClick={() => bulkHighlight(null)} className="rounded-lg border border-slate-200 px-2 py-1 text-[11px] font-bold text-slate-600 hover:bg-slate-50">None</button>
            </div>
          )}
          {canGroup("allow_group_exclude") && <button onClick={bulkLeaveOut} className="ml-auto rounded-lg border border-rose-200 px-3 py-1.5 text-xs font-bold text-rose-600 hover:bg-rose-50">Leave out selected</button>}
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-x-auto">
        <table className="table-fixed border-collapse text-left" style={{ width: TABLE_W, minWidth: TABLE_W }}>
          <colgroup>{COL_W.map((w, i) => <col key={i} style={{ width: w }} />)}</colgroup>
          <thead>
            <tr className="bg-slate-50 border-b border-slate-200">
              <th className={`${th} text-center`}><input type="checkbox" checked={pagedRows.length > 0 && pagedRows.every((r) => selected.has(r.guid))} onChange={(e) => setSelected((prev) => { const next = new Set(prev); for (const r of pagedRows) { if (e.target.checked) next.add(r.guid); else next.delete(r.guid); } return next; })} title="Select the rows of this page" /></th>
              <th className={th}>#</th><th className={th}>Action</th><th className={th}>Date</th><th className={th}>Firm</th><th className={th}>Contract No</th><th className={th}>Item</th>
              <th className={`${th} text-center`}>Order Qty</th><th className={`${th} text-center`}>Landing Price</th><th className={`${th} text-center`}>Total Landing Amount</th>
              <th className={`${th} text-center`}>Qty Short</th><th className={`${th} text-center`}>Qty Delivered</th><th className={`${th} text-center`}>Order Amount</th>
              <th className={`${th} text-center`}>GST %</th>
              <th className={`${th} text-center`}>Per Unit Price</th><th className={`${th} text-center`}>Sort Qty Amount</th><th className={`${th} text-center`}>Delivered Qty Amount</th>
              <th className={`${th} text-center`}>Sort Amount W/T</th><th className={`${th} text-center`}>Delivered Amount W/T</th>
              <th className={`${th} text-center`}>Sort Amount (After <PctInput readOnly={!canGroup("allow_group_edit")} value={settings.lessPct} onSave={(v) => saveSetting("lessPct", v)} />% Less)</th>
              <th className={`${th} text-center`}>Comm on Delivered %<span className="mt-1 block text-[9px] font-semibold normal-case text-slate-400">all rows: <PctInput readOnly={!canGroup("allow_group_edit")} value={settings.commPctB} onSave={(v) => saveSetting("commPctB", v)} />%</span></th>
              <th className={`${th} text-center`}>Total Commission</th>
              <th className={`${th} text-center`}>Commission</th><th className={th}>Commission Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {mainRows.length === 0 ? (
              <tr><td colSpan={24} className="p-10 text-center text-slate-400 text-sm">{rows.length ? "Every row of this group is paid (see Paid below)." : "This group has no rows."}</td></tr>
            ) : pagedRows.map((r, ri) => {
              const c = calc(r, settings.lessPct, settings.commPctB);
              const cancelled = CANCELLED.has(r.sourceStatus);
              const ro = "p-2.5 text-xs text-center whitespace-nowrap tabular-nums";
              return (
                <tr key={r.guid} className={`${HL[r.highlight] || "hover:bg-slate-50/60"} ${cancelled ? "opacity-50" : ""}`}>
                  <td className="p-2 text-center"><input type="checkbox" checked={selected.has(r.guid)} onChange={() => setSelected((prev) => { const next = new Set(prev); if (next.has(r.guid)) next.delete(r.guid); else next.add(r.guid); return next; })} /></td>
                  <td className="p-2.5 text-xs font-bold text-slate-400">{(currentPage - 1) * pageSize + ri + 1}</td>
                  <td className="relative p-1.5 whitespace-nowrap">
                    {canGroup("allow_group_edit") && <button onClick={() => setHlFor(hlFor === r.guid ? null : r.guid)} className="p-1.5 text-slate-300 hover:text-violet-600 hover:bg-violet-50 rounded-lg" title="Highlight this row"><Palette size={14} /></button>}
                    {hlFor === r.guid && (
                      <div className="absolute left-0 top-full z-30 mt-1 flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white p-2 shadow-xl">
                        {Object.keys(HL).map((k) => <button key={k} onClick={() => { setHlFor(null); contractGroupsService.bulkRows(id, { action: "highlight", rowGuids: [r.guid], color: k }).then(load).catch((err) => Swal.fire("Error", errMsg(err, "Failed."), "error")); }} title={k} className={`h-5 w-5 rounded-full ring-1 ring-slate-300 ${HL_DOT[k]}`} />)}
                        <button onClick={() => { setHlFor(null); contractGroupsService.bulkRows(id, { action: "highlight", rowGuids: [r.guid], color: null }).then(load).catch((err) => Swal.fire("Error", errMsg(err, "Failed."), "error")); }} className="rounded-md border border-slate-200 px-1.5 py-0.5 text-[10px] font-bold text-slate-600">None</button>
                      </div>
                    )}
                    {canGroup("allow_group_edit") && <button onClick={() => refreshRow(r)} className="p-1.5 text-slate-300 hover:text-indigo-600 hover:bg-indigo-50 rounded-lg" title="Refresh from contract"><RefreshCw size={14} /></button>}
                    {canGroup("allow_group_exclude") && !paidSources.has(r.sourceGuid) && <button onClick={() => removeRow(r)} className="p-1.5 text-slate-300 hover:text-rose-600 hover:bg-rose-50 rounded-lg" title="Leave out of the group"><Trash2 size={14} /></button>}
                  </td>
                  <td className="p-1"><input type="date" readOnly={!canGroup("allow_group_edit")} value={r.rowDate} onChange={(e) => setField(r.guid, "rowDate", e.target.value)} onBlur={() => saveField(r, "rowDate")} className={`${inputCls} w-full`} /></td>
                  <td className="p-1">{textCell(r, "firm", "w-64")}</td>
                  <td className="p-1">
                    {textCell(r, "contractNumber", "w-52")}
                    {r.sourceStatus && <div className={`px-1.5 text-[9px] font-bold ${cancelled ? "text-rose-600" : "text-slate-400"}`}>{r.sourceStatus}{r.sourceType === "order" ? " · order" : ""}{r.sourceType === "manual" ? " · fill it in, or Refresh once the contract is uploaded" : ""}</div>}
                  </td>
                  <td className="p-1">{textCell(r, "item", "w-80")}</td>
                  <td className="p-1">{numCell(r, "orderQty", "w-20")}</td>
                  <td className="p-1">{numCell(r, "landingPrice", "w-24")}</td>
                  <td className="p-1">{calcCell(r, "totalLanding", c.totalLanding, "w-28")}</td>
                  <td className="p-1">{calcCell(r, "short", c.short, "w-16")}</td>
                  <td className="p-1">{numCell(r, "qtyDelivered", "w-20")}</td>
                  <td className="p-1">{numCell(r, "orderAmount", "w-24")}</td>
                  <td className="p-1">{numCell(r, "gstPct", "w-14")}</td>
                  <td className="p-1">{calcCell(r, "perUnit", c.perUnit, "w-24")}</td>
                  <td className="p-1">{calcCell(r, "sortAmt", c.sortAmt, "w-28")}</td>
                  <td className="p-1">{calcCell(r, "delAmt", c.delAmt, "w-28")}</td>
                  <td className="p-1">{calcCell(r, "sortWT", c.sortWT, "w-28")}</td>
                  <td className="p-1">{calcCell(r, "delWT", c.delWT, "w-28")}</td>
                  <td className="p-1">{calcCell(r, "afterLess", c.afterLess, "w-28")}</td>
                  <td className="p-1">{calcCell(r, "commPct", c.commPct, "w-20", "%")}</td>
                  <td className="p-1">{calcCell(r, "totalComm", c.totalComm, "w-28")}</td>
                  <td className="p-1">{calcCell(r, "commission", c.commission, "w-28")}</td>
                  <td className="p-1 text-center">
                    {(() => {
                      const cur = statuses.find((x) => x.guid === r.commStatusGuid);
                      const options = statuses.filter((x) => x.isActive || x.guid === r.commStatusGuid);
                      return (
                        <select
                          value={r.commStatusGuid}
                          onChange={(e) => {
                            const v = e.target.value;
                            setField(r.guid, "commStatusGuid", v);
                            contractGroupsService.updateRow(id, r.guid, { commStatusGuid: v }).catch((err) => { Swal.fire("Error", errMsg(err, "Failed to save."), "error"); load(); });
                          }}
                          className={`w-full text-[11px] font-bold rounded-full border px-2 py-1 outline-none ${cur ? STATUS_COLORS[cur.color] || STATUS_COLORS.slate : "bg-white text-slate-400 border-slate-200"}`}
                        >
                          <option value="">-</option>
                          {options.map((x) => <option key={x.guid} value={x.guid}>{x.label}</option>)}
                        </select>
                      );
                    })()}
                  </td>
                </tr>
              );
            })}
          </tbody>
          {mainRows.length > 0 && (
            <tfoot>
              <tr className="bg-slate-50 border-t-2 border-slate-200 text-xs font-black text-slate-700">
                <td className="p-2.5" colSpan={7}>Total (excluding cancelled and paid)</td>
                <td className="p-2.5 text-center">{totals.qty}</td><td></td>
                <td className="p-2.5 text-center">{fmt(totals.totalLanding)}</td>
                <td className="p-2.5 text-center">{totals.short}</td><td className="p-2.5 text-center">{totals.delivered}</td>
                <td className="p-2.5 text-center">{fmt(totals.amount)}</td><td></td><td></td>
                <td className="p-2.5 text-center">{fmt(totals.sortAmt)}</td><td className="p-2.5 text-center">{fmt(totals.delAmt)}</td>
                <td className="p-2.5 text-center">{fmt(totals.sortWT)}</td><td className="p-2.5 text-center">{fmt(totals.delWT)}</td>
                <td className="p-2.5 text-center">{fmt(totals.afterLess)}</td><td></td>
                <td className="p-2.5 text-center text-indigo-700">{fmt(totals.totalComm)}</td>
                <td className="p-2.5 text-center text-emerald-700">{fmt(totals.commission)}</td><td></td>
              </tr>
            </tfoot>
          )}
        </table>
        {mainRows.length > 0 && (
          <Pagination total={mainRows.length} page={currentPage} pageSize={pageSize} onPage={setPage} onPageSize={(n) => { setPageSize(n); setPage(1); }} />
        )}
      </div>
      {payments.length > 0 && (
        <div className="space-y-3">
          <p className="flex items-center gap-2 text-xs font-black uppercase tracking-wide text-sky-700"><BadgeCheck size={15} /> Paid &middot; {paidRows.length} contract{paidRows.length === 1 ? "" : "s"} &middot; ₹{fmt(payments.reduce((a, p) => a + p.amount, 0))}</p>
          {payments.map((p) => {
            const list = paidRows.filter((r) => r.paymentGuid === p.guid);
            return (
              <details key={p.guid} className="group rounded-2xl border border-sky-200 bg-sky-50/50">
                <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3">
                  <span className="text-sm font-black text-sky-900">{p.paidDate ? new Date(p.paidDate).toLocaleDateString("en-IN") : ""}</span>
                  <span className="rounded-full bg-white px-2.5 py-0.5 text-[11px] font-bold text-sky-700 ring-1 ring-sky-200">{p.mode}</span>
                  {p.reference && <span className="text-xs font-semibold text-slate-600">Ref: {p.reference}</span>}
                  <span className="text-sm font-black text-slate-800">₹{fmt(p.amount)}</span>
                  <span className="text-xs text-slate-500">{list.length} contract{list.length === 1 ? "" : "s"}{p.createdBy ? ` · by ${p.createdBy}` : ""}</span>
                  {canGroup("allow_group_payment") && <button type="button" onClick={(e) => { e.preventDefault(); revert({ paymentGuid: p.guid }, "this whole payment"); }} className="ml-auto inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-bold text-amber-700 hover:bg-amber-50"><Undo2 size={13} /> Revert all</button>}
                </summary>
                <div className="overflow-x-auto border-t border-sky-200 bg-white">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-[10px] uppercase tracking-wide text-slate-400">
                      <tr><th className="w-10 px-3 py-2">#</th><th className="px-3 py-2">Contract No</th><th className="px-3 py-2">Firm</th><th className="px-3 py-2">Item</th><th className="px-3 py-2 text-right">Comm %</th><th className="px-3 py-2 text-right">Total commission</th><th className="px-3 py-2 text-right">Commission</th><th className="px-3 py-2"></th></tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {list.map((r, ri) => {
                        const c = calc(r, settings.lessPct, settings.commPctB);
                        return (
                          <tr key={r.guid}>
                            <td className="px-3 py-2 text-xs font-bold text-slate-400">{ri + 1}</td>
                            <td className="px-3 py-2 font-mono font-bold text-slate-800">{r.contractNumber}</td>
                            <td className="px-3 py-2 text-slate-600">{r.firm}</td>
                            <td className="max-w-xs truncate px-3 py-2 text-slate-600" title={r.item}>{r.item}</td>
                            <td className="px-3 py-2 text-right tabular-nums">{round2(c.commPct)}%</td>
                            <td className="px-3 py-2 text-right font-semibold tabular-nums">{fmt(c.totalComm)}</td>
                            <td className="px-3 py-2 text-right tabular-nums">{fmt(c.commission)}</td>
                            <td className="px-3 py-2 text-right">{canGroup("allow_group_payment") && <button onClick={() => revert({ rowGuid: r.guid }, "this contract")} className="inline-flex items-center gap-1 rounded-lg border border-amber-300 px-2.5 py-1 text-[11px] font-bold text-amber-700 hover:bg-amber-50"><Undo2 size={12} /> Revert</button>}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </details>
            );
          })}
        </div>
      )}

      {payModal && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-sm" onClick={() => !paying && setPayModal(null)}>
          <div className="w-full max-w-lg overflow-hidden rounded-3xl bg-white shadow-xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between border-b border-slate-100 bg-emerald-50 px-6 py-4">
              <div className="flex items-center gap-3"><span className="rounded-xl bg-emerald-100 p-2 text-emerald-700"><BadgeCheck size={18} /></span><div><h3 className="text-base font-black text-slate-800">Payment details</h3><p className="text-xs text-slate-500">For the contracts marked Paid. They move to Paid below.</p></div></div>
              <button onClick={() => setPayModal(null)} disabled={paying} className="rounded-lg p-1.5 text-slate-400 hover:bg-white"><X size={18} /></button>
            </div>
            <div className="space-y-4 px-6 py-5">
              <div className="max-h-40 overflow-y-auto rounded-xl border border-slate-200">
                {readyToPay.map((r) => (
                  <label key={r.guid} className="flex cursor-pointer items-center gap-2 border-b border-slate-100 px-3 py-1.5 text-xs last:border-0">
                    <input type="checkbox" checked={payModal.picked.has(r.guid)} onChange={() => setPayModal((m) => { const picked = new Set(m.picked); if (picked.has(r.guid)) picked.delete(r.guid); else picked.add(r.guid); const next = { ...m, picked }; if (!m.edited) next.amount = String(Math.round(payModalTotal(next) * 100) / 100); return next; })} />
                    <span className="font-mono font-bold text-slate-800">{r.contractNumber}</span>
                    <span className="ml-auto tabular-nums text-slate-600">₹{fmt(calc(r, settings.lessPct, settings.commPctB).totalComm)}</span>
                  </label>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div><label className="mb-1 block text-[11px] font-black uppercase tracking-wide text-slate-500">Payment date <span className="text-rose-500">*</span></label><input type="date" value={payModal.date} onChange={(e) => setPayModal({ ...payModal, date: e.target.value })} className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-emerald-400" /></div>
                <div><label className="mb-1 block text-[11px] font-black uppercase tracking-wide text-slate-500">Payment mode <span className="text-rose-500">*</span></label>
                  <select value={payModal.mode} onChange={(e) => setPayModal({ ...payModal, mode: e.target.value })} className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus:border-emerald-400"><option value="">Choose...</option>{payModes.map((m) => <option key={m} value={m}>{m}</option>)}</select>
                </div>
                <div><label className="mb-1 block text-[11px] font-black uppercase tracking-wide text-slate-500">Reference ID <span className="font-semibold normal-case text-slate-400">(optional)</span></label><input value={payModal.reference} onChange={(e) => setPayModal({ ...payModal, reference: e.target.value })} className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-emerald-400" /></div>
                <div><label className="mb-1 block text-[11px] font-black uppercase tracking-wide text-slate-500">Amount paid (₹) <span className="text-rose-500">*</span></label><input type="number" step="any" value={payModal.amount} onChange={(e) => setPayModal({ ...payModal, amount: e.target.value, edited: true })} className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-bold outline-none focus:border-emerald-400" />
                  <p className="mt-1 text-[11px] text-slate-400">Total commission of the ticked contracts: ₹{fmt(payModalTotal(payModal))} (you can change the amount)</p></div>
              </div>
            </div>
            <div className="flex justify-end gap-3 border-t border-slate-100 px-6 py-4">
              <button onClick={() => setPayModal(null)} disabled={paying} className="rounded-xl px-5 py-2.5 text-sm font-bold text-slate-600 hover:bg-slate-100">Cancel</button>
              <button onClick={submitPayment} disabled={paying || payModal.picked.size === 0} className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-6 py-2.5 text-sm font-bold text-white shadow-md hover:bg-emerald-700 disabled:opacity-50">{paying ? <Loader2 size={16} className="animate-spin" /> : <BadgeCheck size={16} />} Submit</button>
            </div>
          </div>
        </div>
      )}

      {(excluded.length > 0 || exclusionLog.length > 0) && (
        <div className="mt-5 space-y-3">
          {excluded.length > 0 && (
            <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4">
              <h3 className="text-sm font-black text-amber-900">You left out {excluded.length} contract{excluded.length > 1 ? "s" : ""} from this group</h3>
              <ul className="mt-2 divide-y divide-amber-200/70">
                {excluded.map((x) => (
                  <li key={x.sourceGuid} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                    <span className="min-w-0">
                      <b className="text-amber-950">{x.contractNumber || x.sourceGuid}</b>{x.firm ? <span className="text-amber-800/70"> &middot; {x.firm}</span> : null}
                      <span className="block text-xs text-amber-900/80">Reason: {x.reason || "-"} &middot; by {x.removedBy || "-"} &middot; {x.removedAt ? new Date(x.removedAt).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : ""}</span>
                    </span>
                    {canGroup("allow_group_exclude") && <button onClick={() => includeAgain(x)} className="shrink-0 rounded-lg border border-emerald-300 bg-white px-3 py-1.5 text-xs font-bold text-emerald-700 hover:bg-emerald-50">Include again</button>}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {exclusionLog.length > 0 && (
            <details className="rounded-2xl border border-slate-200 bg-white">
              <summary className="cursor-pointer px-4 py-3 text-xs font-black uppercase tracking-wide text-slate-500">Left out / included history ({exclusionLog.length})</summary>
              <ul className="divide-y divide-slate-100 border-t border-slate-100 px-4 py-1">
                {exclusionLog.map((l, i) => (
                  <li key={i} className="py-2 text-xs text-slate-600">
                    <b className={l.action === "include" ? "text-emerald-700" : "text-rose-600"}>{l.action === "include" ? "Included again" : "Left out"}</b> &middot; <b>{l.contractNumber || "-"}</b> &mdash; {l.reason || "-"}
                    <span className="text-slate-400"> &middot; {l.byName || "-"} &middot; {new Date(l.createdAt).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })}</span>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}
      {showStatusMgr && <CommissionStatusManager statuses={statuses} onClose={() => setShowStatusMgr(false)} onChanged={load} />}
    </div>
  );
}
