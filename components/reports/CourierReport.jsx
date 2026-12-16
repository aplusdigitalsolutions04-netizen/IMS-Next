"use client";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Loader2, Download, Search, Truck } from "lucide-react";
import api from "@/lib/client/apiClient";
import Swal from "sweetalert2";

const inr = (n) => `Rs. ${Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const iso = (d) => d.toISOString().slice(0, 10);
const day = (d) => (d ? new Date(d).toLocaleDateString("en-IN") : "");
const grams = (g) => (g ? (g >= 1000 ? `${(g / 1000).toFixed(2)} kg` : `${g} g`) : "");
const inp = "px-3 py-2 text-sm border border-slate-300 rounded-xl bg-white outline-none focus:ring-2 focus:ring-indigo-500";
const KIND_BADGE = { "India Post": "bg-red-100 text-red-700", Delhivery: "bg-rose-100 text-rose-700", Other: "bg-slate-100 text-slate-600" };

function Card({ label, value, sub, tone = "slate" }) {
  const tones = { slate: "bg-white border-slate-200 text-slate-800", amber: "bg-amber-50 border-amber-200 text-amber-800", indigo: "bg-indigo-50 border-indigo-200 text-indigo-800" };
  return (
    <div className={`rounded-2xl border p-4 ${tones[tone]}`}>
      <div className="text-[11px] font-bold uppercase tracking-wide opacity-70">{label}</div>
      <div className="text-xl font-black tabular-nums mt-1">{value}</div>
      {sub && <div className="text-[11px] mt-0.5 opacity-70">{sub}</div>}
    </div>
  );
}

// India Post / Delhivery (and other couriers): what was sent, when, how much, and the delivery charge. Read live from the orders,
// so a charge filled in later (Dispatch / order) shows up here the next time the report loads.
export default function CourierReport() {
  const [from, setFrom] = useState(iso(new Date(Date.now() - 30 * 86400000)));
  const [to, setTo] = useState(iso(new Date()));
  const [courier, setCourier] = useState("main");
  const [onlyMissing, setOnlyMissing] = useState(false);
  const [q, setQ] = useState("");
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try { setData((await api.get("/reports/courier", { params: { startDate: from, endDate: to, courier } })).data); }
    catch (err) { Swal.fire("Could not load", err?.response?.data?.message || err.message || "Failed.", "error"); }
    finally { setLoading(false); }
  }, [from, to, courier]);
  useEffect(() => { const t = setTimeout(load, 0); return () => clearTimeout(t); }, [load]);

  const rows = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (data?.rows || []).filter((r) => (!onlyMissing || (r.charge == null && !r.cancelled)) && (!t || [r.reference, r.customer, r.items, r.courier, r.trackingId, r.platform].join(" ").toLowerCase().includes(t)));
  }, [data, q, onlyMissing]);

  const exportCsv = () => {
    const head = ["Date", "Courier", "Source", "Order / Ref", "Customer", "Items", "Qty", "Order value", "Tracking id", "Weight (g)", "Delivery charge", "Charge from", "Status", "Delivered on"];
    const esc = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const lines = [head.map(esc).join(",")].concat(rows.map((r) => [day(r.date), r.courier, r.source, r.reference, r.customer, r.items, r.qty, r.value, r.trackingId, r.weight ?? "", r.charge ?? "", r.chargeSource, r.cancelled ? "Cancelled" : r.status, day(r.deliveredAt)].map(esc).join(",")));
    const url = window.URL.createObjectURL(new Blob(["﻿" + lines.join("\n")], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a"); a.href = url; a.download = `courier-report-${from}-to-${to}.csv`; document.body.appendChild(a); a.click(); a.remove(); window.URL.revokeObjectURL(url);
  };

  if (loading && !data) return <div className="p-8"><Loader2 className="animate-spin text-slate-400" /></div>;
  const s = data?.summary;

  return (
    <div className="space-y-5">
      <div className="bg-white border border-slate-200 rounded-2xl p-4 flex flex-wrap items-end gap-3">
        <div><label htmlFor="cr-from" className="block text-xs font-bold text-slate-500 mb-1">From</label><input id="cr-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} className={inp} /></div>
        <div><label htmlFor="cr-to" className="block text-xs font-bold text-slate-500 mb-1">To</label><input id="cr-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} className={inp} /></div>
        <div>
          <label htmlFor="cr-courier" className="block text-xs font-bold text-slate-500 mb-1">Courier</label>
          <select id="cr-courier" value={courier} onChange={(e) => setCourier(e.target.value)} className={inp}>
            <option value="main">India Post + Delhivery</option>
            <option value="India Post">India Post</option>
            <option value="Delhivery">Delhivery</option>
            <option value="all">All couriers</option>
            {(data?.couriers || []).filter((c) => !/india\s*post|speed\s*post|indiapost|delhivery/i.test(c)).map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>
        <div className="relative flex-1 min-w-[180px]"><Search size={14} className="absolute left-3 top-3 text-slate-400" /><input aria-label="Search the courier report" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search order, customer, item, tracking id" className={`${inp} w-full pl-8`} /></div>
        <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-600 pb-2"><input type="checkbox" checked={onlyMissing} onChange={(e) => setOnlyMissing(e.target.checked)} /> Only without delivery charge</label>
        <button type="button" onClick={exportCsv} disabled={!rows.length} className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-slate-300 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-40"><Download size={15} /> Excel (CSV)</button>
      </div>

      {s && (
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
          <Card label="Shipments" value={s.shipments} sub={s.cancelled ? `${s.cancelled} cancelled (not counted)` : ""} />
          <Card label="Items sent" value={s.qty} />
          <Card label="Weight" value={grams(s.weight) || "-"} sub="India Post bookings only" />
          <Card label="Delivery charges" value={inr(s.charge)} tone="indigo" />
          <Card label="Without charge" value={s.withoutCharge} sub="fill it in Dispatch / order; it shows here" tone={s.withoutCharge ? "amber" : "slate"} />
        </div>
      )}

      {data?.byCourier?.length > 0 && (
        <div className="grid md:grid-cols-2 gap-4">
          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
            <div className="px-4 py-2.5 font-black text-slate-800 text-sm border-b border-slate-100 flex items-center gap-2"><Truck size={15} /> By courier</div>
            <table className="w-full text-xs"><thead className="bg-slate-50 text-slate-500"><tr><th className="text-left px-4 py-2">Courier</th><th className="text-right px-3">Shipments</th><th className="text-right px-3">Charges</th><th className="text-right px-4">No charge</th></tr></thead>
              <tbody>{data.byCourier.map((c) => <tr key={c.name} className="border-t border-slate-100"><td className="px-4 py-2 font-bold">{c.name}</td><td className="text-right px-3 tabular-nums">{c.shipments}</td><td className="text-right px-3 tabular-nums">{inr(c.charge)}</td><td className="text-right px-4 tabular-nums">{c.withoutCharge || ""}</td></tr>)}</tbody></table>
          </div>
          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
            <div className="px-4 py-2.5 font-black text-slate-800 text-sm border-b border-slate-100">By month</div>
            <table className="w-full text-xs"><thead className="bg-slate-50 text-slate-500"><tr><th className="text-left px-4 py-2">Month</th><th className="text-right px-3">Shipments</th><th className="text-right px-3">Items</th><th className="text-right px-4">Charges</th></tr></thead>
              <tbody>{data.byMonth.map((m) => <tr key={m.name} className="border-t border-slate-100"><td className="px-4 py-2 font-bold">{m.name}</td><td className="text-right px-3 tabular-nums">{m.shipments}</td><td className="text-right px-3 tabular-nums">{m.qty}</td><td className="text-right px-4 tabular-nums">{inr(m.charge)}</td></tr>)}</tbody></table>
          </div>
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-2xl overflow-x-auto">
        <table className="w-max min-w-full text-xs text-left">
          <thead className="bg-slate-50 text-slate-500 font-bold">
            <tr>{["Date", "Courier", "Order / Ref", "Customer", "What was sent", "Qty", "Order value", "Tracking id", "Weight", "Delivery charge", "Status"].map((h) => <th key={h} className="px-3 py-2.5 whitespace-nowrap">{h}</th>)}</tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={`${r.source}-${r.key}`} className={`border-t border-slate-100 ${r.cancelled ? "opacity-50" : ""}`}>
                <td className="px-3 py-2 whitespace-nowrap">{day(r.date)}</td>
                <td className="px-3 py-2 whitespace-nowrap"><span className={`px-2 py-0.5 rounded-full font-bold ${KIND_BADGE[r.kind]}`}>{r.courier}</span></td>
                <td className="px-3 py-2 whitespace-nowrap font-semibold">{r.reference || "-"}{r.source !== "Order" && <span className="ml-1 text-[10px] text-slate-400">({r.source})</span>}</td>
                <td className="px-3 py-2 max-w-[180px] truncate" title={r.customer}>{r.customer}</td>
                <td className="px-3 py-2 max-w-[280px] truncate" title={r.items}>{r.items}</td>
                <td className="px-3 py-2 text-right tabular-nums">{r.qty || ""}</td>
                <td className="px-3 py-2 text-right tabular-nums">{r.value ? inr(r.value) : ""}</td>
                <td className="px-3 py-2 whitespace-nowrap font-mono">{r.trackingId}</td>
                <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap">{grams(r.weight)}</td>
                <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap">
                  {r.charge != null ? <>{inr(r.charge)}{r.chargeSource === "booking tariff" && <span className="block text-[10px] text-slate-400">booking tariff</span>}</> : <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-700 font-bold">not filled</span>}
                </td>
                <td className="px-3 py-2 whitespace-nowrap">{r.cancelled ? "Cancelled" : r.status}{r.deliveredAt && <span className="block text-[10px] text-slate-400">{day(r.deliveredAt)}</span>}</td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={11} className="px-4 py-10 text-center text-slate-400">{loading ? "Loading..." : "No shipments for these filters."}</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
