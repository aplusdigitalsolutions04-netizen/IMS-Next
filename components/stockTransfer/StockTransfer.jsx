"use client";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { ArrowRightLeft, Loader2, Search, Plus, X, FileText, Check, Trash2, PackageCheck, AlertTriangle, Pencil, Send, Building2, Receipt, CalendarDays, IndianRupee } from "lucide-react";
import Swal from "sweetalert2";
import { stockTransferService as svc } from "@/lib/services/stockTransferService";
import { getStoredUser } from "@/lib/client/auth";
import Pagination from "@/components/common/Pagination";
import { canDeleteEcom, confirmSoftDelete, DeleteButton, RestoreButton, DeletedToggle, deletedNote } from "@/components/ecommerce/softDelete";

const errMsg = (err, fallback) => err?.response?.data?.message || err?.message || fallback;
const dateOf = (v) => (v ? new Date(v).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "-");
const timeOf = (v) => (v ? new Date(v).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "-");
const money = (v) => `₹${Number(v || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const inp = "w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-xl outline-none focus:ring-2 focus:ring-indigo-500 bg-white";
const btn = "inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-sm font-semibold rounded-xl disabled:opacity-50";
const card = "bg-white border border-slate-200 rounded-2xl";

// A transfer can be deleted while it holds no stock and is not in front of the other company.
const DELETABLE = ["draft", "returned", "cancelled"];

const STATUS = {
  draft: { label: "Draft", cls: "bg-slate-100 text-slate-700 border-slate-200", bar: "border-l-slate-400" },
  with_billing: { label: "With Billing", cls: "bg-amber-50 text-amber-700 border-amber-200", bar: "border-l-amber-500" },
  awaiting_approval: { label: "Awaiting approval", cls: "bg-sky-50 text-sky-700 border-sky-200", bar: "border-l-sky-500" },
  received: { label: "Received", cls: "bg-emerald-50 text-emerald-700 border-emerald-200", bar: "border-l-emerald-500" },
  returned: { label: "Returned", cls: "bg-red-50 text-red-700 border-red-200", bar: "border-l-red-500" },
  cancelled: { label: "Cancelled", cls: "bg-slate-50 text-slate-500 border-slate-200", bar: "border-l-slate-300" },
};
const StatusBadge = ({ status }) => {
  const s = STATUS[status] || { label: status, cls: "bg-slate-50 text-slate-600 border-slate-200" };
  return <span className={`inline-flex text-xs font-bold border rounded-full px-2.5 py-1 whitespace-nowrap ${s.cls}`}>{s.label}</span>;
};

const toast = (title) => Swal.fire({ toast: true, position: "top-end", icon: "success", title, showConfirmButton: false, timer: 2200 });
async function run(fn, ok, failTitle = "Could not complete") {
  try {
    const out = await fn();
    if (ok) toast(typeof ok === "function" ? ok(out) : ok);
    return true;
  } catch (err) {
    Swal.fire(failTitle, errMsg(err, "Something went wrong"), "error");
    return false;
  }
}

// drawer (default): opens from the right like the other order / transfer drawers (the card has a max-w-* class, which the global
// "Drawers" CSS turns into a side drawer). drawer={false}: a small centred popup on top (the serial-number picker).
function Modal({ title, subtitle, onClose, children, footer, z = "z-50", drawer = true }) {
  return (
    <div className={`fixed inset-0 ${z} bg-slate-900/50 flex items-center justify-center p-3`} {...(drawer ? {} : { "data-no-drawer": "" })} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`bg-white rounded-3xl shadow-2xl ${drawer ? "w-full max-w-6xl" : "w-[min(1320px,98vw)]"} max-h-[95vh] flex flex-col`}>
        <div className="flex items-start justify-between gap-4 px-6 py-4 border-b border-slate-200">
          <div>
            <h3 className="text-lg font-black text-slate-800">{title}</h3>
            {subtitle && <p className="text-sm text-slate-500 mt-0.5">{subtitle}</p>}
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500"><X size={20} /></button>
        </div>
        <div className="p-6 overflow-y-auto flex-1">{children}</div>
        {footer && <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 rounded-b-3xl flex flex-wrap items-center justify-end gap-2">{footer}</div>}
      </div>
    </div>
  );
}

const Field = ({ label, children, className = "" }) => (
  <label className={`block text-sm font-semibold text-slate-700 ${className}`}>{label}<div className="mt-1.5 font-normal">{children}</div></label>
);

/** Search the company's items by name; calls onPick with the chosen one. */
function ItemSearch({ onPick, trackable = null, placeholder = "Search item or model (type 2 letters)...", autoFocus = false }) {
  const [q, setQ] = useState("");
  const [rows, setRows] = useState([]);
  const [busy, setBusy] = useState(false);
  const [searched, setSearched] = useState(false);
  const timer = useRef(null);
  const type = (v) => {
    setQ(v);
    clearTimeout(timer.current);
    if (v.trim().length < 2) { setRows([]); setSearched(false); return; }
    timer.current = setTimeout(async () => {
      setBusy(true);
      try {
        const r = await svc.searchItems(v.trim());
        setRows(trackable === null ? r : r.filter((x) => x.isTrackable === trackable));
      } catch { setRows([]); } finally { setBusy(false); setSearched(true); }
    }, 300);
  };
  return (
    <div className="relative">
      <div className="relative">
        <Search size={17} className="absolute left-3.5 top-3.5 text-slate-400" />
        <input value={q} autoFocus={autoFocus} onChange={(e) => type(e.target.value)} placeholder={placeholder} className={`${inp} pl-10`} />
        {busy && <Loader2 size={17} className="absolute right-3.5 top-3.5 animate-spin text-slate-400" />}
      </div>
      {(rows.length > 0 || (searched && !busy && q.trim().length >= 2)) && (
        <div className="absolute z-30 mt-1.5 w-full max-h-96 overflow-y-auto bg-white border border-slate-200 rounded-2xl shadow-xl py-1.5">
          {rows.length === 0 && <p className="px-4 py-3 text-sm text-slate-500">No item found.</p>}
          {rows.map((r) => (
            <button key={r.itemVariantId} type="button" onClick={() => { onPick(r); setQ(""); setRows([]); setSearched(false); }} className="w-full text-left px-4 py-3 hover:bg-indigo-50 flex items-center justify-between gap-4 border-b border-slate-50 last:border-0">
              <span className="text-[15px]"><b className="text-slate-800">{r.itemName}</b> <span className="text-slate-500">{r.variantName}</span>{r.isTrackable && <span className="ml-2 text-[11px] font-bold bg-violet-50 text-violet-700 border border-violet-200 rounded-md px-1.5 py-0.5">Serial</span>}</span>
              <span className={`text-sm font-semibold whitespace-nowrap ${r.available > 0 ? "text-emerald-600" : "text-red-500"}`}>In stock: {r.available}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- new / edit transfer
function SerialPicker({ line, onClose, onChange }) {
  const [rows, setRows] = useState(null);
  const [sel, setSel] = useState(new Set(line.serialIds));
  const [q, setQ] = useState("");
  const [lookup, setLookup] = useState(null); // where a searched serial is when it is not in the list (not available to transfer)
  useEffect(() => { svc.serials(line.itemVariantId).then(setRows).catch((e) => { setRows([]); Swal.fire("Could not load", errMsg(e, "Failed"), "error"); }); }, [line.itemVariantId]);
  // Serials already picked on this (returned) transfer are back in stock, so they are in the list again.
  const shown = (rows || []).filter((r) => !q || r.serialNumber.toLowerCase().includes(q.toLowerCase()));
  // A serial typed in the search that is not among the available ones: say where it is and what happened to it, instead of showing nothing.
  useEffect(() => {
    const term = q.trim();
    if (rows === null || term.length < 3 || shown.length > 0) { setLookup(null); return undefined; }
    let alive = true;
    const t = setTimeout(() => { svc.serialLookup(term).then((r) => { if (alive) setLookup(r || []); }).catch(() => { if (alive) setLookup([]); }); }, 400);
    return () => { alive = false; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, rows]);
  const toggle = (id) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  return (
    <Modal z="z-[60]" drawer={false} title={`Pick serial numbers`} subtitle={`${line.itemName} ${line.variantName || ""}`} onClose={onClose}
      footer={<>
        <span className="mr-auto text-sm font-semibold text-slate-600">{sel.size} selected{rows ? ` of ${rows.length}` : ""}</span>
        <button className={`${btn} border border-slate-300 bg-white`} onClick={onClose}>Cancel</button>
        <button className={`${btn} bg-indigo-600 text-white`} onClick={() => { onChange([...sel]); onClose(); }}>Done</button>
      </>}>
      {rows === null ? <Loader2 className="animate-spin" /> : (
        <>
          <div className="flex flex-wrap gap-2 mb-4">
            <div className="flex-1 min-w-[220px]"><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search serial..." className={inp} /></div>
            <button className={`${btn} border border-slate-300 bg-white whitespace-nowrap`} onClick={() => setSel(new Set([...sel, ...shown.map((r) => r.serialId)]))}>Select shown</button>
            <button className={`${btn} border border-slate-300 bg-white whitespace-nowrap`} onClick={() => setSel(new Set())}>Clear</button>
          </div>
          {rows.length === 0 && <p className="text-sm text-slate-500">No serial numbers are available for this item.</p>}
          {lookup && shown.length === 0 && (
            <div className="mb-4 space-y-2">
              {lookup.length === 0 ? <p className="text-sm text-slate-500">No serial matching &ldquo;{q}&rdquo; was found in this company.</p> : lookup.map((s) => (
                <div key={s.serialNumber} className="rounded-xl border border-amber-200 bg-amber-50 p-3.5">
                  <p className="font-mono text-sm font-bold text-slate-800">{s.serialNumber} <span className="ml-1 rounded-full bg-amber-200 px-2 py-0.5 text-[11px] font-bold text-amber-900">{s.status || "Unknown"}</span></p>
                  <p className="text-xs text-slate-600">{s.item}{s.godown ? ` · ${s.godown}` : ""}{s.stockedOn ? ` · stocked ${new Date(s.stockedOn).toLocaleDateString("en-IN")}` : ""}</p>
                  <p className="mt-1 text-xs font-semibold text-amber-900">{s.available ? "This serial is available, but it belongs to another item." : "Not available to transfer."}</p>
                  {s.history.length > 0 && (
                    <ul className="mt-2 space-y-1 border-t border-amber-200 pt-2">
                      {s.history.map((h, i) => <li key={i} className="text-xs text-slate-700"><b>{h.title}</b>{h.detail ? <span className="text-slate-500"> &mdash; {h.detail}</span> : null}</li>)}
                    </ul>
                  )}
                </div>
              ))}
            </div>
          )}
          <div className="grid gap-2 grid-cols-2 md:grid-cols-4 lg:grid-cols-6">
            {shown.map((r) => (
              <label key={r.serialId} className={`flex items-center gap-2.5 px-3 py-2.5 text-sm border rounded-xl cursor-pointer ${sel.has(r.serialId) ? "bg-indigo-50 border-indigo-300" : "border-slate-200 hover:bg-slate-50"}`}>
                <input type="checkbox" checked={sel.has(r.serialId)} onChange={() => toggle(r.serialId)} className="w-4 h-4" />
                <span className="font-mono truncate">{r.serialNumber}</span>
              </label>
            ))}
          </div>
        </>
      )}
    </Modal>
  );
}

function TransferForm({ existing, onClose, onSaved }) {
  const [companies, setCompanies] = useState([]);
  const [to, setTo] = useState(existing?.toCompanyGuid || "");
  const [remark, setRemark] = useState(existing?.remark || "");
  const [lines, setLines] = useState(() => (existing?.items || []).map((i) => ({ itemVariantId: i.itemVariantId, itemName: i.itemName, variantName: i.variantName, isTrackable: !!i.isSerialized, qty: i.qty, serialIds: i.serials.map((s) => s.serialId), available: null })));
  const [picking, setPicking] = useState(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => { svc.companies().then(setCompanies).catch(() => setCompanies([])); }, []);

  const add = (r) => {
    if (lines.some((l) => l.itemVariantId === r.itemVariantId)) { Swal.fire("Already added", "This item is already in the list.", "info"); return; }
    setLines([...lines, { itemVariantId: r.itemVariantId, itemName: r.itemName, variantName: r.variantName, isTrackable: r.isTrackable, qty: 1, serialIds: [], available: r.available }]);
  };
  const patch = (idx, p) => setLines(lines.map((l, i) => (i === idx ? { ...l, ...p } : l)));
  const totalPcs = lines.reduce((s, l) => s + (l.isTrackable ? l.serialIds.length : Number(l.qty) || 0), 0);

  const inFlight = useRef(false); // a fast double click must not run the save (and the send) twice
  const save = async (andSend) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setSaving(true);
    const payload = { toCompanyGuid: to, remark, lines: lines.map((l) => ({ itemVariantId: l.itemVariantId, qty: l.isTrackable ? l.serialIds.length : Number(l.qty), serialIds: l.isTrackable ? l.serialIds : undefined })) };
    let guid = existing?.guid;
    const ok = await run(async () => {
      const r = existing ? await svc.update(existing.guid, payload) : await svc.create(payload);
      guid = r.guid;
      if (andSend) await svc.send(guid);
    }, andSend ? "Saved and sent to Billing. Stock is on hold." : "Draft saved");
    setSaving(false);
    inFlight.current = false;
    // A draft that saved but could not be sent stays a draft; refresh the list either way.
    if (ok || guid) onSaved();
    if (ok) onClose();
  };

  return (
    <Modal title={existing ? `Edit ${existing.transferNo}` : "New C-S transfer"} subtitle="Choose the company, add the items, then send it to Billing." onClose={onClose}
      footer={<>
        <span className="mr-auto text-sm font-semibold text-slate-600">{lines.length} item(s) · {totalPcs} pcs</span>
        <button className={`${btn} border border-slate-300 bg-white`} onClick={onClose}>Close</button>
        <button className={`${btn} bg-slate-700 text-white`} disabled={saving} onClick={() => save(false)}>{saving ? <Loader2 size={15} className="animate-spin" /> : null} Save draft</button>
        <button className={`${btn} bg-indigo-600 text-white`} disabled={saving} onClick={() => save(true)}><Send size={15} /> Save & send to Billing</button>
      </>}>
      {existing?.returnReason && (
        <div className="mb-5 p-4 rounded-2xl bg-red-50 border border-red-200 text-sm text-red-800 flex gap-2.5"><AlertTriangle size={18} className="mt-0.5 shrink-0" /><span><b>Returned by {existing.toCompany}:</b> {existing.returnReason}</span></div>
      )}
      <div className="grid md:grid-cols-2 gap-5 mb-6">
        <Field label="Transfer to company *">
          <select value={to} onChange={(e) => setTo(e.target.value)} className={inp}>
            <option value="">Select company...</option>
            {companies.map((c) => <option key={c.guid} value={c.guid}>{c.name}</option>)}
          </select>
        </Field>
        <Field label="Remark (optional)"><input value={remark} onChange={(e) => setRemark(e.target.value)} className={inp} maxLength={500} placeholder="For example: stock for the Pune branch" /></Field>
      </div>

      <p className="text-sm font-bold text-slate-700 mb-2">Add items</p>
      <ItemSearch onPick={add} />

      <div className={`${card} mt-5 overflow-hidden min-h-[220px]`}>
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-slate-600"><tr><th className="text-left px-4 py-3 w-12">#</th><th className="text-left px-4 py-3">Item</th><th className="text-left px-4 py-3 w-72">Quantity / Serial numbers</th><th className="w-14" /></tr></thead>
          <tbody>
            {lines.length === 0 && <tr><td colSpan={4} className="px-4 py-16 text-center text-slate-400">Search above and add the items to transfer.</td></tr>}
            {lines.map((l, i) => (
              <tr key={l.itemVariantId} className="border-t border-slate-100">
                <td className="px-4 py-3 text-slate-400">{i + 1}</td>
                <td className="px-4 py-3 text-[15px]"><b className="text-slate-800">{l.itemName}</b> <span className="text-slate-500">{l.variantName}</span>{l.isTrackable && <span className="ml-2 text-[11px] font-bold bg-violet-50 text-violet-700 border border-violet-200 rounded-md px-1.5 py-0.5">Serial</span>}{l.available !== null && <span className="ml-3 text-xs text-slate-400">in stock {l.available}</span>}</td>
                <td className="px-4 py-3">
                  {l.isTrackable ? (
                    <button className={`${btn} border w-full ${l.serialIds.length ? "border-emerald-300 bg-emerald-50 text-emerald-700" : "border-violet-300 text-violet-700 bg-white"}`} onClick={() => setPicking(i)}>{l.serialIds.length ? `${l.serialIds.length} serial(s) picked, change` : "Pick serial numbers"}</button>
                  ) : (
                    <input type="number" min={1} value={l.qty} onChange={(e) => patch(i, { qty: e.target.value })} className={`${inp} w-32`} />
                  )}
                </td>
                <td className="px-3"><button onClick={() => setLines(lines.filter((_, k) => k !== i))} title="Remove" className="p-2 text-red-500 hover:bg-red-50 rounded-lg"><Trash2 size={17} /></button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-4 text-sm text-slate-500 bg-slate-50 border border-slate-200 rounded-xl px-4 py-3">When you send to Billing, these items are taken out of your stock and held for this transfer. Cancelling puts them back.</p>
      {picking !== null && <SerialPicker line={lines[picking]} onClose={() => setPicking(null)} onChange={(ids) => patch(picking, { serialIds: ids })} />}
    </Modal>
  );
}

// ---------------------------------------------------------------- items (read only)
function ItemsTable({ t }) {
  return (
    <div className={`${card} overflow-hidden`}>
      <table className="w-full text-sm">
        <thead className="bg-slate-50 text-slate-600"><tr><th className="text-left px-4 py-3 w-12">#</th><th className="text-left px-4 py-3">Item</th><th className="text-right px-4 py-3 w-24">Qty</th><th className="text-right px-4 py-3 w-36">Price</th><th className="text-left px-4 py-3">Serial numbers</th></tr></thead>
        <tbody>
          {t.items.map((i, k) => (
            <tr key={i.guid} className="border-t border-slate-100 align-top">
              <td className="px-4 py-3 text-slate-400">{k + 1}</td>
              <td className="px-4 py-3 text-[15px]"><b className="text-slate-800">{i.itemName}</b> <span className="text-slate-500">{i.variantName}</span></td>
              <td className="px-4 py-3 text-right font-semibold">{i.qty}</td>
              <td className="px-4 py-3 text-right">{i.price != null ? money(i.price) : "-"}</td>
              <td className="px-4 py-3 font-mono text-xs text-slate-600">{i.serials.map((s) => s.serialNumber).join(", ") || "-"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ---------------------------------------------------------------- billing
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const partyName = (p) => p.found?.name || p.found?.gstin || "";

/** What was read from the invoice, and whether it names the right companies. */
function InvoiceReport({ report }) {
  const { checks } = report;
  const buyer = checks.buyer;
  const seller = checks.seller;
  const box = (tone, children) => {
    const cls = { ok: "bg-emerald-50 border-emerald-200 text-emerald-800", bad: "bg-red-50 border-red-300 text-red-800", warn: "bg-amber-50 border-amber-200 text-amber-800" }[tone];
    return <div className={`flex gap-2.5 items-start text-sm border rounded-xl px-4 py-3 ${cls}`}>{children}</div>;
  };
  return (
    <div className="mb-5 space-y-2">
      {buyer.status === "match" && box("ok", <><Check size={17} className="mt-0.5 shrink-0" /><span>Invoice is addressed to <b>{checks.expected.buyer.name}</b>, the company this stock is going to{buyer.by === "gstin" ? " (GSTIN matches)" : buyer.by === "ship-to" ? " (as the ship-to party)" : " (name matches)"}.</span></>)}
      {buyer.status === "mismatch" && box("bad", <><AlertTriangle size={17} className="mt-0.5 shrink-0" /><span><b>Wrong company?</b> The invoice is addressed to <b>{partyName(buyer)}</b>{buyer.other ? <> (that is your company <b>{buyer.other}</b>)</> : null}, but this transfer goes to <b>{checks.expected.buyer.name}</b>. Check the invoice and the company chosen for this transfer.</span></>)}
      {buyer.status === "unknown" && box("warn", <><AlertTriangle size={17} className="mt-0.5 shrink-0" /><span>The company the invoice is addressed to could not be read. Check it yourself: it should be <b>{checks.expected.buyer.name}</b>.</span></>)}
      {seller.status === "mismatch" && box("warn", <><AlertTriangle size={17} className="mt-0.5 shrink-0" /><span>The invoice is issued by <b>{partyName(seller)}</b>, but the sender is <b>{checks.expected.seller.name}</b>.</span></>)}
      {report.invoice.totalAmount !== null && <p className="text-xs text-slate-500 px-1">Invoice total read: <b>{money(report.invoice.totalAmount)}</b> (includes tax). The prices below are before tax.</p>}
    </div>
  );
}

function BillingSection({ t, onDone }) {
  const [invoiceNo, setInvoiceNo] = useState(t.invoiceNo || "");
  const [invoiceDate, setInvoiceDate] = useState(t.invoiceDate ? String(t.invoiceDate).slice(0, 10) : new Date().toISOString().slice(0, 10));
  const [prices, setPrices] = useState(() => Object.fromEntries(t.items.map((i) => [i.guid, i.price ?? ""])));
  const [files, setFiles] = useState({});
  const [saving, setSaving] = useState(false);
  const [reading, setReading] = useState(false);
  const [report, setReport] = useState(null); // what was read from the invoice: { invoice, checks, itemMatches }
  const [readError, setReadError] = useState("");
  const [fromInvoice, setFromInvoice] = useState(new Set()); // item guids whose price came from the invoice
  const total = t.items.reduce((s, i) => s + (Number(prices[i.guid]) || 0) * i.qty, 0);
  const matchOf = (guid) => report?.itemMatches?.find((m) => m.itemGuid === guid);

  // The invoice is read as soon as it is chosen: number, date and prices are filled in, and the company on it is checked.
  const readInvoice = async (f) => {
    setReport(null); setReadError("");
    if (!f) return;
    setReading(true);
    try {
      const r = await svc.readInvoice(t.guid, f);
      setReport(r);
      if (r.invoice.invoiceNumber) setInvoiceNo(r.invoice.invoiceNumber);
      if (r.invoice.invoiceDate) setInvoiceDate(r.invoice.invoiceDate);
      const got = new Set();
      const next = { ...prices };
      for (const m of r.itemMatches) if (m.matched && m.price !== null) { next[m.itemGuid] = String(m.price); got.add(m.itemGuid); }
      setPrices(next);
      setFromInvoice(got);
    } catch (err) {
      setReadError(errMsg(err, "The invoice could not be read. Fill the details by hand."));
    } finally {
      setReading(false);
    }
  };
  const file = (key, current) => (
    <div className="flex items-center gap-3 flex-wrap">
      <input type="file" accept="application/pdf,image/*" onChange={(e) => { const f = e.target.files?.[0] || null; setFiles({ ...files, [key]: f }); if (key === "invoice") readInvoice(f); }} className="text-sm file:mr-3 file:px-4 file:py-2 file:rounded-xl file:border-0 file:bg-slate-100 file:font-semibold hover:file:bg-slate-200" />
      {current && <a className="text-indigo-600 text-sm font-semibold hover:underline" href={`/uploads/${current}`} target="_blank" rel="noreferrer">Current file</a>}
    </div>
  );
  const submit = async () => {
    // The invoice names a different company than the one the stock goes to: make the user confirm it is meant.
    const wrongBuyer = report?.checks?.buyer?.status === "mismatch";
    const wrongSeller = report?.checks?.seller?.status === "mismatch";
    if (wrongBuyer || wrongSeller) {
      const c = report.checks;
      const lines = [];
      if (wrongBuyer) lines.push(`The invoice is addressed to <b>${esc(partyName(c.buyer))}</b>${c.buyer.other ? ` (your company ${esc(c.buyer.other)})` : ""}, but this transfer goes to <b>${esc(c.expected.buyer.name)}</b>.`);
      if (wrongSeller) lines.push(`The invoice is issued by <b>${esc(partyName(c.seller))}</b>, but the sender is <b>${esc(c.expected.seller.name)}</b>.`);
      const ok = await Swal.fire({ icon: "warning", title: "Check the company on the invoice", html: `<div style="text-align:left;font-size:14px">${lines.join("<br/><br/>")}</div>`, showCancelButton: true, confirmButtonText: "Complete billing anyway", cancelButtonText: "Go back", confirmButtonColor: "#d97706" });
      if (!ok.isConfirmed) return;
    }
    const form = new FormData();
    form.append("invoiceNo", invoiceNo);
    form.append("invoiceDate", invoiceDate);
    form.append("prices", JSON.stringify(prices));
    for (const k of ["invoice", "challan", "ewayBill"]) if (files[k]) form.append(k, files[k]);
    setSaving(true);
    const ok = await run(() => svc.bill(t.guid, form), "Billing done");
    setSaving(false);
    if (ok) onDone();
  };
  return (
    <div className="border-2 border-amber-200 bg-amber-50/40 rounded-2xl p-5">
      <div className="flex items-center gap-2 mb-1"><Receipt size={18} className="text-amber-700" /><h4 className="font-black text-slate-800 text-base">C-S Billing</h4></div>
      <p className="text-sm text-slate-500 mb-4">Invoice (file, number and date) and a price for every model are required. Challan and e-way bill are optional.</p>
      {t.returnReason && <div className="mb-4 p-3 rounded-xl bg-red-50 border border-red-200 text-sm text-red-800"><b>Came back from {t.toCompany}:</b> {t.returnReason}</div>}
      {reading && <div className="mb-4 flex items-center gap-2 text-sm text-slate-600 bg-white border border-slate-200 rounded-xl px-4 py-3"><Loader2 size={16} className="animate-spin" /> Reading the invoice...</div>}
      {readError && <div className="mb-4 text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-4 py-3">{readError}</div>}
      {report && <InvoiceReport report={report} />}
      <div className="grid md:grid-cols-4 gap-4 mb-5">
        <Field label="Invoice no. *"><input value={invoiceNo} onChange={(e) => setInvoiceNo(e.target.value)} className={inp} /></Field>
        <Field label="Invoice date *"><input type="date" value={invoiceDate} onChange={(e) => setInvoiceDate(e.target.value)} className={inp} /></Field>
        <Field label="Invoice file *" className="md:col-span-2">{file("invoice", t.invoiceFile)}</Field>
        <Field label="Challan (optional)" className="md:col-span-2">{file("challan", t.challanFile)}</Field>
        <Field label="E-way bill (optional)" className="md:col-span-2">{file("ewayBill", t.ewayBillFile)}</Field>
      </div>
      <div className={`${card} overflow-hidden`}>
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-slate-600"><tr><th className="text-left px-4 py-3">Model</th><th className="text-right px-4 py-3 w-24">Qty</th><th className="text-left px-4 py-3 w-48">Price per unit (₹) *</th><th className="text-right px-4 py-3 w-40">Amount</th></tr></thead>
          <tbody>
            {t.items.map((i) => (
              <tr key={i.guid} className="border-t border-slate-100 align-top">
                <td className="px-4 py-3 text-[15px]"><b className="text-slate-800">{i.itemName}</b> <span className="text-slate-500">{i.variantName}</span>
                  {i.serials.length > 0 && <div className="mt-1 font-mono text-xs text-slate-500">{i.serials.map((s) => s.serialNumber).join(", ")}</div>}
                  {report && !matchOf(i.guid)?.matched && <div className="mt-1 text-xs text-amber-700">No matching line found on the invoice: enter the price yourself.</div>}
                  {matchOf(i.guid)?.qtyDiffers && <div className="mt-1 text-xs text-red-600 font-semibold">Invoice quantity is {matchOf(i.guid).invoiceQty}, but {i.qty} is being transferred.</div>}
                </td>
                <td className="px-4 py-3 text-right font-semibold">{i.qty}</td>
                <td className="px-4 py-3"><input type="number" min={0} step="0.01" value={prices[i.guid]} onChange={(e) => { setPrices({ ...prices, [i.guid]: e.target.value }); setFromInvoice((s) => { const n = new Set(s); n.delete(i.guid); return n; }); }} className={inp} placeholder="0.00" />{fromInvoice.has(i.guid) && <div className="mt-1 text-[11px] font-semibold text-emerald-600">From the invoice</div>}</td>
                <td className="px-4 py-3 text-right font-semibold">{money((Number(prices[i.guid]) || 0) * i.qty)}</td>
              </tr>
            ))}
            <tr className="border-t border-slate-200 bg-slate-50 font-black"><td className="px-4 py-3" colSpan={3}>Total</td><td className="px-4 py-3 text-right">{money(total)}</td></tr>
          </tbody>
        </table>
      </div>
      <div className="mt-4 flex justify-end"><button disabled={saving} onClick={submit} className={`${btn} bg-amber-600 text-white`}>{saving ? <Loader2 size={15} className="animate-spin" /> : <Check size={15} />} Complete billing</button></div>
    </div>
  );
}

// ---------------------------------------------------------------- receiver check + approve
function ApproveSection({ t, onDone }) {
  const [match, setMatch] = useState(() => Object.fromEntries(t.items.map((i) => [i.guid, i.suggested ? { id: i.suggested.itemVariantId, label: `${i.suggested.itemName} ${i.suggested.variantName}` } : null])));
  const [changing, setChanging] = useState(null);
  const [saving, setSaving] = useState(false);
  const allSerials = t.items.flatMap((i) => i.serials);
  const unmatched = t.items.filter((i) => !match[i.guid]).length;

  const approve = async () => {
    const mapping = Object.fromEntries(Object.entries(match).filter(([, v]) => v).map(([k, v]) => [k, v.id]));
    setSaving(true);
    const ok = await run(() => svc.approve(t.guid, { mapping }), "Approved. Stock added.");
    setSaving(false);
    if (ok) onDone();
  };
  const reject = async () => {
    const r = await Swal.fire({
      title: "Reject this transfer?", text: "The stock goes back to the sender and Billing will see your reason.", input: "textarea", inputPlaceholder: "Reason (for example: serial SN3 not in the box)",
      showCancelButton: true, confirmButtonText: "Reject", confirmButtonColor: "#dc2626", inputValidator: (v) => (!v?.trim() ? "Write the reason." : null),
    });
    if (!r.isConfirmed) return;
    setSaving(true);
    const ok = await run(() => svc.reject(t.guid, r.value), "Rejected. Stock went back to the sender.");
    setSaving(false);
    if (ok) onDone();
  };

  return (
    <div className="border-2 border-sky-200 bg-sky-50/40 rounded-2xl p-5">
      <div className="flex items-center gap-2 mb-1"><PackageCheck size={18} className="text-sky-700" /><h4 className="font-black text-slate-800 text-base">Check what you received</h4></div>
      <p className="text-sm text-slate-500 mb-4">Confirm the matching item of your Item Master for every line. If anything is wrong, reject with a reason.</p>
      <div className="space-y-4">
        {t.items.map((i, k) => (
          <div key={i.guid} className={`${card} p-4`}>
            <div className="grid md:grid-cols-[1fr_auto_1fr] gap-4 items-center">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wide text-slate-400">Sent ({k + 1})</p>
                <p className="text-[15px]"><b className="text-slate-800">{i.itemName}</b> <span className="text-slate-500">{i.variantName}</span></p>
                <p className="text-sm text-slate-500 mt-0.5"><b className="text-slate-700">{i.qty}</b> pcs @ {money(i.price)} = <b className="text-slate-700">{money(Number(i.price || 0) * i.qty)}</b></p>
              </div>
              <ArrowRightLeft size={18} className="text-slate-300 hidden md:block" />
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wide text-slate-400">Your item</p>
                {match[i.guid] && changing !== i.guid ? (
                  <div className="flex items-center gap-3 flex-wrap">
                    <span className="inline-flex items-center gap-1.5 text-[15px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-1.5"><Check size={15} />{match[i.guid].label}</span>
                    <button className="text-indigo-600 text-sm font-semibold hover:underline" onClick={() => setChanging(i.guid)}>Change</button>
                  </div>
                ) : (
                  <div className="flex items-start gap-2">
                    <div className="flex-1"><ItemSearch trackable={!!i.isSerialized} placeholder="Search your item to match..." onPick={(r) => { setMatch({ ...match, [i.guid]: { id: r.itemVariantId, label: `${r.itemName} ${r.variantName}` } }); setChanging(null); }} /></div>
                    {changing === i.guid && <button className="text-slate-500 text-sm font-semibold mt-2.5" onClick={() => setChanging(null)}>Cancel</button>}
                  </div>
                )}
              </div>
            </div>
            {!!i.isSerialized && i.serials.length > 0 && (
              <details className="mt-4 pt-4 border-t border-slate-100">
                <summary className="cursor-pointer text-sm font-semibold text-slate-500">{i.serials.length} serial numbers in this transfer</summary>
                <div className="mt-2 grid gap-2 grid-cols-2 md:grid-cols-4 lg:grid-cols-6">
                  {i.serials.map((s) => (
                    <span key={s.guid} className="px-3 py-2 text-sm border border-slate-200 rounded-xl font-mono truncate">{s.serialNumber}</span>
                  ))}
                </div>
              </details>
            )}
          </div>
        ))}
      </div>
      <div className="mt-5 flex flex-wrap items-center justify-end gap-3">
        <span className="mr-auto text-sm text-slate-500">
          {unmatched > 0 ? <span className="text-red-600 font-semibold">{unmatched} line(s) still need your item. </span> : null}
          {allSerials.length ? `${allSerials.length} serial numbers in this transfer` : "No serial numbers in this transfer"}
        </span>
        <button disabled={saving} onClick={reject} className={`${btn} border border-red-300 text-red-700 bg-white`}>Reject</button>
        <button disabled={saving} onClick={approve} className={`${btn} bg-emerald-600 text-white`}>{saving ? <Loader2 size={15} className="animate-spin" /> : <PackageCheck size={15} />} Approve & add to stock</button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- detail
function FileLink({ label, name }) {
  return <a href={`/uploads/${name}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-sm font-semibold text-indigo-700 bg-indigo-50 border border-indigo-100 hover:bg-indigo-100 rounded-xl px-3 py-1.5"><FileText size={15} />{label}</a>;
}

