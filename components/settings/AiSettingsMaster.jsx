"use client";
import React, { useEffect, useState } from "react";
import { Sparkles, Loader2, KeyRound, Save, BarChart3, Filter, Eye, EyeOff, IndianRupee } from "lucide-react";
import Swal from "sweetalert2";
import { aiSettingsService } from "@/lib/services/aiSettingsService";
import Pagination from "@/components/common/Pagination";

// Mirrors SOURCE_LABELS in app/api/admin/ai-usage/route.js — every distinct
// value lib/aiParse.js's logUsage() actually writes to ai_usage_log.source
// needs an entry here, or it's invisible from this filter (shows as raw
// text in the table with no way to isolate it) — "orders-save-as-contract"
// (OrderTracking's "Save as Contract" AI extraction) was missing this way.
const SOURCE_OPTIONS = [
  { value: "", label: "All sources" },
  { value: "parse-order", label: "Order AI Parse" },
  { value: "parse-file", label: "Order File AI Parse" },
  { value: "contracts-parse", label: "Contract AI Parse" },
  { value: "orders-save-as-contract", label: "Save Order as Contract" },
];

function StatCard({ label, value }) {
  return (
    <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4">
      <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wide mb-1">{label}</p>
      <p className="text-2xl font-black text-slate-800">{value}</p>
    </div>
  );
}

const fmtNum = (n) => Number(n || 0).toLocaleString("en-IN");
const fmtCompact = (n) => {
  const v = Number(n || 0);
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(2)}M`;
  if (v >= 1_000) return `${(v / 1_000).toFixed(1)}K`;
  return String(v);
};
const dayLabel = (d) => new Date(`${d}T00:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short" });

const PERIODS = [
  { key: "today", label: "Today" },
  { key: "yesterday", label: "Yesterday" },
  { key: "last7", label: "Last 7 days" },
  { key: "month", label: "This month" },
  { key: "all", label: "All time" },
];

