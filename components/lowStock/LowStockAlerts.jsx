"use client";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { ShieldAlert, Loader2, Plus, Trash2, Mail, RefreshCw, Search, Save } from "lucide-react";
import Swal from "sweetalert2";
import api from "@/lib/client/apiClient";

const inp = "px-3 py-2 text-sm border border-slate-300 rounded-xl bg-white outline-none focus:ring-2 focus:ring-indigo-500";
const when = (v) => (v ? new Date(v).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "");
const errMsg = (err, fb) => err?.response?.data?.message || err?.message || fb;

export default function LowStockAlerts() {
  const [items, setItems] = useState([]);
  const [settings, setSettings] = useState(null);
  const [form, setForm] = useState({ emails: "", repeatDays: "0", mailEnabled: true });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [checking, setChecking] = useState(false);
  const [edits, setEdits] = useState({}); // itemVariantId -> level being typed

  // picker for adding an item to watch
  const [q, setQ] = useState("");
  const [found, setFound] = useState([]);
  const [searching, setSearching] = useState(false);
  const [picked, setPicked] = useState(null);
  const [newLevel, setNewLevel] = useState("");
  const timer = useRef(null);

  const load = useCallback(async () => {
    try {
      const { data } = await api.get("/low-stock");
      setItems(data.items || []);
      setSettings(data.settings);
      setForm({ emails: data.settings.emails, repeatDays: String(data.settings.repeatDays), mailEnabled: data.settings.mailEnabled });
      setEdits({});
    } catch (err) {
      Swal.fire("Could not load", errMsg(err, "Failed to load Low Stock Alerts."), "error");
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    clearTimeout(timer.current);
    if (picked || q.trim().length < 2) { setFound([]); return undefined; }
    timer.current = setTimeout(async () => {
      setSearching(true);
      try { setFound((await api.get("/low-stock/variants", { params: { q } })).data.items || []); } catch { setFound([]); } finally { setSearching(false); }
    }, 300);
    return () => clearTimeout(timer.current);
  }, [q, picked]);

  const setLevel = async (id, level) => {
    try {
      await api.put(`/low-stock/${id}`, { level });
      await load();
      return true;
    } catch (err) {
      Swal.fire("Could not save", errMsg(err, "Failed to save."), "error");
      return false;
    }
  };

  const addItem = async () => {
    if (!picked) return;
    if (newLevel === "" || Number(newLevel) < 0) { Swal.fire("Enter the level", "Type the quantity at or below which you want the alert (for example 5).", "info"); return; }
    if (await setLevel(picked.itemVariantId, Number(newLevel))) { setPicked(null); setQ(""); setNewLevel(""); }
  };

  const removeItem = async (it) => {
    const r = await Swal.fire({ title: "Stop watching this item?", text: it.item, icon: "question", showCancelButton: true, confirmButtonText: "Yes, stop" });
    if (r.isConfirmed) setLevel(it.itemVariantId, null);
  };

  const saveSettings = async () => {
    setSaving(true);
    try {
      const { data } = await api.put("/low-stock", { emails: form.emails, repeatDays: Number(form.repeatDays), mailEnabled: form.mailEnabled });
      setSettings(data.settings);
      Swal.fire({ toast: true, position: "top-end", icon: "success", title: "Saved", showConfirmButton: false, timer: 1500 });
    } catch (err) {
      Swal.fire("Could not save", errMsg(err, "Failed to save."), "error");
    } finally {
      setSaving(false);
    }
  };

  const checkNow = async () => {
    setChecking(true);
    try {
      const { data } = await api.post("/low-stock/check");
      const lines = [`${data.watched} item(s) watched, ${data.low} at or below the level.`, data.alerted ? `${data.alerted} new alert(s) sent as notification.` : "No new alert was due."];
      if (data.alerted && data.mailRecipients) lines.push(data.queued ? "Mail is waiting for your OK (Mails to approve)." : data.mailed ? "Mail sent." : `Mail NOT sent${data.mailError ? `: ${data.mailError}` : "."}`);
      Swal.fire("Checked", lines.join("<br>"), data.mailError ? "warning" : "success");
      await load();
    } catch (err) {
      Swal.fire("Could not check", errMsg(err, "Failed to check."), "error");
    } finally {
      setChecking(false);
    }
  };

  if (loading) return <div className="p-8"><Loader2 className="animate-spin text-slate-400" /></div>;
  const settingsDirty = settings && (form.emails !== settings.emails || String(settings.repeatDays) !== String(form.repeatDays) || form.mailEnabled !== settings.mailEnabled);

  return (
    <div className="w-full p-4 md:p-6 space-y-5">
      <div className="flex flex-wrap items-center gap-4">
        <div className="bg-gradient-to-br from-amber-500 to-rose-500 p-3.5 rounded-2xl shadow-md text-white"><ShieldAlert size={24} /></div>
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-slate-800">Low Stock Alerts</h1>
          <p className="text-sm font-medium text-slate-500">Choose the items you want to watch and the quantity at which you want the alert. Only these items alert; all others are ignored.</p>
        </div>
        <button type="button" onClick={checkNow} disabled={checking} className="ml-auto inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-slate-300 bg-white text-slate-700 font-bold text-sm hover:bg-slate-50 disabled:opacity-50">
          {checking ? <Loader2 size={16} className="animate-spin" /> : <RefreshCw size={16} />} Check now
        </button>
      </div>

      {/* add an item */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5">
        <h2 className="font-black text-slate-800 mb-3">Watch another item</h2>
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex-1 min-w-[260px] relative">
            <label htmlFor="ls-q" className="block text-xs font-bold text-slate-500 mb-1">Item</label>
            {picked ? (
              <div className="flex items-center gap-2 px-3 py-2 border border-indigo-300 bg-indigo-50 rounded-xl text-sm font-bold text-indigo-800">
                <span className="flex-1 truncate">{picked.item} <span className="font-medium text-indigo-500">({picked.qty} in stock)</span></span>
                <button type="button" onClick={() => { setPicked(null); setQ(""); }} className="text-indigo-500 hover:text-indigo-800" aria-label="Choose another item">change</button>
              </div>
            ) : (
              <div className="relative">
                <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input id="ls-q" value={q} onChange={(e) => setQ(e.target.value)} placeholder="type at least 2 letters of the item name" className={`${inp} w-full pl-9`} autoComplete="off" />
                {(found.length > 0 || searching) && (
                  <div className="absolute z-20 left-0 right-0 mt-1 bg-white border border-slate-200 rounded-xl shadow-lg max-h-64 overflow-auto">
                    {searching && <div className="px-3 py-2 text-xs text-slate-400">Searching...</div>}
                    {found.map((v) => (
                      <button type="button" key={v.itemVariantId} onClick={() => { setPicked(v); setFound([]); }} className="w-full text-left px-3 py-2 text-sm hover:bg-indigo-50 flex justify-between gap-3">
                        <span className="truncate">{v.item}</span><span className="text-xs text-slate-400 shrink-0">{v.qty} in stock</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
          <div>
            <label htmlFor="ls-level" className="block text-xs font-bold text-slate-500 mb-1">Alert when stock is</label>
            <div className="flex items-center gap-2"><input id="ls-level" type="number" min={0} value={newLevel} onChange={(e) => setNewLevel(e.target.value)} placeholder="e.g. 5" className={`${inp} w-28`} /><span className="text-sm text-slate-500">or less</span></div>
          </div>
          <button type="button" onClick={addItem} disabled={!picked} className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-indigo-600 text-white text-sm font-bold hover:bg-indigo-700 disabled:opacity-40"><Plus size={16} /> Watch</button>
        </div>
      </div>

      {/* watched items */}
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
              <tr><th className="px-4 py-3 w-12">#</th><th className="px-4 py-3">Item</th><th className="px-4 py-3 text-right">In stock now</th><th className="px-4 py-3">Alert at or below</th><th className="px-4 py-3">Status</th><th className="px-4 py-3">Last alert</th><th className="px-4 py-3" /></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.length === 0 ? <tr><td colSpan={7} className="px-4 py-10 text-center text-slate-400">No item is being watched yet. Pick one above and set the quantity.</td></tr>
                : items.map((it, idx) => {
                  const typed = edits[it.itemVariantId];
                  const changed = typed !== undefined && String(typed) !== String(it.level);
                  return (
                    <tr key={it.itemVariantId} className={it.low ? "bg-rose-50/40" : ""}>
                      <td className="px-4 py-3 text-xs font-bold text-slate-400 tabular-nums">{idx + 1}</td>
                      <td className="px-4 py-3 font-semibold text-slate-700 max-w-[360px]">{it.item}{it.serialized ? <span className="ml-2 text-[10px] font-black px-1.5 py-0.5 rounded bg-slate-100 text-slate-500">Serialized</span> : null}</td>
                      <td className={`px-4 py-3 text-right font-mono font-black ${it.low ? "text-rose-600" : "text-slate-700"}`}>{it.qty}</td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          <input aria-label={`Alert level for ${it.item}`} type="number" min={0} value={typed ?? it.level} onChange={(e) => setEdits({ ...edits, [it.itemVariantId]: e.target.value })} className={`${inp} w-24`} />
                          {changed && <button type="button" onClick={() => setLevel(it.itemVariantId, Number(typed))} className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 text-white text-xs font-bold"><Save size={12} /> Save</button>}
                        </div>
                      </td>
                      <td className="px-4 py-3">{it.low ? <span className="text-[11px] font-black px-2 py-0.5 rounded-full bg-rose-100 text-rose-700">LOW</span> : <span className="text-[11px] font-black px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700">OK</span>}</td>
                      <td className="px-4 py-3 text-xs text-slate-500 whitespace-nowrap">{when(it.lastAlertAt)}</td>
                      <td className="px-4 py-3 text-right"><button type="button" onClick={() => removeItem(it)} aria-label={`Stop watching ${it.item}`} className="p-2 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50"><Trash2 size={16} /></button></td>
                    </tr>
                  );
                })}
            </tbody>
          </table>
        </div>
      </div>

      {/* mail settings */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
        <div className="flex items-center gap-2"><Mail size={18} className="text-indigo-600" /><h2 className="font-black text-slate-800">Alert mail</h2></div>
        <p className="text-sm text-slate-500">A notification always goes to the people who can edit inventory. If you also want a mail, switch it on and add the addresses (one summary mail per company, sent from its email account).</p>
        <label htmlFor="ls-mail-on" className="flex items-center gap-2 text-sm font-semibold text-slate-700"><input id="ls-mail-on" type="checkbox" checked={form.mailEnabled} onChange={(e) => setForm({ ...form, mailEnabled: e.target.checked })} className="w-4 h-4" /> Send mail too</label>
        <div>
          <label htmlFor="ls-emails" className="block text-xs font-bold text-slate-500 mb-1">Mail to (separate with commas)</label>
          <input id="ls-emails" value={form.emails} onChange={(e) => setForm({ ...form, emails: e.target.value })} placeholder="stock@company.com, owner@company.com" className={`${inp} w-full`} />
        </div>
        <div>
          <label htmlFor="ls-repeat" className="block text-xs font-bold text-slate-500 mb-1">Repeat the alert while stock stays low, every (days)</label>
          <div className="flex items-center gap-2"><input id="ls-repeat" type="number" min={0} max={365} value={form.repeatDays} onChange={(e) => setForm({ ...form, repeatDays: e.target.value })} className={`${inp} w-24`} /><span className="text-sm text-slate-500">0 = alert only once, when it becomes low (it alerts again after stock goes up and falls again)</span></div>
        </div>
        <button type="button" onClick={saveSettings} disabled={saving || !settingsDirty} className="inline-flex items-center gap-2 px-5 py-2 rounded-xl bg-indigo-600 text-white text-sm font-bold hover:bg-indigo-700 disabled:opacity-40">{saving ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />} Save settings</button>
      </div>
    </div>
  );
}
