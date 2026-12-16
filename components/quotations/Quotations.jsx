"use client";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FileText, Loader2, Plus, Trash2, Sparkles, Save, Download, Copy, Pencil, Search, X, Settings, ImagePlus, ChevronDown, RefreshCw, LayoutTemplate, ArrowUp, ArrowDown, Eye } from "lucide-react";
import Swal from "sweetalert2";
import api from "@/lib/client/apiClient";
import { computeQuotation, inr } from "@/lib/quotationMath";
import Pagination from "@/components/common/Pagination";
import { usePaged } from "@/lib/client/usePaged";

const inp = "w-full px-3 py-2 text-sm border border-slate-300 rounded-xl bg-white outline-none focus:ring-2 focus:ring-indigo-500";
const lbl = "block text-xs font-bold text-slate-500 mb-1";
const errMsg = (err, fb) => err?.response?.data?.message || err?.message || fb;
const todayIso = () => new Date().toISOString().slice(0, 10);
const dateText = (d) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d || ""); return m ? `${m[3]}-${m[2]}-${m[1]}` : d || ""; };

const emptyItem = (gstPct = 18) => ({ name: "", specText: "", hsn: "", unit: "Nos.", qty: 1, rate: "", gstPct });
const KINDS = [
  { kind: "header", label: "Header (letterhead top)", hint: "Full-width image: logo, firm name, address, GSTIN, contact. Shown at the top of every page." },
  { kind: "footer", label: "Footer", hint: "Optional full-width strip at the bottom of every page (address, website)." },
  { kind: "signature", label: "Signature", hint: "Transparent PNG works best." },
  { kind: "stamp", label: "Company stamp / seal", hint: "Transparent PNG works best." },
];

async function openBlobPdf(request) {
  try {
    const res = await request();
    const url = window.URL.createObjectURL(res.data);
    window.open(url, "_blank");
    setTimeout(() => window.URL.revokeObjectURL(url), 60000);
  } catch (err) {
    let msg = errMsg(err, "Could not open the PDF.");
    try { const t = await err?.response?.data?.text?.(); if (t) msg = JSON.parse(t).message || msg; } catch { /* keep msg */ }
    Swal.fire("Could not open the PDF", msg, "error");
  }
}

const BUILTIN_FORMATS = [
  { value: "letter", label: "Letter (item table)" },
  { value: "spec", label: "Specification table (Particulars / Specification)" },
  { value: "plain", label: "Plain letter (no table, text only)" },
  { value: "invoice", label: "Tax invoice (HSN, CGST / SGST)" },
];
const COLS = [["sn", "S.N."], ["name", "Item name"], ["spec", "Specification (own column)"], ["hsn", "HSN/SAC"], ["qty", "Qty."], ["rate", "Unit rate"], ["gst", "GST %"], ["total", "Total with taxes"]];

async function openPdf(guid) {
  try {
    const res = await api.get(`/quotations/${guid}/pdf`, { responseType: "blob" });
    const url = window.URL.createObjectURL(res.data);
    window.open(url, "_blank");
    setTimeout(() => window.URL.revokeObjectURL(url), 60000);
  } catch (err) {
    let msg = errMsg(err, "Could not open the PDF.");
    try { const t = await err?.response?.data?.text?.(); if (t) msg = JSON.parse(t).message || msg; } catch { /* keep msg */ }
    Swal.fire("Could not open the PDF", msg, "error");
  }
}

export default function Quotations() {
  const [boot, setBoot] = useState(null); // { firm, isFirmActive, companies, settings, isAdmin }
  const [tab, setTab] = useState("list"); // list | edit | settings
  const [editId, setEditId] = useState(null);
  const [autoRegen, setAutoRegen] = useState(false);

  const loadBoot = useCallback(async () => {
    try { setBoot((await api.get("/quotations/settings")).data); } catch (err) { Swal.fire("Could not load", errMsg(err, "Failed to load Quotations."), "error"); }
  }, []);
  useEffect(() => { loadBoot(); }, [loadBoot]);

  const switchOn = async () => {
    try {
      const me = JSON.parse(window.sessionStorage.getItem("pt_user") || "{}");
      await api.put("/quotations/firm", { companyGuid: me.companyId, enabled: true });
      window.dispatchEvent(new Event("quotation-firm-changed"));
      await loadBoot();
    } catch (err) { Swal.fire("Could not switch on", errMsg(err, "Failed."), "error"); }
  };

  if (!boot) return <div className="p-8"><Loader2 className="animate-spin text-slate-400" /></div>;
  const ready = !!boot.firm;

  return (
    <div className="w-full p-4 md:p-6 space-y-5">
      <div className="flex flex-wrap items-center gap-4">
        <div className="bg-gradient-to-br from-indigo-500 to-violet-600 p-3.5 rounded-2xl shadow-md text-white"><FileText size={24} /></div>
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-slate-800">Quotations</h1>
          <p className="text-sm font-medium text-slate-500">{boot.firm ? <>Quotations of <b>{boot.firm.name}</b> with its letterhead. The wording can be written fresh by AI; the amounts are always calculated here.</> : "Create quotations as PDF with your letterhead."}</p>
        </div>
        {ready && tab === "list" && <button type="button" onClick={() => { setEditId(null); setAutoRegen(false); setTab("edit"); }} className="ml-auto inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-bold hover:bg-indigo-700"><Plus size={16} /> New quotation</button>}
      </div>

      {ready && (
        <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1">
          {ready && <button type="button" onClick={() => setTab("list")} className={`px-4 py-2 rounded-lg text-sm font-bold ${tab === "list" || tab === "edit" ? "bg-indigo-600 text-white" : "text-slate-600 hover:bg-slate-50"}`}>Quotations</button>}
          {ready && <button type="button" onClick={() => setTab("formats")} className={`px-4 py-2 rounded-lg text-sm font-bold inline-flex items-center gap-2 ${tab === "formats" ? "bg-indigo-600 text-white" : "text-slate-600 hover:bg-slate-50"}`}><LayoutTemplate size={14} /> Formats</button>}
          {ready && boot.isAdmin && <button type="button" onClick={() => setTab("settings")} className={`px-4 py-2 rounded-lg text-sm font-bold inline-flex items-center gap-2 ${tab === "settings" ? "bg-indigo-600 text-white" : "text-slate-600 hover:bg-slate-50"}`}><Settings size={14} /> Settings</button>}
        </div>
      )}

      {!boot.firm && (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-5 text-sm text-amber-900 flex flex-wrap items-center gap-3">
          <span>Quotations is not switched on for this company.</span>
          {boot.isAdmin ? <button type="button" onClick={switchOn} className="px-4 py-2 rounded-xl bg-indigo-600 text-white text-sm font-bold hover:bg-indigo-700">Switch on for this company</button> : <span>Ask an Admin to switch it on (Company Master &gt; Edit company &gt; Features).</span>}
        </div>
      )}

      {ready && tab === "list" && <List onEdit={(id, regen) => { setEditId(id); setAutoRegen(!!regen); setTab("edit"); }} />}
      {ready && tab === "edit" && <Editor id={editId} autoRegen={autoRegen} settings={boot.settings} onDone={() => setTab("list")} />}
      {ready && tab === "formats" && <FormatsTab />}
      {ready && boot.isAdmin && tab === "settings" && <SettingsTab boot={boot} reload={loadBoot} />}
    </div>
  );
}

// ------------------------------------------------------------------ actions menu (fixed position so the table never clips it)
function ActionsMenu({ r, onPdf, onEdit, onRegen, onCopy, onDelete }) {
  const [pos, setPos] = useState(null);
  const btn = useRef(null);
  useEffect(() => {
    if (!pos) return undefined;
    const close = () => setPos(null);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => { window.removeEventListener("scroll", close, true); window.removeEventListener("resize", close); };
  }, [pos]);
  const open = () => {
    const b = btn.current.getBoundingClientRect();
    const h = 232;
    setPos({ right: Math.max(8, window.innerWidth - b.right), top: b.bottom + h > window.innerHeight ? Math.max(8, b.top - h - 4) : b.bottom + 4 });
  };
  const item = (Icon, label, fn, danger) => (
    <button type="button" role="menuitem" onClick={() => { setPos(null); fn(); }} className={`w-full flex items-center gap-2.5 px-3.5 py-2 text-sm font-semibold text-left ${danger ? "text-rose-600 hover:bg-rose-50" : "text-slate-700 hover:bg-indigo-50 hover:text-indigo-700"}`}><Icon size={15} className="shrink-0" /> {label}</button>
  );
  return (
    <>
      <button ref={btn} type="button" aria-haspopup="menu" aria-expanded={!!pos} aria-label={`Actions for ${r.quotationNo}`} onClick={() => (pos ? setPos(null) : open())} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-bold text-slate-700 hover:bg-slate-50">Actions <ChevronDown size={13} /></button>
      {pos && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setPos(null)} aria-hidden="true" />
          <div role="menu" style={{ right: pos.right, top: pos.top }} className="fixed z-50 w-72 py-1.5 bg-white border border-slate-200 rounded-xl shadow-xl text-left">
            {item(Download, "Open PDF", onPdf)}
            {item(Pencil, "Edit", onEdit)}
            {item(RefreshCw, "Regenerate (AI, new format / colour)", onRegen)}
            {item(Copy, "Copy as new", onCopy)}
            <div className="my-1 border-t border-slate-100" />
            {item(Trash2, "Delete", onDelete, true)}
          </div>
        </>
      )}
    </>
  );
}

