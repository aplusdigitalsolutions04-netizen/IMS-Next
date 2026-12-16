"use client";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Loader2, Download, Search } from "lucide-react";
import api from "@/lib/client/apiClient";
import Swal from "sweetalert2";

const inr = (n) => `Rs. ${Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const iso = (d) => d.toISOString().slice(0, 10);
const STATUSES = ["New", "Accepted", "Dispatched", "Delivered", "Rejected", "Cancelled"];
const BADGE = { New: "bg-amber-100 text-amber-700", Accepted: "bg-emerald-100 text-emerald-700", Dispatched: "bg-sky-100 text-sky-700", Delivered: "bg-green-100 text-green-800", Rejected: "bg-slate-200 text-slate-600", Cancelled: "bg-red-100 text-red-700" };
const inp = "px-3 py-2 text-sm border border-slate-300 rounded-xl bg-white outline-none focus:ring-2 focus:ring-indigo-500";

function Card({ label, value, sub, tone = "slate" }) {
  const tones = { slate: "bg-white border-slate-200 text-slate-800", green: "bg-emerald-50 border-emerald-200 text-emerald-800", red: "bg-rose-50 border-rose-200 text-rose-700", amber: "bg-amber-50 border-amber-200 text-amber-800", indigo: "bg-indigo-50 border-indigo-200 text-indigo-800" };
  return (
    <div className={`rounded-2xl border p-4 ${tones[tone]}`}>
      <div className="text-[11px] font-bold uppercase tracking-wide opacity-70">{label}</div>
      <div className="text-xl font-black tabular-nums mt-1">{value}</div>
      {sub && <div className="text-[11px] mt-0.5 opacity-70">{sub}</div>}
    </div>
  );
}

// Shopify orders for a period: order-wise items, courier, freight, cost and profit / loss, with totals.
export default function ShopifyReport() {
  const [from, setFrom] = useState(iso(new Date(Date.now() - 30 * 86400000)));
  const [to, setTo] = useState(iso(new Date()));
  const [status, setStatus] = useState("");
  const [q, setQ] = useState("");
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try { setData((await api.get("/reports/shopify", { params: { startDate: from, endDate: to, status } })).data); }
    catch (err) { Swal.fire("Could not load", err?.response?.data?.message || err.message || "Failed.", "error"); }
    finally { setLoading(false); }
  }, [from, to, status]);
  useEffect(() => { const t = setTimeout(load, 0); return () => clearTimeout(t); }, [load]);

  const rows = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (data?.rows || []).filter((r) => !t || [r.orderNumber, r.customer, r.itemsText, r.courier, r.trackingId, r.city].join(" ").toLowerCase().includes(t));
  }, [data, q]);

  const exportCsv = () => {
    const head = ["Date", "Order", "Customer", "Status", "Items", "Payment", "City", "State", "Courier", "Tracking", "Order total", "Cost", "Freight", "Profit / Loss", "Remarks"];
    const esc = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const lines = [head.map(esc).join(",")].concat(rows.map((r) => [new Date(r.date).toLocaleDateString("en-IN"), r.orderNumber, r.customer, r.status, r.itemsText, r.payment, r.city, r.state, r.courier, r.trackingId, r.total, r.cost ?? "", r.freight ?? "", r.profit ?? "", r.remarks].map(esc).join(",")));
    const url = window.URL.createObjectURL(new Blob(["﻿" + lines.join("\n")], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a"); a.href = url; a.download = `shopify-report-${from}-to-${to}.csv`; document.body.appendChild(a); a.click(); a.remove(); window.URL.revokeObjectURL(url);
  };

  if (loading && !data) return <div className="p-8"><Loader2 className="animate-spin text-slate-400" /></div>;
  if (data && !data.enabled) return <div className="bg-amber-50 border border-amber-200 rounded-2xl p-5 text-sm text-amber-900">Shopify is not switched on for this company (Company Master &gt; Edit company &gt; Features), so there is nothing to report.</div>;
  const s = data?.summary;

  return (
    <div className="space-y-5">
      <div className="bg-white border border-slate-200 rounded-2xl p-4 flex flex-wrap items-end gap-3">
        <div><label htmlFor="sr-from" className="block text-xs font-bold text-slate-500 mb-1">From</label><input id="sr-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} className={inp} /></div>
        <div><label htmlFor="sr-to" className="block text-xs font-bold text-slate-500 mb-1">To</label><input id="sr-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} className={inp} /></div>
        <div><label htmlFor="sr-st" className="block text-xs font-bold text-slate-500 mb-1">Status</label><select id="sr-st" value={status} onChange={(e) => setStatus(e.target.value)} className={inp}><option value="">All</option>{STATUSES.map((t) => <option key={t} value={t}>{t}{data?.byStatus?.[t] ? ` (${data.byStatus[t]})` : ""}</option>)}</select></div>
        <div className="flex-1 min-w-[200px]"><label htmlFor="sr-q" className="block text-xs font-bold text-slate-500 mb-1">Search</label><div className="relative"><Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" /><input id="sr-q" value={q} onChange={(e) => setQ(e.target.value)} placeholder="order, customer, item, courier, tracking" className={`${inp} w-full pl-8`} /></div></div>
        <button onClick={exportCsv} disabled={!rows.length} className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-slate-300 text-slate-700 text-sm font-bold hover:bg-slate-50 disabled:opacity-40"><Download size={15} /> Export CSV</button>
      </div>

      {s && (
        <>
          <div className="grid gap-3 grid-cols-2 md:grid-cols-3 xl:grid-cols-6">
            <Card label="Orders" value={s.orders} sub="not counting rejected / cancelled" tone="indigo" />
            <Card label="Sales" value={s.sales} sub="dispatched + delivered" />
            <Card label="Sales amount" value={inr(s.revenue)} sub="order totals" />
            <Card label="Cost of goods" value={inr(s.cost)} sub={s.withoutCost ? `${s.withoutCost} sale(s) without a cost` : "landing price"} tone="amber" />
            <Card label="Freight" value={inr(s.freight)} sub={s.withoutFreight ? `${s.withoutFreight} sale(s) without freight` : "all shipments"} tone="amber" />
            <Card label={s.profit >= 0 ? "Profit" : "Loss"} value={inr(Math.abs(s.profit))} sub={`${s.profitOrders} in profit · ${s.lossOrders} in loss${s.lossOrders ? ` (${inr(Math.abs(s.lossAmount))})` : ""}`} tone={s.profit >= 0 ? "green" : "red"} />
          </div>
          {data.byCourier.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
              <div className="px-4 py-2.5 bg-slate-50 text-xs font-black uppercase tracking-wide text-slate-500">Freight by courier</div>
              <table className="w-full text-sm"><tbody className="divide-y divide-slate-100">
                {data.byCourier.map((c) => <tr key={c.courier}><td className="px-4 py-2 font-semibold text-slate-700">{c.courier}</td><td className="px-4 py-2 text-right text-slate-500">{c.orders} shipment{c.orders === 1 ? "" : "s"}</td><td className="px-4 py-2 text-right font-mono font-bold">{inr(c.freight)}</td><td className="px-4 py-2 text-right text-xs text-slate-400">avg {inr(c.freight / c.orders)}</td></tr>)}
              </tbody></table>
            </div>
          )}
        </>
      )}

      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
              <tr><th className="px-3 py-3 w-10">#</th><th className="px-3 py-3">Date</th><th className="px-3 py-3">Order</th><th className="px-3 py-3">Customer</th><th className="px-3 py-3">Items</th><th className="px-3 py-3">Courier</th><th className="px-3 py-3">Status</th><th className="px-3 py-3 text-right">Total</th><th className="px-3 py-3 text-right">Cost</th><th className="px-3 py-3 text-right">Freight</th><th className="px-3 py-3 text-right">Profit / Loss</th><th className="px-3 py-3">Remarks</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? <tr><td colSpan={12} className="px-4 py-10 text-center"><Loader2 className="animate-spin inline text-slate-400" /></td></tr>
                : rows.length === 0 ? <tr><td colSpan={12} className="px-4 py-10 text-center text-slate-400">No Shopify orders in this period.</td></tr>
                : rows.map((r, i) => (
                  <tr key={r.guid} className="align-top hover:bg-slate-50/60">
                    <td className="px-3 py-2.5 text-xs font-bold text-slate-400 tabular-nums">{i + 1}</td>
                    <td className="px-3 py-2.5 whitespace-nowrap text-xs text-slate-600">{new Date(r.date).toLocaleDateString("en-IN")}</td>
                    <td className="px-3 py-2.5 font-semibold text-slate-800 whitespace-nowrap">{r.orderNumber}{r.manual && <div className="text-[10px] font-bold text-indigo-600">Manual</div>}</td>
                    <td className="px-3 py-2.5 text-slate-700">{r.customer}<div className="text-[11px] text-slate-400">{[r.city, r.state].filter(Boolean).join(", ")}</div></td>
                    <td className="px-3 py-2.5 text-xs text-slate-700 max-w-[260px]">{r.items.map((it, k) => <div key={k} className="truncate" title={`${it.name} x ${it.qty}`}>{it.name} <b className="text-slate-500">x {it.qty}</b></div>)}</td>
                    <td className="px-3 py-2.5 text-xs text-slate-600 whitespace-nowrap">{r.courier || "-"}{r.trackingId && <div className="font-mono text-[10px] text-slate-400">{r.trackingId}</div>}</td>
                    <td className="px-3 py-2.5"><span className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${BADGE[r.status] || ""}`}>{r.status}</span>{r.shipmentStatus && <div className="text-[10px] text-slate-400 mt-0.5">{r.shipmentStatus}</div>}</td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums">{inr(r.total)}</td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-600">{r.cost != null ? inr(r.cost) : "-"}</td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-600">{r.freight != null ? inr(r.freight) : "-"}</td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums font-bold">{r.profit == null ? <span className="text-slate-300 font-normal">-</span> : <span className={r.profit >= 0 ? "text-emerald-700" : "text-rose-600"}>{r.profit >= 0 ? "" : "-"}{inr(Math.abs(r.profit))}</span>}</td>
                    <td className="px-3 py-2.5 text-xs text-slate-600 max-w-[220px]">{r.remarks || <span className="text-slate-300">-</span>}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </div>
      <p className="text-xs text-slate-400">Profit / Loss = order total - cost of the goods sent (landing price of the serial numbers / items at Stock Out) - freight. It is shown once the stock is out. Freight is the courier quote saved at booking (or the amount typed in on the order).</p>
    </div>
  );
}
