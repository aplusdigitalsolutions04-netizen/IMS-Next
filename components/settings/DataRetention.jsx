"use client";
import React, { useCallback, useEffect, useState } from "react";
import { DatabaseZap, Loader2, Save, Trash2, Bell, ScrollText, Link2 } from "lucide-react";
import Swal from "sweetalert2";
import { dataRetentionService } from "@/lib/services/dataRetentionService";

const errMsg = (err, fallback) => err?.response?.data?.message || err?.message || fallback;
const dateOf = (v) => (v ? new Date(v).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "-");
const num = (v) => Number(v || 0).toLocaleString("en-IN");
const inp = "w-40 px-3.5 py-2.5 text-sm border border-slate-300 rounded-xl outline-none focus:ring-2 focus:ring-indigo-500 bg-white";

const GROUPS = [
  { title: "Notifications", icon: Bell, statKey: "notifications", fields: ["notificationDays"], statLabel: "notifications" },
  { title: "API logs", icon: ScrollText, statKey: "apiLogs", fields: ["apiLogDays", "apiLogErrorDays"], statLabel: "API log rows" },
  { title: "Shared file links (Excel)", icon: Link2, fields: ["excelLinkDays"], zeroText: "Off: links never expire" },
];

export default function DataRetention() {
  const [data, setData] = useState(null);
  const [form, setForm] = useState({});
  const [saving, setSaving] = useState(false);
  const [cleaning, setCleaning] = useState(false);

  const load = useCallback(async () => {
    try {
      const d = await dataRetentionService.get();
      setData(d);
      setForm(Object.fromEntries(Object.entries(d.days).map(([k, v]) => [k, String(v)])));
    } catch (err) {
      Swal.fire("Could not load", errMsg(err, "Failed to load the settings."), "error");
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const dirty = data && Object.entries(data.days).some(([k, v]) => String(v) !== String(form[k]));

  const save = async () => {
    setSaving(true);
    try {
      await dataRetentionService.save(Object.fromEntries(Object.entries(form).map(([k, v]) => [k, v === "" ? "" : Number(v)])));
      Swal.fire({ toast: true, position: "top-end", icon: "success", title: "Saved", showConfirmButton: false, timer: 1800 });
      await load();
    } catch (err) {
      Swal.fire("Could not save", errMsg(err, "Failed to save."), "error");
    } finally {
      setSaving(false);
    }
  };

  const cleanNow = async () => {
    const r = await Swal.fire({
      title: "Delete old data now?", html: "Everything older than the days above is deleted <b>permanently</b>. It also runs by itself every 6 hours.",
      icon: "warning", showCancelButton: true, confirmButtonText: "Delete now", confirmButtonColor: "#dc2626",
    });
    if (!r.isConfirmed) return;
    setCleaning(true);
    try {
      const res = await dataRetentionService.runNow();
      Swal.fire("Done", `Deleted ${num(res.deleted.notifications)} notification(s) and ${num(res.deleted.apiLogs)} API log row(s).`, "success");
      await load();
    } catch (err) {
      Swal.fire("Could not clean", errMsg(err, "Failed to run the cleanup."), "error");
    } finally {
      setCleaning(false);
    }
  };

  if (!data) return <div className="p-8"><Loader2 className="animate-spin text-slate-400" /></div>;
  const meta = Object.fromEntries(data.settings.map((s) => [s.field, s]));

  return (
    <div className="w-full p-4 md:p-6 space-y-6">
      <div className="flex flex-wrap items-center gap-4">
        <div className="bg-gradient-to-br from-indigo-500 to-purple-600 p-3.5 rounded-2xl shadow-md shadow-indigo-100 text-white"><DatabaseZap size={24} /></div>
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-slate-800">Data Retention</h1>
          <p className="text-sm font-medium text-slate-500">Choose after how many days old notifications and API logs are deleted automatically, and for how many days the file links in a downloaded Excel keep working.</p>
        </div>
        <div className="ml-auto flex gap-2">
          <button onClick={cleanNow} disabled={cleaning} className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold rounded-xl border border-red-300 text-red-700 bg-white hover:bg-red-50 disabled:opacity-50">
            {cleaning ? <Loader2 size={16} className="animate-spin" /> : <Trash2 size={16} />} Delete old data now
          </button>
          <button onClick={save} disabled={saving || !dirty} className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold rounded-xl bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50">
            {saving ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />} Save
          </button>
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        {GROUPS.map((g) => {
          const stat = data.stats[g.statKey];
          return (
            <div key={g.title} className="bg-white border border-slate-200 rounded-2xl p-5">
              <div className="flex items-center gap-2 mb-1"><g.icon size={18} className="text-indigo-600" /><h2 className="font-black text-slate-800 text-lg">{g.title}</h2></div>
              {stat
                ? <p className="text-sm text-slate-500 mb-4">Now: <b className="text-slate-700">{num(stat.total)}</b> {g.statLabel}, oldest from <b className="text-slate-700">{dateOf(stat.oldest)}</b>.</p>
                : <p className="text-sm text-slate-500 mb-4">Files in an Order Processing Excel download open through a link. Choose how long those links keep working after the download.</p>}
              <div className="space-y-5">
                {g.fields.map((f) => (
                  <div key={f}>
                    <label className="block text-sm font-semibold text-slate-700">{meta[f].label}</label>
                    <div className="mt-1.5 flex items-center gap-3">
                      <input type="number" min={0} max={data.maxDays} step={1} value={form[f] ?? ""} onChange={(e) => setForm({ ...form, [f]: e.target.value })} className={inp} />
                      <span className="text-sm text-slate-500">{Number(form[f]) === 0 && form[f] !== "" ? <b className="text-amber-600">{g.zeroText || "Off: never deleted"}</b> : "days"}</span>
                    </div>
                    <p className="text-xs text-slate-500 mt-1.5">{meta[f].description}</p>
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>

      <p className="text-sm text-slate-500 bg-slate-50 border border-slate-200 rounded-xl px-4 py-3">
        The cleanup runs by itself about every 6 hours and deletes in small batches. Deleted rows cannot be brought back. Set a field to <b>0</b> to keep that data forever.
      </p>
    </div>
  );
}