const Info = ({ icon: Icon, label, children }) => (
  <div className={`${card} px-4 py-3 flex items-start gap-3`}>
    <div className="p-2 rounded-xl bg-slate-100 text-slate-500"><Icon size={17} /></div>
    <div className="min-w-0"><p className="text-[11px] font-bold uppercase tracking-wide text-slate-400">{label}</p><div className="text-[15px] font-semibold text-slate-800 truncate">{children}</div></div>
  </div>
);

function Detail({ id, flags, onClose, onChanged, onEdit }) {
  const [t, setT] = useState(null);
  const [err, setErr] = useState("");
  const load = useCallback(async () => {
    try { setT(await svc.get(id)); setErr(""); } catch (e) { setErr(errMsg(e, "Could not load")); }
  }, [id]);
  useEffect(() => { load(); }, [load]);
  const changed = () => { onChanged(); load(); };

  // One action at a time: a double click used to send the same transfer twice (the second answered "already with Billing").
  // After any failure the transfer is reloaded, so the buttons match its real status.
  const busy = useRef(false);
  const act = async (fn, ok) => {
    if (busy.current) return;
    busy.current = true;
    try { if (await run(fn, ok)) changed(); else load(); } finally { busy.current = false; }
  };
  const send = () => act(() => svc.send(t.guid), "Sent to Billing. Stock is on hold.");
  const cancel = async () => {
    const r = await Swal.fire({ title: "Cancel this transfer?", text: t.status === "with_billing" ? "The held stock goes back." : "The draft will be closed.", icon: "warning", showCancelButton: true, confirmButtonText: "Cancel transfer", confirmButtonColor: "#dc2626" });
    if (r.isConfirmed) await act(() => svc.cancel(t.guid), "Transfer cancelled");
  };
  const remove = async () => {
    if (!(await confirmSoftDelete({ title: `Delete ${t.transferNo}?`, text: "It is hidden from the list. You can restore it later from Deleted." }))) return;
    if (busy.current) return;
    busy.current = true;
    try { if (await run(() => svc.remove(t.guid), "Transfer deleted")) { onChanged(); onClose(); } else load(); } finally { busy.current = false; }
  };
  const restore = () => act(() => svc.restore(t.guid), "Transfer restored");

  const mine = t?.side === "from";
  const showBilling = t && mine && t.status === "with_billing" && flags.canBilling;
  const showApprove = t && !mine && t.status === "awaiting_approval" && flags.canApprove;
  return (
    <Modal title={t ? t.transferNo : "Transfer"} subtitle={t ? `${t.fromCompany}  →  ${t.toCompany}` : ""} onClose={onClose}
      footer={t && mine && (
        <>
          {t.deletedAt && flags.canDelete && <button className={`${btn} border border-emerald-300 text-emerald-700 bg-white`} onClick={restore}>Restore</button>}
          {!t.deletedAt && DELETABLE.includes(t.status) && flags.canDelete && <button className={`${btn} border border-red-300 text-red-700 bg-white mr-auto`} onClick={remove}><Trash2 size={15} /> Delete</button>}
          {!t.deletedAt && ["draft", "returned"].includes(t.status) && <button className={`${btn} border border-slate-300 bg-white`} onClick={() => onEdit(t)}><Pencil size={15} /> Edit</button>}
          {!t.deletedAt && ["draft", "returned", "with_billing"].includes(t.status) && <button className={`${btn} border border-red-300 text-red-700 bg-white`} onClick={cancel}>Cancel transfer</button>}
          {!t.deletedAt && ["draft", "returned"].includes(t.status) && <button className={`${btn} bg-indigo-600 text-white`} onClick={send}><Send size={15} /> Send to Billing</button>}
        </>
      )}>
      {!t && !err && <Loader2 className="animate-spin" />}
      {err && <p className="text-red-600 text-sm">{err}</p>}
      {t && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center gap-3">
            <StatusBadge status={t.status} />
            {t.deletedAt && <span className="text-sm font-semibold text-red-600">{deletedNote(t)}</span>}
            <span className="ml-auto flex flex-wrap items-center gap-2">
              {t.invoiceFile && <FileLink label="Invoice" name={t.invoiceFile} />}
              {t.challanFile && <FileLink label="Challan" name={t.challanFile} />}
              {t.ewayBillFile && <FileLink label="E-way bill" name={t.ewayBillFile} />}
            </span>
          </div>

          <div className="grid gap-3 grid-cols-1 md:grid-cols-2 xl:grid-cols-4">
            <Info icon={Building2} label="Items">{t.items.length} item{t.items.length === 1 ? "" : "s"} · {t.items.reduce((n, i) => n + i.qty, 0)} pcs</Info>
            <Info icon={CalendarDays} label="Created">{timeOf(t.createdAt)} · {t.createdBy || "-"}</Info>
            <Info icon={Receipt} label="Invoice">{t.invoiceNo ? `${t.invoiceNo} · ${dateOf(t.invoiceDate)}` : "Not billed yet"}</Info>
            <Info icon={IndianRupee} label="Value">{Number(t.totalValue) > 0 ? money(t.totalValue) : "-"}</Info>
          </div>

          {t.remark && <p className="text-sm text-slate-600 bg-slate-50 border border-slate-200 rounded-xl px-4 py-3">Remark: {t.remark}</p>}
          {t.returnReason && t.status === "returned" && (
            <div className="p-4 rounded-2xl bg-red-50 border border-red-200 text-sm text-red-800 flex gap-2.5"><AlertTriangle size={18} className="mt-0.5 shrink-0" /><span><b>Rejected by {t.toCompany}</b> ({timeOf(t.returnedAt)}): {t.returnReason}</span></div>
          )}

          {showBilling && <BillingSection t={t} onDone={changed} />}
          {showApprove && <ApproveSection t={t} onDone={changed} />}
          {!showBilling && !showApprove && <ItemsTable t={t} />}

          {mine && t.status === "with_billing" && !flags.canBilling && <p className="text-sm text-amber-700 bg-amber-50 border border-amber-200 rounded-xl p-4">Waiting for Billing to add the invoice and prices.</p>}
          {!mine && t.status === "awaiting_approval" && !flags.canApprove && <p className="text-sm text-sky-700 bg-sky-50 border border-sky-200 rounded-xl p-4">Waiting for a user with approval permission to check and approve.</p>}
          {mine && t.status === "awaiting_approval" && <p className="text-sm text-sky-700 bg-sky-50 border border-sky-200 rounded-xl p-4">Billing is done. {t.toCompany} has to check and approve it.</p>}

          <div>
            <h4 className="text-sm font-black text-slate-700 mb-2">History</h4>
            <ul className="text-sm space-y-1.5 border-l-2 border-slate-200 pl-4">
              {t.events.map((e, k) => (
                <li key={k} className="flex flex-wrap gap-x-3 text-slate-600"><span className="text-slate-400 w-36 shrink-0">{timeOf(e.createdAt)}</span><span className="font-semibold capitalize">{e.action.replace(/_/g, " ")}</span>{e.detail && <span className="text-slate-500">{e.detail}</span>}<span className="text-slate-400 ml-auto">{e.byUser}</span></li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </Modal>
  );
}

// ---------------------------------------------------------------- list
const OUT_CHIPS = ["draft", "with_billing", "awaiting_approval", "received", "returned", "cancelled"];
const IN_CHIPS = ["awaiting_approval", "received", "returned"];

// Each tab is its own page (see the C-S Transfer submenu): "out" = Sent by us, "billing" = Billing, "in" = Coming to us.
const PAGES = {
  out: { title: "Sent by us", text: "Transfers this company sends to another company." },
  billing: { title: "C-S Billing", text: "Transfers waiting for the invoice, challan / e-way bill and the price of every model." },
  in: { title: "Coming to us", text: "Transfers other companies sent to this company. Check what arrived, then approve or reject." },
};

export default function StockTransfer({ tab = "out" }) {
  const user = getStoredUser();
  const isAdmin = user?.role?.toLowerCase() === "admin";
  const flags = {
    canBilling: isAdmin || !!user?.permissions?.includes("billing") || !!user?.allow_edit_billing,
    canApprove: isAdmin || !!user?.allow_approve_stock_transfer,
    canDelete: canDeleteEcom("stockTransfer"),
  };
  const [status, setStatus] = useState("");
  const [showDeleted, setShowDeleted] = useState(false);
  const [rowBusy, setRowBusy] = useState("");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [data, setData] = useState({ rows: [], total: 0, counts: {} });
  const [loading, setLoading] = useState(false);
  const [openId, setOpenId] = useState(null);
  const [form, setForm] = useState(null); // null | {} (new) | transfer (edit)
  const [version, setVersion] = useState(0);

  const dir = tab === "in" ? "in" : "out";
  const effStatus = tab === "billing" ? "with_billing" : status;

  useEffect(() => {
    let alive = true;
    setLoading(true);
    svc.list({ dir, status: effStatus, q, deleted: showDeleted && tab === "out", page, pageSize })
      .then((r) => { if (alive) setData(r); })
      .catch((e) => { if (alive) { setData({ rows: [], total: 0, counts: {} }); Swal.fire("Could not load", errMsg(e, "Failed"), "error"); } })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [dir, effStatus, q, showDeleted, tab, page, pageSize, version]);

  const reload = () => setVersion((v) => v + 1);

  const removeRow = async (r) => {
    if (!(await confirmSoftDelete({ title: `Delete ${r.transferNo}?`, text: "It is hidden from the list. You can restore it later from Deleted." }))) return;
    setRowBusy(r.guid);
    await run(() => svc.remove(r.guid), "Transfer deleted");
    setRowBusy("");
    reload();
  };
  const restoreRow = async (r) => {
    setRowBusy(r.guid);
    await run(() => svc.restore(r.guid), "Transfer restored");
    setRowBusy("");
    reload();
  };
  const chips = tab === "in" ? IN_CHIPS : OUT_CHIPS;
  const allCount = Object.values(data.counts || {}).reduce((s, n) => s + n, 0);

  return (
    <div className="w-full p-4 md:p-6 space-y-5">
      <div className="flex flex-wrap items-center gap-4">
        <div className="bg-gradient-to-br from-indigo-500 to-purple-600 p-3.5 rounded-2xl shadow-md shadow-indigo-100 text-white"><ArrowRightLeft size={24} /></div>
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-slate-800">{PAGES[tab].title}</h1>
          <p className="text-sm font-medium text-slate-500">{PAGES[tab].text}</p>
        </div>
        {tab === "out" && <button onClick={() => setForm({})} className={`${btn} bg-indigo-600 hover:bg-indigo-700 text-white ml-auto shadow-md shadow-indigo-100`}><Plus size={17} /> New transfer</button>}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        {tab === "out" && flags.canDelete && <DeletedToggle active={showDeleted} count={data.deletedCount || 0} onChange={(v) => { setShowDeleted(v); setStatus(""); setPage(1); }} />}
        <div className="relative ml-auto w-full sm:w-96">
          <Search size={17} className="absolute left-3.5 top-3.5 text-slate-400" />
          <input value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} placeholder="Search transfer no, invoice, item, serial..." className={`${inp} pl-10`} />
        </div>
      </div>

      {tab !== "billing" && !showDeleted && (
        <div className="grid gap-3 grid-cols-2 md:grid-cols-4 xl:grid-cols-7">
          <button onClick={() => { setStatus(""); setPage(1); }} className={`text-left ${card} border-l-4 border-l-indigo-500 px-4 py-3 transition-shadow hover:shadow-md ${status === "" ? "ring-2 ring-indigo-400" : ""}`}>
            <p className="text-xs font-bold text-slate-500">All</p><p className="text-2xl font-black text-slate-800">{allCount}</p>
          </button>
          {chips.map((c) => (
            <button key={c} onClick={() => { setStatus(c); setPage(1); }} className={`text-left ${card} border-l-4 ${STATUS[c].bar} px-4 py-3 transition-shadow hover:shadow-md ${status === c ? "ring-2 ring-indigo-400" : ""}`}>
              <p className="text-xs font-bold text-slate-500">{STATUS[c].label}</p><p className="text-2xl font-black text-slate-800">{data.counts?.[c] || 0}</p>
            </button>
          ))}
        </div>
      )}

      <div className={`${card} overflow-hidden`}>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className="text-left px-4 py-3.5 w-14">#</th>
                <th className="text-left px-4 py-3.5">Transfer</th>
                <th className="text-left px-4 py-3.5">{tab === "in" ? "From" : "To"}</th>
                <th className="text-left px-4 py-3.5">Items</th>
                <th className="text-left px-4 py-3.5">Status</th>
                <th className="text-left px-4 py-3.5">Invoice</th>
                <th className="text-right px-4 py-3.5">Value</th>
                <th className="text-left px-4 py-3.5">{showDeleted ? "Deleted" : "Date"}</th>
                {tab === "out" && flags.canDelete && <th className="w-28" />}
              </tr>
            </thead>
            <tbody>
              {loading && <tr><td colSpan={9} className="px-4 py-12 text-center"><Loader2 className="animate-spin inline text-slate-400" /></td></tr>}
              {!loading && data.rows.length === 0 && <tr><td colSpan={9} className="px-4 py-14 text-center text-slate-400">No transfers here.</td></tr>}
              {!loading && data.rows.map((r, idx) => (
                <tr key={r.guid} onClick={() => setOpenId(r.guid)} className="border-t border-slate-100 hover:bg-indigo-50/40 cursor-pointer">
                  <td className="px-4 py-3.5 text-slate-400">{(page - 1) * pageSize + idx + 1}</td>
                  <td className="px-4 py-3.5 font-bold text-indigo-700">{r.transferNo}</td>
                  <td className="px-4 py-3.5 font-semibold text-slate-700">{tab === "in" ? r.fromCompany : r.toCompany}</td>
                  <td className="px-4 py-3.5 text-slate-600">{r.lineCount} item{r.lineCount === 1 ? "" : "s"} · {r.totalQty} pcs</td>
                  <td className="px-4 py-3.5">
                    <StatusBadge status={r.status} />
                    {(r.status === "returned" || (r.status === "with_billing" && r.returnReason)) && r.returnReason ? <p className="mt-1 text-xs text-red-600 max-w-[260px] truncate" title={r.returnReason}>Reason: {r.returnReason}</p> : null}
                  </td>
                  <td className="px-4 py-3.5 text-slate-600">{r.invoiceNo ? `${r.invoiceNo} · ${dateOf(r.invoiceDate)}` : "-"}</td>
                  <td className="px-4 py-3.5 text-right font-semibold text-slate-700">{Number(r.totalValue) > 0 ? money(r.totalValue) : "-"}</td>
                  <td className="px-4 py-3.5 text-slate-500">{showDeleted ? deletedNote(r) : dateOf(r.createdAt)}</td>
                  {tab === "out" && flags.canDelete && (
                    <td className="px-3 py-2 text-right">
                      {showDeleted ? <RestoreButton busy={rowBusy === r.guid} onClick={() => restoreRow(r)} /> : DELETABLE.includes(r.status) && <DeleteButton busy={rowBusy === r.guid} onClick={() => removeRow(r)} />}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Pagination currentPage={page} pageSize={pageSize} totalRecords={data.total} onPageChange={setPage} onPageSizeChange={(n) => { setPageSize(n); setPage(1); }} />
      </div>

      {form && <TransferForm existing={form.guid ? form : null} onClose={() => setForm(null)} onSaved={reload} />}
      {openId && !form && <Detail id={openId} flags={flags} onClose={() => setOpenId(null)} onChanged={reload} onEdit={(t) => setForm(t)} />}
    </div>
  );
}