// ------------------------------------------------------------------ list
function List({ onEdit }) {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState("");
  const [applied, setApplied] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try { setRows((await api.get("/quotations", { params: applied ? { q: applied } : {} })).data.data || []); } catch (err) { Swal.fire("Could not load", errMsg(err, "Failed to load quotations."), "error"); } finally { setLoading(false); }
  }, [applied]);
  useEffect(() => { load(); }, [load]);

  const copy = async (r) => {
    try { await api.post(`/quotations/${r.guid}/duplicate`); Swal.fire({ toast: true, position: "top-end", icon: "success", title: "Copied with a new number", showConfirmButton: false, timer: 1600 }); load(); } catch (err) { Swal.fire("Could not copy", errMsg(err, "Failed."), "error"); }
  };
  const del = async (r) => {
    const ok = await Swal.fire({ title: "Delete this quotation?", text: r.quotationNo, icon: "warning", showCancelButton: true, confirmButtonText: "Delete", confirmButtonColor: "#dc2626" });
    if (!ok.isConfirmed) return;
    try { await api.delete(`/quotations/${r.guid}`); load(); } catch (err) { Swal.fire("Could not delete", errMsg(err, "Failed."), "error"); }
  };

  return (
    <div className="space-y-4">
      <form onSubmit={(e) => { e.preventDefault(); setApplied(q); }} className="bg-white border border-slate-200 rounded-2xl p-4 flex items-end gap-3">
        <div className="flex-1 max-w-md">
          <label htmlFor="qt-search" className={lbl}>Search</label>
          <div className="relative"><Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" /><input id="qt-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="number, buyer, subject, reference" className={`${inp} pl-9`} /></div>
        </div>
        <button type="submit" className="px-4 py-2 rounded-xl bg-indigo-600 text-white text-sm font-bold">Search</button>
        {applied && <button type="button" onClick={() => { setQ(""); setApplied(""); }} className="px-3 py-2 rounded-xl text-slate-500 text-sm font-bold inline-flex items-center gap-1"><X size={14} /> Clear</button>}
      </form>
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
              <tr><th className="px-4 py-3 w-12">#</th><th className="px-4 py-3">Date</th><th className="px-4 py-3">Quotation no.</th><th className="px-4 py-3">To</th><th className="px-4 py-3">Subject</th><th className="px-4 py-3 text-right">Total</th><th className="px-4 py-3">By</th><th className="px-4 py-3 text-right">Actions</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? <tr><td colSpan={8} className="px-4 py-10 text-center"><Loader2 className="animate-spin inline text-slate-400" /></td></tr>
                : rows.length === 0 ? <tr><td colSpan={8} className="px-4 py-10 text-center text-slate-400">No quotation yet. Click &quot;New quotation&quot;.</td></tr>
                : rows.map((r, i) => (
                  <tr key={r.guid} className="align-top hover:bg-slate-50/60">
                    <td className="px-4 py-3 text-xs font-bold text-slate-400 tabular-nums">{i + 1}</td>
                    <td className="px-4 py-3 whitespace-nowrap text-slate-600">{dateText(r.quotationDate)}</td>
                    <td className="px-4 py-3 font-mono font-bold text-slate-700 whitespace-nowrap">{r.quotationNo}</td>
                    <td className="px-4 py-3 text-slate-700 max-w-[220px]">{r.buyerName}</td>
                    <td className="px-4 py-3 text-xs text-slate-500 max-w-[280px]">{r.subject}{r.reference ? <div className="text-slate-400">Ref: {r.reference}</div> : null}</td>
                    <td className="px-4 py-3 text-right font-mono font-bold text-slate-800 whitespace-nowrap">{inr(r.grandTotal)}</td>
                    <td className="px-4 py-3 text-xs text-slate-500 whitespace-nowrap">{r.createdBy || ""}</td>
                    <td className="px-4 py-3 whitespace-nowrap text-right">
                      <ActionsMenu r={r} onPdf={() => openPdf(r.guid)} onEdit={() => onEdit(r.guid, false)} onRegen={() => onEdit(r.guid, true)} onCopy={() => copy(r)} onDelete={() => del(r)} />
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ editor
function Editor({ id, autoRegen, settings, onDone }) {
  const [loading, setLoading] = useState(!!id);
  const [saving, setSaving] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);
  const gst0 = Number(settings?.gstPct ?? 18);
  const [f, setF] = useState({
    quotationNo: "", quotationDate: todayIso(), layout: "letter", formatGuid: "", formatName: "", format: null, gstMode: "inclusive", buyerName: "", buyerAddress: "", shipTo: "", buyerGstin: "", subject: "", reference: "",
    intro: "", closing: "", signatoryName: settings?.signatoryName || "", signatoryTitle: settings?.signatoryTitle || "Authorized Signatory", showPrice: true, accent: "#2563a8",
  });
  const [formats, setFormats] = useState([]); // formats made on the Formats tab
  const [regen, setRegen] = useState(null); // { used, limit, left } for this user on this quotation
  const [pendingRegen, setPendingRegen] = useState(false);
  const [extras, setExtras] = useState([]);
  const [items, setItems] = useState([emptyItem(gst0)]);
  const [terms, setTerms] = useState([]);
  const [ai, setAi] = useState({ deliveryDays: settings?.deliveryDays ?? 7, paymentDays: settings?.paymentDays ?? 15, validityDays: settings?.validityDays ?? 30, warranty: "", installation: false });
  const [nextNo, setNextNo] = useState("");

  useEffect(() => {
    (async () => {
      try {
        const list = (await api.get("/quotations/formats")).data.formats || [];
        setFormats(list);
        if (!id && list.length) { const pick = list.find((x) => /^letter/i.test(x.name)) || list[0]; setF((p) => (p.layout === "letter" && !p.formatGuid ? { ...p, layout: "custom", formatGuid: pick.guid } : p)); }
      } catch { /* the original fixed formats still work */ }
    })();
  }, [id]);

  useEffect(() => {
    let live = true;
    (async () => {
      try {
        if (id) {
          const { quotation: q, regen: rg } = (await api.get(`/quotations/${id}`)).data;
          if (!live) return;
          setF({ quotationNo: q.quotationNo, quotationDate: q.quotationDate, layout: q.layout, formatGuid: q.formatGuid || "", formatName: q.formatName || "", format: q.format || null, gstMode: q.gstMode, buyerName: q.buyerName, buyerAddress: q.buyerAddress, shipTo: q.shipTo, buyerGstin: q.buyerGstin, subject: q.subject, reference: q.reference, intro: q.intro, closing: q.closing, signatoryName: q.signatoryName, signatoryTitle: q.signatoryTitle, showPrice: q.showPrice !== false, accent: q.accent || "#2563a8" });
          setRegen(rg || null);
          if (autoRegen) setPendingRegen(true);
          setExtras(q.extras || []);
          setItems(q.items.map((it) => ({ name: it.name, specText: (it.spec || []).join("\n"), hsn: it.hsn || "", unit: it.unit || "Nos.", qty: it.qty, rate: it.rate, gstPct: it.gstPct })));
          setTerms(q.terms || []);
        } else {
          const { quotationNo } = (await api.get("/quotations/next-number")).data;
          if (live) setNextNo(quotationNo);
        }
      } catch (err) { Swal.fire("Could not load", errMsg(err, "Failed."), "error"); } finally { if (live) setLoading(false); }
    })();
    return () => { live = false; };
  }, [id, autoRegen]);

  const calc = useMemo(() => computeQuotation(items.map((it) => ({ qty: Number(it.qty), rate: Number(it.rate), gstPct: Number(it.gstPct) })), f.gstMode), [items, f.gstMode]);
  const curFormat = f.layout === "custom" ? (formats.find((x) => x.guid === f.formatGuid)?.config || f.format) : null;
  const showBoxes = f.layout === "invoice" || curFormat?.toStyle === "boxes";
  const showP = f.layout === "invoice" || curFormat?.itemsStyle === "invoice" || f.showPrice;
  const formatValue = f.layout === "custom" ? `custom:${f.formatGuid}` : f.layout;
  const pickFormat = (v) => (v.startsWith("custom:") ? setF((p) => ({ ...p, layout: "custom", formatGuid: v.slice(7), format: null })) : setF((p) => ({ ...p, layout: v, formatGuid: "", format: null })));
  const setItem = (i, patch) => setItems((arr) => arr.map((it, k) => (k === i ? { ...it, ...patch } : it)));
  const payload = (o = {}) => ({ ...f, ...(o.f || {}), items: items.map((it, i) => ({ ...it, spec: o.specs?.[i] || it.specText.split("\n").map((s) => s.trim()).filter(Boolean) })), terms: o.terms || terms, extras: o.extras || extras, showPrice: f.layout === "invoice" ? true : f.showPrice, accent: f.accent, formatGuid: f.formatGuid, formatName: f.formatName, format: f.format });

  const write = async () => {
    if (!f.buyerName.trim()) return Swal.fire("Enter the buyer first", "Fill the \"To\" line so the AI knows who the quotation is for.", "info");
    if (items.some((it) => !it.name.trim())) return Swal.fire("Name the items first", "Every item needs a name before the AI can write.", "info");
    setAiBusy(true);
    try {
      const gstText = f.gstMode === "inclusive" ? "The quoted price is inclusive of GST, transportation and delivery." : `GST at ${items[0]?.gstPct ?? gst0}% is extra, as applicable.`;
      const { data } = await api.post("/quotations/ai-draft", {
        buyer: f.buyerName, subject: f.subject, reference: f.reference, ...ai, gstText, quotationGuid: id || undefined,
        items: items.map((it) => ({ name: it.name, qty: Number(it.qty) || 1, specs: it.specText.split("\n").map((s) => s.trim()).filter(Boolean) })),
      }, { timeout: 90000 });
      const d = data.draft;
      if (data.regen) setRegen(data.regen);
      setF((p) => ({ ...p, subject: d.subject || p.subject, intro: d.intro || p.intro, closing: d.closing || p.closing }));
      setTerms(d.terms);
      setItems((arr) => arr.map((it, i) => (d.items?.[i]?.specLines?.length && it.specText.trim() ? { ...it, specText: d.items[i].specLines.join("\n") } : it)));
      Swal.fire({ toast: true, position: "top-end", icon: "success", title: "Written. Please read it before saving.", showConfirmButton: false, timer: 2200 });
    } catch (err) {
      Swal.fire("Could not write", errMsg(err, "The AI could not write the text."), "error");
    } finally { setAiBusy(false); }
  };

  // Before saving, the wording typed by hand is checked by the AI against the products and the given facts. Returns false = stay on the form,
  // or { over } = what to save (the corrected text when the person accepted the corrections, else nothing). A failing check never blocks saving.
  const checkedRef = useRef("");
  const checkWording = async () => {
    const wording = JSON.stringify([f.subject, f.intro, f.closing, items.map((it) => [it.name, it.specText]), terms, extras]);
    const hasText = items.some((it) => it.specText.trim()) || terms.length || extras.length || f.intro.trim() || f.closing.trim() || f.subject.trim();
    if (!hasText || checkedRef.current === wording) return { over: {} };
    setAiBusy(true);
    try {
      const gstText = f.gstMode === "inclusive" ? "The quoted price is inclusive of GST, transportation and delivery." : `GST at ${items[0]?.gstPct ?? gst0}% is extra, as applicable.`;
      const { data } = await api.post("/quotations/ai-check", {
        buyer: f.buyerName, subject: f.subject, reference: f.reference, intro: f.intro, closing: f.closing, deliveryDays: ai.deliveryDays, paymentDays: ai.paymentDays, validityDays: ai.validityDays, gstText,
        items: items.map((it) => ({ name: it.name, qty: Number(it.qty) || 1, specs: it.specText.split("\n").map((s) => s.trim()).filter(Boolean) })), terms, extras,
      }, { timeout: 90000 });
      const r = data.result;
      checkedRef.current = wording;
      if (!r.changes.length) return { over: {} };
      const esc = (t) => String(t ?? "").replace(/[<>&"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" }[c]));
      const html = `<div style="text-align:left;font-size:13px;max-height:55vh;overflow:auto">${r.changes.map((c) => `<div style="border:1px solid #e2e8f0;border-radius:10px;padding:8px 10px;margin-bottom:8px"><b>${esc(c.where)}</b><div style="color:#b91c1c;margin-top:3px">Was: ${esc(c.was) || "-"}</div><div style="color:#15803d">Now: ${esc(c.now) || "(removed)"}</div><div style="color:#64748b;margin-top:3px">Why: ${esc(c.reason)}</div></div>`).join("")}</div>`;
      const ok = await Swal.fire({ title: `The AI found ${r.changes.length} thing${r.changes.length === 1 ? "" : "s"} not right in the wording`, html, width: 640, showCancelButton: true, showDenyButton: true, confirmButtonText: "Use the corrections & save", denyButtonText: "Keep my text & save", cancelButtonText: "Back to edit" });
      if (ok.isDismissed) { checkedRef.current = ""; return false; }
      if (ok.isDenied) return { over: {} };
      const specs = items.map((it, i) => (it.specText.trim() && r.items[i] ? r.items[i].specLines : null));
      setF((p) => ({ ...p, subject: r.subject, intro: r.intro, closing: r.closing }));
      setItems((arr) => arr.map((it, i) => (specs[i] ? { ...it, specText: specs[i].join("\n") } : it)));
      setTerms(r.terms);
      setExtras(r.extras);
      // the corrected text is now the wording: it is not checked again straight away
      checkedRef.current = JSON.stringify([r.subject, r.intro, r.closing, items.map((it, i) => [it.name, specs[i] ? specs[i].join("\n") : it.specText]), r.terms, r.extras]);
      return { over: { f: { subject: r.subject, intro: r.intro, closing: r.closing }, specs, terms: r.terms, extras: r.extras } };
    } catch {
      return { over: {} }; // the AI is not reachable: save as typed
    } finally { setAiBusy(false); }
  };

  // opened from the list with "Regenerate": ask for the format and colour first, then write again
  const startRegen = async () => {
    const res = await Swal.fire({
      title: "Regenerate this quotation",
      html: `<div style="text-align:left;font-size:13px"><label for="rg-layout" style="font-weight:700">Format</label><select id="rg-layout" class="swal2-select" style="width:100%;margin:4px 0 12px">${(formats.length ? formats.map((x) => `<option value="custom:${x.guid}">${String(x.name).replace(/[<>&"]/g, "")}</option>`) : BUILTIN_FORMATS.map((b) => `<option value="${b.value}">${b.label}</option>`)).join("")}${f.layout !== "custom" && formats.length ? `<option value="${f.layout}">${BUILTIN_FORMATS.find((b) => b.value === f.layout)?.label || f.layout} (original, as saved)</option>` : ""}${f.layout === "custom" && !formats.some((x) => x.guid === f.formatGuid) ? `<option value="custom:${f.formatGuid}">${String(f.formatName || "Saved format").replace(/[<>&"]/g, "")} (deleted - kept as saved)</option>` : ""}</select><label for="rg-color" style="font-weight:700">Colour</label><br/><input id="rg-color" type="color" value="${f.accent}" style="width:100%;height:38px;margin-top:4px" /><p style="margin-top:12px;color:#64748b">The AI writes the subject, opening line, terms and closing again. Amounts do not change. You can edit every line before saving.</p></div>`,
      didOpen: () => { document.getElementById("rg-layout").value = formatValue; },
      showCancelButton: true, confirmButtonText: "Write again", focusConfirm: false,
      preConfirm: () => ({ layout: document.getElementById("rg-layout").value, accent: document.getElementById("rg-color").value }),
    });
    if (!res.isConfirmed) return;
    pickFormat(res.value.layout);
    setF((p) => ({ ...p, accent: res.value.accent }));
    await write();
  };
  useEffect(() => { if (pendingRegen && !loading) { setPendingRegen(false); startRegen(); } }, [pendingRegen, loading]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = async (openAfter) => {
    setSaving(true);
    try {
      const chk = await checkWording();
      if (!chk) { setSaving(false); return; }
      const body = payload(chk.over);
      const res = id ? await api.put(`/quotations/${id}`, body) : await api.post("/quotations", body);
      Swal.fire({ toast: true, position: "top-end", icon: "success", title: `Saved ${res.data.quotationNo}`, showConfirmButton: false, timer: 1600 });
      if (openAfter) await openPdf(res.data.guid);
      onDone();
    } catch (err) { Swal.fire("Could not save", errMsg(err, "Failed to save."), "error"); } finally { setSaving(false); }
  };

  if (loading) return <div className="p-8"><Loader2 className="animate-spin text-slate-400" /></div>;

  return (
    <div className="space-y-5">
      <div className="bg-white border border-slate-200 rounded-2xl p-5 grid gap-4 md:grid-cols-4">
        <div className="md:col-span-2"><label htmlFor="q-no" className={lbl}>Quotation no. (leave empty for the next number)</label><input id="q-no" value={f.quotationNo} onChange={(e) => setF({ ...f, quotationNo: e.target.value })} placeholder={nextNo || ""} className={inp} /></div>
        <div><label htmlFor="q-date" className={lbl}>Date</label><input id="q-date" type="date" value={f.quotationDate} onChange={(e) => setF({ ...f, quotationDate: e.target.value })} className={inp} /></div>
        <div><label htmlFor="q-layout" className={lbl}>Format</label><select id="q-layout" value={formatValue} onChange={(e) => pickFormat(e.target.value)} className={inp}>
          {formats.map((x) => <option key={x.guid} value={`custom:${x.guid}`}>{x.name}</option>)}
          {f.layout === "custom" && !formats.some((x) => x.guid === f.formatGuid) && <option value={`custom:${f.formatGuid}`}>{f.formatName || "Saved format"} (deleted - kept as saved)</option>}
          {f.layout !== "custom" && (formats.length === 0 || id) && BUILTIN_FORMATS.filter((b) => formats.length === 0 || b.value === f.layout).map((b) => <option key={b.value} value={b.value}>{b.label}{formats.length ? " (original, as saved)" : ""}</option>)}
        </select></div>
        <div className="md:col-span-4"><span className={lbl}>Colour of headings and table headers</span><div className="flex flex-wrap items-center gap-2">{["#2563a8", "#0f766e", "#7c3aed", "#b91c1c", "#c2410c", "#334155", "#15803d"].map((c) => <button key={c} type="button" onClick={() => setF({ ...f, accent: c })} aria-label={`Colour ${c}`} style={{ background: c }} className={`w-7 h-7 rounded-full border-2 ${f.accent === c ? "border-slate-900 ring-2 ring-offset-1 ring-slate-400" : "border-white shadow"}`} />)}<label className="inline-flex items-center gap-2 text-xs font-bold text-slate-500 ml-2" htmlFor="q-accent">Custom <input id="q-accent" type="color" value={f.accent} onChange={(e) => setF({ ...f, accent: e.target.value })} className="w-9 h-8 p-0 border border-slate-300 rounded" /></label></div></div>
        <div className="md:col-span-2"><label htmlFor="q-to" className={lbl}>To (buyer name / office)</label><input id="q-to" value={f.buyerName} onChange={(e) => setF({ ...f, buyerName: e.target.value })} className={inp} /></div>
        <div className="md:col-span-2"><label htmlFor="q-addr" className={lbl}>Buyer address</label><textarea id="q-addr" rows={2} value={f.buyerAddress} onChange={(e) => setF({ ...f, buyerAddress: e.target.value })} className={inp} /></div>
        {showBoxes && <><div className="md:col-span-2"><label htmlFor="q-ship" className={lbl}>Shipped to (empty = same as buyer)</label><textarea id="q-ship" rows={2} value={f.shipTo} onChange={(e) => setF({ ...f, shipTo: e.target.value })} className={inp} /></div><div><label htmlFor="q-gstin" className={lbl}>Buyer GSTIN</label><input id="q-gstin" value={f.buyerGstin} onChange={(e) => setF({ ...f, buyerGstin: e.target.value })} className={inp} /></div></>}
        <div className="md:col-span-2"><label htmlFor="q-subject" className={lbl}>Subject</label><input id="q-subject" value={f.subject} onChange={(e) => setF({ ...f, subject: e.target.value })} className={inp} /></div>
        <div className="md:col-span-2"><label htmlFor="q-ref" className={lbl}>Reference (tender / FN no., optional)</label><input id="q-ref" value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} className={inp} /></div>
      </div>

      {/* items */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="font-black text-slate-800">Items</h2>
          <div className="ml-auto flex flex-wrap items-center gap-4 text-sm">
            {f.layout !== "invoice" && <label className="flex items-center gap-1.5 font-semibold text-slate-600"><input type="checkbox" checked={f.showPrice} onChange={(e) => setF({ ...f, showPrice: e.target.checked })} /> Show prices</label>}
            {showP && <>
            <label className="flex items-center gap-1.5 font-semibold text-slate-600"><input type="radio" name="gstmode" checked={f.gstMode === "inclusive"} onChange={() => setF({ ...f, gstMode: "inclusive" })} /> Rate includes GST</label>
            <label className="flex items-center gap-1.5 font-semibold text-slate-600"><input type="radio" name="gstmode" checked={f.gstMode === "exclusive"} onChange={() => setF({ ...f, gstMode: "exclusive" })} /> Rate without GST</label>
            </>}
          </div>
        </div>
        {items.map((it, i) => (
          <div key={i} className="border border-slate-200 rounded-xl p-4 grid gap-3 md:grid-cols-12 bg-slate-50/50">
            <div className="md:col-span-12 flex items-center justify-between"><span className="text-xs font-black text-slate-400">ITEM {i + 1}</span>{items.length > 1 && <button type="button" onClick={() => setItems((a) => a.filter((_, k) => k !== i))} aria-label={`Remove item ${i + 1}`} className="text-slate-400 hover:text-rose-600"><Trash2 size={15} /></button>}</div>
            <div className="md:col-span-8"><label htmlFor={`it-name-${i}`} className={lbl}>Name / model</label><input id={`it-name-${i}`} value={it.name} onChange={(e) => setItem(i, { name: e.target.value })} className={inp} placeholder="All-in-One Desktop System - HP AIO 440" /></div>
            <div className="md:col-span-4"><label htmlFor={`it-hsn-${i}`} className={lbl}>HSN / SAC (tax invoice)</label><input id={`it-hsn-${i}`} value={it.hsn} onChange={(e) => setItem(i, { hsn: e.target.value })} className={inp} /></div>
            <div className="md:col-span-12"><label htmlFor={`it-spec-${i}`} className={lbl}>Specification (one line each - the AI only re-words what you write here)</label><textarea id={`it-spec-${i}`} rows={4} value={it.specText} onChange={(e) => setItem(i, { specText: e.target.value })} className={inp} placeholder={"Processor - Intel Core i7\nRAM - 16 GB DDR5\nSSD - 512 GB\nWarranty - 3 years"} /></div>
            <div className="md:col-span-2"><label htmlFor={`it-qty-${i}`} className={lbl}>Qty</label><input id={`it-qty-${i}`} type="number" min={1} value={it.qty} onChange={(e) => setItem(i, { qty: e.target.value })} className={inp} /></div>
            <div className="md:col-span-2"><label htmlFor={`it-unit-${i}`} className={lbl}>Unit</label><input id={`it-unit-${i}`} value={it.unit} onChange={(e) => setItem(i, { unit: e.target.value })} className={inp} /></div>
            {showP && <><div className="md:col-span-3"><label htmlFor={`it-rate-${i}`} className={lbl}>{f.gstMode === "inclusive" ? "Rate per unit (with GST)" : "Rate per unit (without GST)"}</label><input id={`it-rate-${i}`} type="number" min={0} step="0.01" value={it.rate} onChange={(e) => setItem(i, { rate: e.target.value })} className={inp} /></div>
            <div className="md:col-span-2"><label htmlFor={`it-gst-${i}`} className={lbl}>GST %</label><input id={`it-gst-${i}`} type="number" min={0} max={40} step="0.01" value={it.gstPct} onChange={(e) => setItem(i, { gstPct: e.target.value })} className={inp} /></div>
            <div className="md:col-span-3 text-right self-end text-sm"><div className="text-xs text-slate-400">Line total</div><div className="font-mono font-black text-slate-800">{inr(calc.lines[i]?.total)}</div></div></>}
          </div>
        ))}
        <button type="button" onClick={() => setItems((a) => [...a, emptyItem(gst0)])} className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border border-slate-300 text-slate-700 text-sm font-bold hover:bg-slate-50"><Plus size={15} /> Add item</button>
        {showP && <><div className="flex flex-wrap justify-end gap-x-8 gap-y-1 text-sm border-t border-slate-100 pt-3">
          <span className="text-slate-500">Taxable value <b className="font-mono text-slate-800">{inr(calc.totals.taxable)}</b></span>
          <span className="text-slate-500">GST <b className="font-mono text-slate-800">{inr(calc.totals.gst)}</b></span>
          <span className="text-slate-500">Grand total <b className="font-mono text-lg text-indigo-700">{inr(calc.totals.grand)}</b></span>
        </div>
        <div className="text-xs text-slate-500 text-right">{calc.words}</div></>}
      </div>

      {/* AI + wording */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="font-black text-slate-800">Wording</h2>
          {id && regen && <span className="ml-auto text-xs font-bold text-slate-500">{regen.left === null ? "Regenerations: unlimited" : `Regenerations left: ${regen.left} of ${regen.limit}`}</span>}
          <button type="button" onClick={write} disabled={aiBusy || (id && regen && regen.left === 0)} className={`${id && regen ? "" : "ml-auto "}inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 text-white text-sm font-bold disabled:opacity-50`}>{aiBusy ? <Loader2 size={16} className="animate-spin" /> : <Sparkles size={16} />} {id ? "Regenerate with AI" : "Write with AI"}</button>
        </div>
        <p className="text-xs text-slate-500">The AI writes the subject, opening line, terms and closing line fresh each time, and re-words the specification you typed. It never writes prices or totals and must not add specifications you did not give. Read everything before saving.</p>
        <div className="grid gap-3 md:grid-cols-5">
          <div><label htmlFor="ai-del" className={lbl}>Delivery (days)</label><input id="ai-del" type="number" min={0} value={ai.deliveryDays} onChange={(e) => setAi({ ...ai, deliveryDays: e.target.value })} className={inp} /></div>
          <div><label htmlFor="ai-pay" className={lbl}>Payment (days)</label><input id="ai-pay" type="number" min={0} value={ai.paymentDays} onChange={(e) => setAi({ ...ai, paymentDays: e.target.value })} className={inp} /></div>
          <div><label htmlFor="ai-val" className={lbl}>Validity (days)</label><input id="ai-val" type="number" min={1} value={ai.validityDays} onChange={(e) => setAi({ ...ai, validityDays: e.target.value })} className={inp} /></div>
          <div className="md:col-span-2"><label htmlFor="ai-war" className={lbl}>Warranty line (optional)</label><input id="ai-war" value={ai.warranty} onChange={(e) => setAi({ ...ai, warranty: e.target.value })} placeholder="3 years OEM warranty" className={inp} /></div>
        </div>
        <label htmlFor="ai-inst" className="flex items-center gap-2 text-sm font-semibold text-slate-600"><input id="ai-inst" type="checkbox" checked={ai.installation} onChange={(e) => setAi({ ...ai, installation: e.target.checked })} className="w-4 h-4" /> Installation included</label>
        {f.layout !== "invoice" && <div><label htmlFor="q-intro" className={lbl}>Opening line</label><textarea id="q-intro" rows={2} value={f.intro} onChange={(e) => setF({ ...f, intro: e.target.value })} className={inp} /></div>}
        <div>
          <div className="flex items-center justify-between mb-1"><span className={lbl}>Terms &amp; Conditions</span><button type="button" onClick={() => setTerms((t) => [...t, { title: "", text: "" }])} className="text-xs font-bold text-indigo-600 hover:underline">+ Add term</button></div>
          <div className="space-y-2">
            {terms.length === 0 && <p className="text-xs text-slate-400">No terms yet. Click &quot;Write with AI&quot; or add one.</p>}
            {terms.map((t, i) => (
              <div key={i} className="flex gap-2 items-start">
                <span className="w-6 pt-2 text-xs font-bold text-slate-400">{i + 1}.</span>
                <input aria-label={`Term ${i + 1} title`} value={t.title} onChange={(e) => setTerms((a) => a.map((x, k) => (k === i ? { ...x, title: e.target.value } : x)))} placeholder="Title" className={`${inp} w-40`} />
                <textarea aria-label={`Term ${i + 1} text`} rows={2} value={t.text} onChange={(e) => setTerms((a) => a.map((x, k) => (k === i ? { ...x, text: e.target.value } : x)))} className={inp} />
                <button type="button" onClick={() => setTerms((a) => a.filter((_, k) => k !== i))} aria-label={`Remove term ${i + 1}`} className="p-2 text-slate-400 hover:text-rose-600"><Trash2 size={15} /></button>
              </div>
            ))}
          </div>
        </div>
        <div>
          <div className="flex items-center justify-between mb-1"><span className={lbl}>Extra sections (anything else this quotation needs - shown before the terms)</span><button type="button" onClick={() => setExtras((a) => [...a, { title: "", text: "" }])} className="text-xs font-bold text-indigo-600 hover:underline">+ Add section</button></div>
          <div className="space-y-2">
            {extras.map((t, i) => (
              <div key={i} className="flex gap-2 items-start">
                <input aria-label={`Section ${i + 1} heading`} value={t.title} onChange={(e) => setExtras((a) => a.map((x, k) => (k === i ? { ...x, title: e.target.value } : x)))} placeholder="Heading" className={`${inp} w-48`} />
                <textarea aria-label={`Section ${i + 1} text`} rows={3} value={t.text} onChange={(e) => setExtras((a) => a.map((x, k) => (k === i ? { ...x, text: e.target.value } : x)))} className={inp} />
                <button type="button" onClick={() => setExtras((a) => a.filter((_, k) => k !== i))} aria-label={`Remove section ${i + 1}`} className="p-2 text-slate-400 hover:text-rose-600"><Trash2 size={15} /></button>
              </div>
            ))}
          </div>
        </div>
        <div><label htmlFor="q-closing" className={lbl}>Closing line</label><textarea id="q-closing" rows={2} value={f.closing} onChange={(e) => setF({ ...f, closing: e.target.value })} className={inp} /></div>
        <div className="grid gap-3 md:grid-cols-2">
          <div><label htmlFor="q-sig" className={lbl}>Signatory name</label><input id="q-sig" value={f.signatoryName} onChange={(e) => setF({ ...f, signatoryName: e.target.value })} className={inp} /></div>
          <div><label htmlFor="q-sigt" className={lbl}>Designation</label><input id="q-sigt" value={f.signatoryTitle} onChange={(e) => setF({ ...f, signatoryTitle: e.target.value })} className={inp} /></div>
        </div>
      </div>

      <div className="flex flex-wrap gap-3 pb-6">
        <button type="button" onClick={() => save(true)} disabled={saving} className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-bold hover:bg-indigo-700 disabled:opacity-50">{saving ? <Loader2 size={16} className="animate-spin" /> : <Download size={16} />} Save &amp; open PDF</button>
        <button type="button" onClick={() => save(false)} disabled={saving} className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl border border-slate-300 bg-white text-slate-700 text-sm font-bold hover:bg-slate-50 disabled:opacity-50"><Save size={16} /> Save</button>
        <button type="button" onClick={onDone} className="px-5 py-2.5 rounded-xl text-slate-500 text-sm font-bold hover:bg-slate-100">Cancel</button>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ formats (the format master)
const blankFormat = (d) => ({ guid: "", name: "", config: { ...d } });
function FormatsTab() {
  const [data, setData] = useState(null); // { formats, defaults }
  const [cur, setCur] = useState(null); // format being edited { guid, name, config }
  const [accent, setAccent] = useState("#2563a8");
  const [showPrice, setShowPrice] = useState(true);
  const [saving, setSaving] = useState(false);
  const [previewing, setPreviewing] = useState(false);

  const load = useCallback(async () => {
    try { setData((await api.get("/quotations/formats")).data); } catch (err) { Swal.fire("Could not load", errMsg(err, "Failed to load formats."), "error"); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const setCfg = (p) => setCur((c) => ({ ...c, config: { ...c.config, ...p } }));
  const toggleCol = (k) => setCfg({ columns: cur.config.columns.includes(k) ? cur.config.columns.filter((x) => x !== k) : [...cur.config.columns, k] });
  const toggleSection = (s) => setCfg({ sections: cur.config.sections.includes(s) ? cur.config.sections.filter((x) => x !== s) : [...cur.config.sections, s] });
  const moveSection = (s, d) => { const a = [...cur.config.sections]; const i = a.indexOf(s); const j = i + d; if (i < 0 || j < 0 || j >= a.length) return; [a[i], a[j]] = [a[j], a[i]]; setCfg({ sections: a }); };

  const save = async () => {
    if (!cur.name.trim()) return Swal.fire("Name needed", "Give the format a name.", "info");
    setSaving(true);
    try {
      const body = { name: cur.name, config: cur.config };
      if (cur.guid) await api.put(`/quotations/formats/${cur.guid}`, body); else await api.post("/quotations/formats", body);
      Swal.fire({ toast: true, position: "top-end", icon: "success", title: "Format saved", showConfirmButton: false, timer: 1500 });
      setCur(null); await load();
    } catch (err) { Swal.fire("Could not save", errMsg(err, "Failed."), "error"); } finally { setSaving(false); }
  };
  const del = async (f) => {
    const ok = await Swal.fire({ title: `Delete "${f.name}"?`, text: "Quotations already made with it keep their look.", icon: "warning", showCancelButton: true, confirmButtonText: "Delete", confirmButtonColor: "#dc2626" });
    if (!ok.isConfirmed) return;
    try { await api.delete(`/quotations/formats/${f.guid}`); await load(); } catch (err) { Swal.fire("Could not delete", errMsg(err, "Failed."), "error"); }
  };
  const restore = async () => {
    try { await api.post("/quotations/formats/restore"); await load(); Swal.fire({ toast: true, position: "top-end", icon: "success", title: "Standard formats that were missing are back", showConfirmButton: false, timer: 1800 }); } catch (err) { Swal.fire("Could not restore", errMsg(err, "Failed."), "error"); }
  };
  const preview = async (config) => { setPreviewing(true); await openBlobPdf(() => api.post("/quotations/formats/preview", { config, accent, showPrice }, { responseType: "blob" })); setPreviewing(false); };

  if (!data) return <div className="p-8"><Loader2 className="animate-spin text-slate-400" /></div>;

  if (!cur) {
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-sm text-slate-500 max-w-2xl">A format decides how a quotation looks: what comes first, which table columns are shown, whether prices are shown and in what order the sections come. Build your own here and pick it when you create or regenerate a quotation. The four standard formats are listed here too: edit or delete them like any other (Restore brings back deleted ones). Quotations made earlier keep their look.</p>
          <button type="button" onClick={restore} className="ml-auto inline-flex items-center gap-2 px-3.5 py-2.5 rounded-xl border border-slate-300 text-slate-700 text-sm font-bold hover:bg-slate-50"><RefreshCw size={15} /> Restore standard formats</button>
          <button type="button" onClick={() => setCur(blankFormat(data.defaults))} className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-bold hover:bg-indigo-700"><Plus size={16} /> New format</button>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500"><tr><th className="px-4 py-3 w-12">#</th><th className="px-4 py-3">Format name</th><th className="px-4 py-3">Items shown as</th><th className="px-4 py-3">Columns</th><th className="px-4 py-3 text-right">Actions</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {data.formats.length === 0 ? <tr><td colSpan={5} className="px-4 py-10 text-center text-slate-400">No format yet. Click &quot;New format&quot; or &quot;Restore standard formats&quot;.</td></tr>
                : data.formats.map((f, i) => (
                  <tr key={f.guid}>
                    <td className="px-4 py-3 text-xs font-bold text-slate-400 tabular-nums">{i + 1}</td>
                    <td className="px-4 py-3 font-bold text-slate-700">{f.name}</td>
                    <td className="px-4 py-3 text-slate-600">{{ table: "A table", spec: "Particulars / Specification", text: "Plain text", invoice: "Tax invoice table" }[f.config.itemsStyle]}</td>
                    <td className="px-4 py-3 text-xs text-slate-500">{f.config.itemsStyle === "table" ? f.config.columns.map((k) => COLS.find((c) => c[0] === k)?.[1] || k).join(", ") : "-"}</td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <button type="button" onClick={() => preview(f.config)} className="px-2.5 py-1.5 rounded-lg text-xs font-bold text-slate-600 hover:bg-slate-100 inline-flex items-center gap-1"><Eye size={14} /> Preview</button>
                      <button type="button" onClick={() => setCur({ guid: f.guid, name: f.name, config: f.config })} className="px-2.5 py-1.5 rounded-lg text-xs font-bold text-indigo-600 hover:bg-indigo-50 inline-flex items-center gap-1"><Pencil size={14} /> Edit</button>
                      <button type="button" onClick={() => setCur({ guid: "", name: `${f.name} (copy)`, config: f.config })} className="px-2.5 py-1.5 rounded-lg text-xs font-bold text-slate-600 hover:bg-slate-100 inline-flex items-center gap-1"><Copy size={14} /> Copy</button>
                      <button type="button" onClick={() => del(f)} aria-label={`Delete ${f.name}`} className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50"><Trash2 size={15} /></button>
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  const c = cur.config;
  const chk = "w-4 h-4";
  return (
    <div className="space-y-5">
      <div className="bg-white border border-slate-200 rounded-2xl p-5 grid gap-4 md:grid-cols-4">
        <h2 className="font-black text-slate-800 md:col-span-4">{cur.guid ? "Edit format" : "New format"}</h2>
        <div className="md:col-span-2"><label htmlFor="fm-name" className={lbl}>Format name</label><input id="fm-name" value={cur.name} onChange={(e) => setCur({ ...cur, name: e.target.value })} className={inp} placeholder="e.g. Tender - specification only" /></div>
        <div className="md:col-span-2"><label htmlFor="fm-to" className={lbl}>Top part of the letter</label><select id="fm-to" value={c.toStyle} onChange={(e) => setCfg({ toStyle: e.target.value })} className={inp}><option value="letter">Letter: To, Subject, Dear Sir/Madam</option><option value="boxes">Boxes: Quotation to / Shipped to</option></select></div>
        <div className="md:col-span-4 flex flex-wrap gap-x-6 gap-y-2 text-sm font-semibold text-slate-600">
          <label className="flex items-center gap-2"><input type="checkbox" className={chk} checked={c.showSubject} onChange={(e) => setCfg({ showSubject: e.target.checked })} /> Show subject</label>
          <label className="flex items-center gap-2"><input type="checkbox" className={chk} checked={c.showReference} onChange={(e) => setCfg({ showReference: e.target.checked })} /> Show reference</label>
          <label className="flex items-center gap-2"><input type="checkbox" className={chk} checked={c.showIntro} onChange={(e) => setCfg({ showIntro: e.target.checked })} /> Show opening line</label>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-2xl p-5 grid gap-4 md:grid-cols-4">
        <h2 className="font-black text-slate-800 md:col-span-4">Items</h2>
        <div className="md:col-span-2"><label htmlFor="fm-style" className={lbl}>Show the items as</label><select id="fm-style" value={c.itemsStyle} onChange={(e) => setCfg({ itemsStyle: e.target.value })} className={inp}><option value="table">One table with the columns I choose</option><option value="spec">Particulars / Specification table (and a price box)</option><option value="text">Plain text, no table</option><option value="invoice">Tax invoice table (HSN, CGST / SGST, tax summary; always with prices)</option></select></div>
        <div className="md:col-span-2"><label htmlFor="fm-head" className={lbl}>Heading above the items (empty = none)</label><input id="fm-head" value={c.itemsHeading} onChange={(e) => setCfg({ itemsHeading: e.target.value })} className={inp} /></div>
        {c.itemsStyle === "table" && (
          <div className="md:col-span-4"><span className={lbl}>Table columns</span>
            <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm font-semibold text-slate-600">
              {COLS.map(([k, label]) => <label key={k} className="flex items-center gap-2"><input type="checkbox" className={chk} checked={c.columns.includes(k)} disabled={k === "name"} onChange={() => toggleCol(k)} /> {label}</label>)}
            </div>
            <p className="text-xs text-slate-400 mt-1">Price columns are left out automatically on a quotation where &quot;Show prices&quot; is switched off. If Specification is not a column, the specification lines are printed under the item name.</p>
          </div>
        )}
        {c.itemsStyle === "spec" && <label className="md:col-span-4 flex items-center gap-2 text-sm font-semibold text-slate-600"><input type="checkbox" className={chk} checked={c.priceBox} onChange={(e) => setCfg({ priceBox: e.target.checked })} /> Show a price box under the table</label>}
        {c.itemsStyle !== "spec" && c.itemsStyle !== "invoice" && <label className="md:col-span-2 flex items-center gap-2 text-sm font-semibold text-slate-600"><input type="checkbox" className={chk} checked={c.showGrandTotal} onChange={(e) => setCfg({ showGrandTotal: e.target.checked })} /> Show the grand total</label>}
        <label className="md:col-span-2 flex items-center gap-2 text-sm font-semibold text-slate-600"><input type="checkbox" className={chk} checked={c.showWords} onChange={(e) => setCfg({ showWords: e.target.checked })} /> Show the amount in words</label>
      </div>

      <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
        <h2 className="font-black text-slate-800">Sections after the items</h2>
        <p className="text-xs text-slate-500">Tick what to show and move them up or down to set the order.</p>
        {[...c.sections, ...["extras", "terms"].filter((s) => !c.sections.includes(s))].map((s) => {
          const on = c.sections.includes(s);
          return (
            <div key={s} className="flex items-center gap-3">
              <label className="flex items-center gap-2 text-sm font-semibold text-slate-700 w-64"><input type="checkbox" className={chk} checked={on} onChange={() => toggleSection(s)} /> {s === "extras" ? "Extra sections (written on each quotation)" : "Terms & Conditions"}</label>
              <button type="button" disabled={!on} onClick={() => moveSection(s, -1)} aria-label="Move up" className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 disabled:opacity-30"><ArrowUp size={15} /></button>
              <button type="button" disabled={!on} onClick={() => moveSection(s, 1)} aria-label="Move down" className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 disabled:opacity-30"><ArrowDown size={15} /></button>
            </div>
          );
        })}
        <div className="max-w-sm"><label htmlFor="fm-terms" className={lbl}>Heading of the terms (empty = none)</label><input id="fm-terms" value={c.termsHeading} onChange={(e) => setCfg({ termsHeading: e.target.value })} className={inp} /></div>
      </div>

      <div className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-wrap items-center gap-4">
        <h2 className="font-black text-slate-800 mr-2">Preview</h2>
        <label className="flex items-center gap-2 text-sm font-semibold text-slate-600" htmlFor="fm-acc">Colour <input id="fm-acc" type="color" value={accent} onChange={(e) => setAccent(e.target.value)} className="w-9 h-8 p-0 border border-slate-300 rounded" /></label>
        <label className="flex items-center gap-2 text-sm font-semibold text-slate-600"><input type="checkbox" className={chk} checked={showPrice} onChange={(e) => setShowPrice(e.target.checked)} /> With prices</label>
        <button type="button" onClick={() => preview(cur.config)} disabled={previewing} className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-slate-300 text-slate-700 text-sm font-bold hover:bg-slate-50 disabled:opacity-50">{previewing ? <Loader2 size={15} className="animate-spin" /> : <Eye size={15} />} Preview PDF (sample data)</button>
      </div>

      <div className="flex gap-3 pb-6">
        <button type="button" onClick={save} disabled={saving} className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-bold hover:bg-indigo-700 disabled:opacity-50">{saving ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />} Save format</button>
        <button type="button" onClick={() => setCur(null)} className="px-5 py-2.5 rounded-xl text-slate-500 text-sm font-bold hover:bg-slate-100">Cancel</button>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ regeneration limits (Admin)
// per user: default | unlimited | a number (0 = may not regenerate). It counts per quotation.
const modeOf = (v) => (v === null ? "default" : v === -1 ? "unlimited" : "number");
function RegenLimits() {
  const [data, setData] = useState(null);
  const [rows, setRows] = useState([]); // { userId, mode, n }
  const [def, setDef] = useState({ mode: "number", n: 3 });
  const [saving, setSaving] = useState(false);
  const [q, setQ] = useState("");
  // the table can get long: search by name / username / role, and a page at a time (row i of `rows` belongs to user i of `data.users`)
  const ql = q.trim().toLowerCase();
  const listed = (data?.users || []).map((u, i) => ({ u, i })).filter(({ u }) => !ql || [u.name, u.username, u.role].some((v) => String(v || "").toLowerCase().includes(ql)));
  const pg = usePaged(listed, { size: 10, resetKey: ql });

  const apply = useCallback((d) => {
    setData(d);
    setDef({ mode: d.defaultLimit === -1 ? "unlimited" : "number", n: d.defaultLimit === -1 ? 3 : d.defaultLimit });
    setRows(d.users.map((u) => ({ userId: u.userId, mode: modeOf(u.limit), n: u.limit !== null && u.limit >= 0 ? u.limit : 3 })));
  }, []);
  useEffect(() => { (async () => { try { apply((await api.get("/quotations/regen-limits")).data); } catch (err) { Swal.fire("Could not load", errMsg(err, "Failed to load the limits."), "error"); } })(); }, [apply]);

  const setRow = (i, p) => setRows((a) => a.map((r, k) => (k === i ? { ...r, ...p } : r)));
  const save = async () => {
    setSaving(true);
    try {
      const body = {
        defaultLimit: def.mode === "unlimited" ? -1 : Number(def.n),
        limits: rows.map((r) => ({ userId: r.userId, limit: r.mode === "default" ? null : r.mode === "unlimited" ? -1 : Number(r.n) })),
      };
      apply((await api.put("/quotations/regen-limits", body)).data);
      Swal.fire({ toast: true, position: "top-end", icon: "success", title: "Limits saved", showConfirmButton: false, timer: 1500 });
    } catch (err) { Swal.fire("Could not save", errMsg(err, "Failed."), "error"); } finally { setSaving(false); }
  };

  return (
    <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
      <div>
        <h2 className="font-black text-slate-800">Regeneration limits</h2>
        <p className="text-sm text-slate-500">How many times a user may ask the AI to write a saved quotation again (Regenerate). The count is per quotation. Admins are always unlimited. A user with no rule of their own gets the default.</p>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <div><label htmlFor="rl-def-mode" className={lbl}>Default for everyone else</label>
          <select id="rl-def-mode" value={def.mode} onChange={(e) => setDef({ ...def, mode: e.target.value })} className={inp}><option value="number">A fixed number</option><option value="unlimited">Unlimited</option></select></div>
        {def.mode === "number" && <div><label htmlFor="rl-def-n" className={lbl}>Times per quotation</label><input id="rl-def-n" type="number" min={0} max={1000} value={def.n} onChange={(e) => setDef({ ...def, n: e.target.value })} className={`${inp} w-28`} /></div>}
      </div>
      <div className="relative max-w-sm">
        <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden="true" />
        <input type="search" aria-label="Search users" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, email or role…" className={`${inp} pl-9`} />
      </div>
      <div className="border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500"><tr><th className="px-4 py-2.5 w-12">#</th><th className="px-4 py-2.5">User</th><th className="px-4 py-2.5">Role</th><th className="px-4 py-2.5">Allowed</th><th className="px-4 py-2.5 text-right">Used so far</th></tr></thead>
          <tbody className="divide-y divide-slate-100">
            {!data ? <tr><td colSpan={5} className="px-4 py-8 text-center"><Loader2 className="animate-spin inline text-slate-400" /></td></tr>
              : data.users.length === 0 ? <tr><td colSpan={5} className="px-4 py-8 text-center text-slate-400">No other users.</td></tr>
              : listed.length === 0 ? <tr><td colSpan={5} className="px-4 py-8 text-center text-slate-400">No user matches &quot;{q}&quot;.</td></tr>
              : pg.rows.map(({ u, i }, k) => (
                <tr key={u.userId}>
                  <td className="px-4 py-2.5 text-xs font-bold text-slate-400 tabular-nums">{pg.offset + k + 1}</td>
                  <td className="px-4 py-2.5 font-semibold text-slate-700">{u.name}<div className="text-xs text-slate-400 font-normal">{u.username}</div></td>
                  <td className="px-4 py-2.5 text-slate-500">{u.role}</td>
                  <td className="px-4 py-2.5">
                    <div className="flex items-center gap-2">
                      <select aria-label={`Allowed for ${u.name}`} value={rows[i]?.mode || "default"} onChange={(e) => setRow(i, { mode: e.target.value })} className={`${inp} w-44`}><option value="default">Default ({def.mode === "unlimited" ? "unlimited" : def.n})</option><option value="number">A fixed number</option><option value="unlimited">Unlimited</option></select>
                      {rows[i]?.mode === "number" && <input aria-label={`Times for ${u.name}`} type="number" min={0} max={1000} value={rows[i].n} onChange={(e) => setRow(i, { n: e.target.value })} className={`${inp} w-24`} />}
                    </div>
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono text-slate-600">{u.totalUsed}</td>
                </tr>
              ))}
          </tbody>
        </table>
        </div>
        <Pagination currentPage={pg.page} pageSize={pg.pageSize} totalRecords={pg.total} onPageChange={pg.setPage} onPageSizeChange={pg.setPageSize} />
      </div>
      <button type="button" onClick={save} disabled={saving || !data} className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-bold hover:bg-indigo-700 disabled:opacity-40">{saving ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />} Save limits</button>
    </div>
  );
}

// ------------------------------------------------------------------ settings (Admin)
function SettingsTab({ boot, reload }) {
  const s0 = boot.settings;
  const [s, setS] = useState({ numberPrefix: s0?.numberPrefix || "QTN", nextNumber: "", signatoryName: s0?.signatoryName || "", signatoryTitle: s0?.signatoryTitle || "Authorized Signatory", deliveryDays: s0?.deliveryDays ?? 7, paymentDays: s0?.paymentDays ?? 15, validityDays: s0?.validityDays ?? 30, gstPct: s0?.gstPct ?? 18 });
  const [saving, setSaving] = useState(false);
  const [previews, setPreviews] = useState({});
  const [busyKind, setBusyKind] = useState("");

  const loadPreviews = useCallback(async () => {
    const out = {};
    for (const k of KINDS) {
      if (!boot.settings?.assets?.[k.kind]) continue;
      try { out[k.kind] = window.URL.createObjectURL((await api.get("/quotations/settings/asset", { params: { kind: k.kind }, responseType: "blob" })).data); } catch { /* no preview */ }
    }
    setPreviews(out);
  }, [boot.settings]);
  useEffect(() => { loadPreviews(); }, [loadPreviews]);

  const save = async () => {
    setSaving(true);
    try {
      await api.put("/quotations/settings", { ...s, nextNumber: s.nextNumber || undefined });
      Swal.fire({ toast: true, position: "top-end", icon: "success", title: "Saved", showConfirmButton: false, timer: 1500 });
      setS((p) => ({ ...p, nextNumber: "" }));
      await reload();
    } catch (err) { Swal.fire("Could not save", errMsg(err, "Failed."), "error"); } finally { setSaving(false); }
  };

  const upload = (kind, file) => {
    if (!file) return;
    if (!/^image\/(png|jpeg)$/.test(file.type)) { Swal.fire("PNG or JPG only", "Choose a PNG or JPG image.", "info"); return; }
    if (file.size > 1.5 * 1024 * 1024) { Swal.fire("File too large", "Keep it under 1.5 MB.", "info"); return; }
    const reader = new FileReader();
    reader.onload = async () => {
      setBusyKind(kind);
      try { await api.put("/quotations/settings/asset", { kind, dataUrl: reader.result }); await reload(); } catch (err) { Swal.fire("Could not upload", errMsg(err, "Failed."), "error"); } finally { setBusyKind(""); }
    };
    reader.readAsDataURL(file);
  };
  const removeImg = async (kind) => { try { await api.delete("/quotations/settings/asset", { params: { kind } }); await reload(); } catch (err) { Swal.fire("Could not remove", errMsg(err, "Failed."), "error"); } };

  return (
    <div className="space-y-5">
      <div className="bg-indigo-50 border border-indigo-100 rounded-2xl p-4 text-sm text-indigo-900">These settings are for <b>{boot.firm?.name}</b> only. Every company that has Quotations switched on keeps its own letterhead images, number series and formats. To switch Quotations on or off for a company, use Company Master &gt; Edit company &gt; Features.</div>

      <div className="bg-white border border-slate-200 rounded-2xl p-5 grid gap-4 md:grid-cols-4">
        <h2 className="font-black text-slate-800 md:col-span-4">Number series and defaults</h2>
        <div className="md:col-span-3"><label htmlFor="qs-prefix" className={lbl}>Number prefix (a quotation looks like PREFIX/26-27/2511/1156: financial year, day+month and hour+minute are added automatically)</label><input id="qs-prefix" value={s.numberPrefix} onChange={(e) => setS({ ...s, numberPrefix: e.target.value })} className={inp} placeholder="APDS/QTN" /></div>
        <div><label htmlFor="qs-gst" className={lbl}>Default GST %</label><input id="qs-gst" type="number" min={0} max={40} step="0.01" value={s.gstPct} onChange={(e) => setS({ ...s, gstPct: e.target.value })} className={inp} /></div>
        <div className="md:col-span-2"><label htmlFor="qs-sig" className={lbl}>Signatory name</label><input id="qs-sig" value={s.signatoryName} onChange={(e) => setS({ ...s, signatoryName: e.target.value })} className={inp} /></div>
        <div className="md:col-span-2"><label htmlFor="qs-sigt" className={lbl}>Designation</label><input id="qs-sigt" value={s.signatoryTitle} onChange={(e) => setS({ ...s, signatoryTitle: e.target.value })} className={inp} /></div>
        <div><label htmlFor="qs-del" className={lbl}>Delivery (days)</label><input id="qs-del" type="number" min={0} value={s.deliveryDays} onChange={(e) => setS({ ...s, deliveryDays: e.target.value })} className={inp} /></div>
        <div><label htmlFor="qs-pay" className={lbl}>Payment (days)</label><input id="qs-pay" type="number" min={0} value={s.paymentDays} onChange={(e) => setS({ ...s, paymentDays: e.target.value })} className={inp} /></div>
        <div><label htmlFor="qs-val" className={lbl}>Validity (days)</label><input id="qs-val" type="number" min={1} value={s.validityDays} onChange={(e) => setS({ ...s, validityDays: e.target.value })} className={inp} /></div>
        <div className="md:col-span-4"><button type="button" onClick={save} disabled={saving} className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-bold hover:bg-indigo-700 disabled:opacity-40">{saving ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />} Save settings</button></div>
      </div>

      <RegenLimits />

      {boot.firm && (
        <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
          <h2 className="font-black text-slate-800">Quotation-only header / footer pictures (optional)</h2>
          <p className="text-xs text-slate-500">The company&apos;s full letterhead (set once in <b>Company Master → Edit company</b>) is used for the Quotation automatically. Upload a Header / Footer picture here only if the Quotation needs a <b>different</b> letterhead: these then replace it for Quotations. Signature and Stamp are always used.</p>
          <div className="grid gap-4 md:grid-cols-2">
            {KINDS.map((k) => (
              <div key={k.kind} className="border border-slate-200 rounded-xl p-4 space-y-2">
                <div className="font-bold text-slate-700 text-sm">{k.label}</div>
                <div className="text-xs text-slate-500">{k.hint}</div>
                <div className="min-h-[70px] bg-slate-50 border border-dashed border-slate-300 rounded-lg flex items-center justify-center overflow-hidden">
                  {previews[k.kind] ? /* eslint-disable-next-line @next/next/no-img-element */ <img src={previews[k.kind]} alt={k.label} className="max-h-28 max-w-full object-contain" /> : <span className="text-xs text-slate-400">Not uploaded</span>}
                </div>
                <div className="flex gap-2">
                  <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-bold text-slate-700 hover:bg-slate-50 cursor-pointer">
                    {busyKind === k.kind ? <Loader2 size={14} className="animate-spin" /> : <ImagePlus size={14} />} {boot.settings?.assets?.[k.kind] ? "Replace" : "Upload"}
                    <input type="file" accept="image/png,image/jpeg" className="hidden" aria-label={`Upload ${k.label}`} onChange={(e) => { upload(k.kind, e.target.files?.[0]); e.target.value = ""; }} />
                  </label>
                  {boot.settings?.assets?.[k.kind] && <button type="button" onClick={() => removeImg(k.kind)} className="px-3 py-1.5 rounded-lg text-xs font-bold text-rose-600 hover:bg-rose-50">Remove</button>}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