// Rupees and tokens at a glance: the periods, the last 30 days day by day, and who / which feature used it.
function UsageOverview({ overview, formatInr }) {
  if (!overview) return null;
  const { periods, days, sources, users, pricing } = overview;
  const maxCost = Math.max(...days.map((d) => d.costInr), 0.0001);
  const allCost = periods.all.costInr || 0;
  return (
    <div className="bg-white rounded-3xl shadow-sm border border-slate-200 p-6">
      <div className="flex flex-wrap items-center gap-3 mb-5">
        <div className="bg-emerald-50 p-2.5 rounded-xl text-emerald-600"><IndianRupee size={18} /></div>
        <div>
          <h3 className="text-lg font-black text-slate-800">Cost and tokens at a glance</h3>
          <p className="text-xs font-medium text-slate-400">Rupees are an estimate saved with every AI call (OpenAI&apos;s own bill may differ slightly).</p>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 mb-6 lg:grid-cols-5">
        {PERIODS.map((p) => {
          const v = periods[p.key];
          return (
            <div key={p.key} className={`rounded-2xl border p-4 ${p.key === "all" ? "border-indigo-200 bg-indigo-50/60" : "border-slate-200 bg-slate-50"}`}>
              <p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">{p.label}</p>
              <p className="mt-1 text-2xl font-black text-slate-800 tabular-nums">{formatInr(v.costInr)}</p>
              <p className="mt-1 text-xs font-semibold text-slate-500">{fmtNum(v.totalTokens)} tokens</p>
              <p className="text-[11px] font-medium text-slate-400">{fmtNum(v.calls)} call{v.calls === 1 ? "" : "s"}{v.calls > 0 ? ` · ${formatInr(v.costInr / v.calls)} per call` : ""}</p>
            </div>
          );
        })}
      </div>

      <div className="mb-6">
        <div className="mb-2 flex items-center justify-between">
          <p className="text-xs font-bold uppercase tracking-wide text-slate-500">Last 30 days (₹ per day)</p>
          <p className="text-[11px] font-medium text-slate-400">Hover a bar for the day&apos;s tokens</p>
        </div>
        <div className="flex h-28 items-end gap-1 rounded-2xl border border-slate-100 bg-slate-50/60 p-3">
          {days.map((d) => (
            <div key={d.day} className="group relative flex h-full flex-1 items-end" title={`${dayLabel(d.day)}: ${formatInr(d.costInr)} · ${fmtNum(d.totalTokens)} tokens · ${d.calls} calls`}>
              <div
                className={`w-full rounded-t transition-all ${d.costInr > 0 ? "bg-indigo-500 group-hover:bg-indigo-600" : "bg-slate-200"}`}
                style={{ height: `${d.costInr > 0 ? Math.max((d.costInr / maxCost) * 100, 4) : 2}%` }}
              />
            </div>
          ))}
        </div>
        <div className="mt-1 flex justify-between text-[10px] font-semibold text-slate-400"><span>{dayLabel(days[0].day)}</span><span>{dayLabel(days[days.length - 1].day)}</span></div>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <div>
          <p className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-500">By feature (all time)</p>
          <div className="overflow-hidden rounded-2xl border border-slate-200">
            <table className="w-full text-sm">
              <thead><tr className="bg-slate-50 text-left text-[10px] font-bold uppercase tracking-wide text-slate-400"><th className="px-3 py-2">Feature</th><th className="px-3 py-2 text-right">Calls</th><th className="px-3 py-2 text-right">Tokens</th><th className="px-3 py-2 text-right">Cost</th></tr></thead>
              <tbody>
                {sources.length === 0 ? <tr><td colSpan={4} className="px-3 py-6 text-center text-xs text-slate-400">Nothing used yet.</td></tr> : sources.map((r) => (
                  <tr key={r.source} className="border-t border-slate-100">
                    <td className="px-3 py-2 font-semibold text-slate-700">{r.sourceLabel}<div className="mt-1 h-1.5 w-full rounded-full bg-slate-100"><div className="h-1.5 rounded-full bg-indigo-400" style={{ width: `${allCost > 0 ? Math.max((r.costInr / allCost) * 100, 2) : 0}%` }} /></div></td>
                    <td className="px-3 py-2 text-right tabular-nums text-slate-600">{fmtNum(r.calls)}</td>
                    <td className="px-3 py-2 text-right tabular-nums text-slate-600" title={`${fmtNum(r.promptTokens)} in · ${fmtNum(r.completionTokens)} out`}>{fmtCompact(r.totalTokens)}</td>
                    <td className="px-3 py-2 text-right font-bold tabular-nums text-slate-800">{formatInr(r.costInr)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        <div>
          <p className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-500">By user (all time)</p>
          <div className="overflow-hidden rounded-2xl border border-slate-200">
            <table className="w-full text-sm">
              <thead><tr className="bg-slate-50 text-left text-[10px] font-bold uppercase tracking-wide text-slate-400"><th className="px-3 py-2">User</th><th className="px-3 py-2 text-right">Calls</th><th className="px-3 py-2 text-right">Tokens</th><th className="px-3 py-2 text-right">Cost</th></tr></thead>
              <tbody>
                {users.length === 0 ? <tr><td colSpan={4} className="px-3 py-6 text-center text-xs text-slate-400">Nothing used yet.</td></tr> : users.map((r) => (
                  <tr key={r.username} className="border-t border-slate-100">
                    <td className="px-3 py-2 font-semibold text-slate-700">{r.username}</td>
                    <td className="px-3 py-2 text-right tabular-nums text-slate-600">{fmtNum(r.calls)}</td>
                    <td className="px-3 py-2 text-right tabular-nums text-slate-600" title={`${fmtNum(r.promptTokens)} in · ${fmtNum(r.completionTokens)} out`}>{fmtCompact(r.totalTokens)}</td>
                    <td className="px-3 py-2 text-right font-bold tabular-nums text-slate-800">{formatInr(r.costInr)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <p className="mt-5 rounded-xl bg-slate-50 px-4 py-3 text-xs font-medium text-slate-500">
        How the rupees are worked out: model <b>{pricing.model}</b> costs <b>${pricing.inputPer1M}</b> per 1 million input (prompt) tokens and <b>${pricing.outputPer1M}</b> per 1 million output (completion) tokens, converted at <b>₹{pricing.usdInrRate || "88"}</b> per US dollar (change it above). Each call keeps the rupee value of the day it was made.
      </p>
    </div>
  );
}

const formatInr = (value) => `₹${Number(value || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 4 })}`;

export default function AiSettingsMaster() {
  const [settings, setSettings] = useState(null);
  const [loadingSettings, setLoadingSettings] = useState(true);
  const [keyInput, setKeyInput] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [saving, setSaving] = useState(false);
  const [rateInput, setRateInput] = useState("");
  const [savingRate, setSavingRate] = useState(false);

  const [usage, setUsage] = useState({ data: [], total: 0, summary: {}, bySource: [] });
  const [loadingUsage, setLoadingUsage] = useState(true);
  const [sourceFilter, setSourceFilter] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [page, setPage] = useState(1);
  const limit = 20;

  const loadSettings = async () => {
    setLoadingSettings(true);
    try {
      const data = await aiSettingsService.getSettings();
      setSettings(data);
      setRateInput(String(data?.usdInrRate ?? ""));
    } catch (err) {
      Swal.fire("Error", err.message || "Failed to load AI settings", "error");
    } finally {
      setLoadingSettings(false);
    }
  };

  const loadUsage = async () => {
    setLoadingUsage(true);
    try {
      const params = { page, limit };
      if (sourceFilter) params.source = sourceFilter;
      if (startDate && endDate) { params.startDate = startDate; params.endDate = endDate; }
      setUsage(await aiSettingsService.getUsage(params));
    } catch (err) {
      Swal.fire("Error", err.message || "Failed to load AI usage", "error");
    } finally {
      setLoadingUsage(false);
    }
  };

  useEffect(() => { loadSettings(); }, []);
  useEffect(() => { loadUsage(); }, [page, sourceFilter, startDate, endDate]);

  const handleSaveKey = async () => {
    const trimmed = keyInput.trim();
    if (!trimmed) return;
    setSaving(true);
    try {
      await aiSettingsService.saveKey(trimmed);
      setKeyInput("");
      setShowKey(false);
      await loadSettings();
      Swal.fire("Saved", "OpenAI API key updated.", "success");
    } catch (err) {
      Swal.fire("Error", err.message || "Failed to save API key", "error");
    } finally {
      setSaving(false);
    }
  };

  const handleSaveRate = async () => {
    const rate = Number(rateInput);
    if (!rate || rate <= 0) return;
    setSavingRate(true);
    try {
      await aiSettingsService.saveRate(rate);
      await loadSettings();
      Swal.fire("Saved", "USD → INR rate updated.", "success");
    } catch (err) {
      Swal.fire("Error", err.message || "Failed to save rate", "error");
    } finally {
      setSavingRate(false);
    }
  };

  const totalPages = Math.max(1, Math.ceil((usage.total || 0) / limit));

  return (
    <div className="space-y-6">
      {/* API Key card */}
      <div className="bg-white rounded-3xl shadow-sm border border-slate-200 p-6">
        <div className="flex items-center gap-4 mb-6">
          <div className="bg-gradient-to-br from-indigo-500 to-purple-600 p-3.5 rounded-2xl shadow-md shadow-indigo-100 text-white">
            <Sparkles size={24} />
          </div>
          <div>
            <h2 className="text-2xl font-black text-slate-800 tracking-tight">AI Settings</h2>
            <p className="text-slate-500 font-medium text-sm mt-0.5">
              OpenAI API key used by every AI feature — Order AI Parse, Order File AI Parse, and Contract AI Parse.
            </p>
          </div>
        </div>

        {loadingSettings ? (
          <div className="p-6 flex justify-center"><Loader2 className="animate-spin text-indigo-600" size={24} /></div>
        ) : (
          <>
            <div className={`flex items-center gap-3 mb-5 p-4 rounded-2xl border ${settings?.configured ? "bg-emerald-50 border-emerald-200" : "bg-amber-50 border-amber-200"}`}>
              <KeyRound size={18} className={settings?.configured ? "text-emerald-600" : "text-amber-600"} />
              <div className="text-sm">
                {settings?.configured ? (
                  <>
                    <p className="font-bold text-emerald-800">Configured — {settings.maskedKey}</p>
                    <p className="text-emerald-600 text-xs mt-0.5">
                      Source: {settings.source === "database" ? "Saved here" : "Server .env fallback"}
                      {settings.updatedBy && settings.source === "database" && ` · Last updated by ${settings.updatedBy}`}
                      {settings.updatedAt && settings.source === "database" && ` on ${new Date(settings.updatedAt).toLocaleString()}`}
                    </p>
                  </>
                ) : (
                  <p className="font-bold text-amber-800">No OpenAI API key configured yet — AI features will not work.</p>
                )}
              </div>
            </div>

            <label className="text-xs font-bold text-slate-500 uppercase tracking-wide mb-2 block">
              {settings?.configured ? "Replace API key" : "Add API key"}
            </label>
            <div className="flex gap-3">
              <div className="relative flex-1">
                <input
                  type={showKey ? "text" : "password"}
                  value={keyInput}
                  onChange={(e) => setKeyInput(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && handleSaveKey()}
                  placeholder="sk-..."
                  className="w-full bg-white border border-slate-200 rounded-xl pl-4 pr-10 py-2.5 text-sm font-mono outline-none focus:ring-2 focus:ring-indigo-100 focus:border-indigo-300"
                />
                <button type="button" onClick={() => setShowKey((v) => !v)} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600">
                  {showKey ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
              <button
                onClick={handleSaveKey}
                disabled={saving || !keyInput.trim()}
                className="bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white px-5 py-2.5 rounded-xl font-bold flex items-center gap-2 shadow-md shadow-indigo-100 transition-all"
              >
                {saving ? <Loader2 className="animate-spin" size={16} /> : <Save size={16} />} Save
              </button>
            </div>

            <label className="text-xs font-bold text-slate-500 uppercase tracking-wide mb-2 mt-5 block">
              USD → INR rate (used to estimate cost below)
            </label>
            <div className="flex gap-3 max-w-xs">
              <div className="relative flex-1">
                <IndianRupee size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={rateInput}
                  onChange={(e) => setRateInput(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && handleSaveRate()}
                  placeholder="88"
                  className="w-full bg-white border border-slate-200 rounded-xl pl-8 pr-4 py-2.5 text-sm outline-none focus:ring-2 focus:ring-indigo-100 focus:border-indigo-300"
                />
              </div>
              <button
                onClick={handleSaveRate}
                disabled={savingRate || !rateInput}
                className="bg-slate-700 hover:bg-slate-800 disabled:opacity-50 text-white px-5 py-2.5 rounded-xl font-bold flex items-center gap-2 shadow-sm transition-all"
              >
                {savingRate ? <Loader2 className="animate-spin" size={16} /> : <Save size={16} />} Save
              </button>
            </div>
          </>
        )}
      </div>

      <UsageOverview overview={usage.overview} formatInr={formatInr} />

      {/* Usage log */}
      <div className="bg-white rounded-3xl shadow-sm border border-slate-200 p-6">
        <div className="flex items-center gap-3 mb-6">
          <div className="bg-slate-100 p-2.5 rounded-xl text-slate-600"><BarChart3 size={18} /></div>
          <h3 className="text-lg font-black text-slate-800">Token Usage</h3>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 mb-6">
          <StatCard label="Total Calls" value={usage.summary?.totalCalls ?? 0} />
          <StatCard label="Prompt Tokens" value={usage.summary?.totalPromptTokens ?? 0} />
          <StatCard label="Completion Tokens" value={usage.summary?.totalCompletionTokens ?? 0} />
          <StatCard label="Total Tokens" value={usage.summary?.totalTokens ?? 0} />
          <StatCard label="Total Cost" value={formatInr(usage.summary?.totalCostInr)} />
        </div>

        {usage.bySource?.length > 0 && (
          <div className="flex flex-wrap gap-2 mb-6">
            {usage.bySource.map((s) => (
              <span key={s.source} className="text-xs font-semibold text-slate-600 bg-slate-100 border border-slate-200 px-3 py-1.5 rounded-full">
                {s.sourceLabel}: {s.calls} calls · {s.tokens} tokens · {formatInr(s.costInr)}
              </span>
            ))}
          </div>
        )}

        <div className="flex flex-wrap items-end gap-3 mb-4 pb-4 border-b border-slate-100">
          <div className="flex items-center gap-1.5 text-xs font-bold text-slate-400 uppercase pb-2.5">
            <Filter size={12} /> Filter
          </div>
          <div>
            <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wide mb-1 block">Source</label>
            <select value={sourceFilter} onChange={(e) => { setSourceFilter(e.target.value); setPage(1); }} className="bg-white border border-slate-200 rounded-xl px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-indigo-100">
              {[SOURCE_OPTIONS[0], ...(usage.overview?.sources?.length ? usage.overview.sources.map((x) => ({ value: x.source, label: x.sourceLabel })) : SOURCE_OPTIONS.slice(1))].map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </div>
          <div>
            <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wide mb-1 block">From</label>
            <input type="date" value={startDate} onChange={(e) => { setStartDate(e.target.value); setPage(1); }} className="bg-white border border-slate-200 rounded-xl px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-indigo-100" />
          </div>
          <div>
            <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wide mb-1 block">To</label>
            <input type="date" value={endDate} onChange={(e) => { setEndDate(e.target.value); setPage(1); }} className="bg-white border border-slate-200 rounded-xl px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-indigo-100" />
          </div>
        </div>

        {loadingUsage ? (
          <div className="p-10 flex justify-center"><Loader2 className="animate-spin text-indigo-600" size={24} /></div>
        ) : usage.data.length === 0 ? (
          <div className="text-center py-10 text-slate-400 text-sm">No AI usage recorded yet.</div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-[10px] font-bold text-slate-400 uppercase tracking-wide border-b border-slate-100">
                    <th className="py-2 pr-4 w-12">#</th>
                    <th className="py-2 pr-4">When</th>
                    <th className="py-2 pr-4">Where (Source)</th>
                    <th className="py-2 pr-4">User</th>
                    <th className="py-2 pr-4 text-right">Prompt</th>
                    <th className="py-2 pr-4 text-right">Completion</th>
                    <th className="py-2 pr-4 text-right">Total Tokens</th>
                    <th className="py-2 pr-4 text-right">Cost</th>
                  </tr>
                </thead>
                <tbody>
                  {usage.data.map((row, rowIdx) => (
                    <tr key={row.id} className="border-b border-slate-50 hover:bg-slate-50/60">
                      <td className="py-2 pr-4 text-xs font-bold text-slate-400 tabular-nums">{(page - 1) * limit + rowIdx + 1}</td>
                      <td className="py-2.5 pr-4 text-slate-600 whitespace-nowrap">{new Date(row.createdAt).toLocaleString()}</td>
                      <td className="py-2.5 pr-4"><span className="text-xs font-bold text-indigo-700 bg-indigo-50 px-2 py-1 rounded-full">{row.sourceLabel}</span></td>
                      <td className="py-2.5 pr-4 text-slate-600">{row.username || "—"}</td>
                      <td className="py-2.5 pr-4 text-right font-mono text-slate-600">{row.promptTokens}</td>
                      <td className="py-2.5 pr-4 text-right font-mono text-slate-600">{row.completionTokens}</td>
                      <td className="py-2.5 pr-4 text-right font-mono font-bold text-slate-800">{row.totalTokens}</td>
                      <td className="py-2.5 pr-4 text-right font-mono font-bold text-emerald-700">{formatInr(row.costInr)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <Pagination currentPage={page} pageSize={limit} totalRecords={usage.total || 0} onPageChange={setPage} />
          </>
        )}
      </div>
    </div>
  );
}
