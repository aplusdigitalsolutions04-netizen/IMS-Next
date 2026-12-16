"use client";
import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Globe } from "lucide-react";
import api from "@/lib/client/apiClient";
import WidgetShell from "@/components/dashboard/WidgetShell";

const inr = (n) => `₹${Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;

// Dashboard card for Shopify: orders by status, what needs attention, and this month's sales / freight / profit.
// Renders nothing when Shopify is not switched on for the company.
export default function ShopifyWidget() {
  const router = useRouter();
  const [d, setD] = useState(null);
  useEffect(() => { api.get("/shopify/summary").then((r) => setD(r.data)).catch(() => {}); }, []);
  if (!d || !d.enabled) return null;
  const tiles = [
    { label: "New", value: d.byStatus.New || 0, path: "/shopifyOrders", cls: "bg-amber-50 text-amber-700", sub: "text-amber-500" },
    { label: "Accepted", value: d.byStatus.Accepted || 0, path: "/shopifyOrders/accepted", cls: "bg-emerald-50 text-emerald-700", sub: "text-emerald-500" },
    { label: "Dispatched", value: d.byStatus.Dispatched || 0, path: "/shopifyOrders/dispatched", cls: "bg-sky-50 text-sky-700", sub: "text-sky-500" },
    { label: "Delivered", value: d.byStatus.Delivered || 0, path: "/shopifyOrders/delivered", cls: "bg-green-50 text-green-800", sub: "text-green-600" },
  ];
  const a = d.attention;
  const profit = d.month.profit;
  return (
    <WidgetShell icon={Globe} tone="teal" title="Shopify" actionLabel="View all" onAction={() => router.push("/shopifyOrders/all")}>
      <div className="mb-3 grid grid-cols-4 gap-2">
        {tiles.map((t) => (
          <button key={t.label} type="button" onClick={() => router.push(t.path)} className={`flex flex-col items-center justify-center gap-1 rounded-xl px-1 py-3 text-center hover:shadow-md transition ${t.cls}`}>
            <span className="text-xl font-black tabular-nums leading-none">{t.value}</span>
            <span className={`text-[11px] font-bold ${t.sub}`}>{t.label}</span>
          </button>
        ))}
      </div>
      {(a.toStockOut > 0 || a.toShip > 0 || a.notSent > 0) && (
        <div className="mb-3 space-y-1 text-xs">
          <div className="text-[10px] font-bold uppercase tracking-wide text-slate-400">Needs attention</div>
          {a.toStockOut > 0 && <button type="button" onClick={() => router.push("/shopifyOrders/accepted")} className="block w-full text-left rounded-lg bg-slate-50 hover:bg-slate-100 px-3 py-1.5 text-slate-700"><b>{a.toStockOut}</b> accepted order{a.toStockOut === 1 ? "" : "s"} waiting for Stock out</button>}
          {a.toShip > 0 && <button type="button" onClick={() => router.push("/shopifyOrders/accepted")} className="block w-full text-left rounded-lg bg-slate-50 hover:bg-slate-100 px-3 py-1.5 text-slate-700"><b>{a.toShip}</b> order{a.toShip === 1 ? "" : "s"} waiting for a shipment</button>}
          {a.notSent > 0 && <button type="button" onClick={() => router.push("/shopifyOrders/all")} className="block w-full text-left rounded-lg bg-rose-50 hover:bg-rose-100 px-3 py-1.5 text-rose-700"><b>{a.notSent}</b> order{a.notSent === 1 ? "" : "s"} with a change not sent to Shopify</button>}
        </div>
      )}
      <div className="rounded-xl border border-slate-100 p-3">
        <div className="text-[10px] font-bold uppercase tracking-wide text-slate-400 mb-1.5">This month</div>
        <div className={`grid ${d.canSeeMoney ? "grid-cols-4" : "grid-cols-2"} gap-2 text-center`}>
          <div><div className="text-base font-black tabular-nums text-slate-800">{d.month.orders}</div><div className="text-[10px] font-bold text-slate-400">Orders</div></div>
          {d.canSeeMoney && <div><div className="text-base font-black tabular-nums text-slate-800">{inr(d.month.sales)}</div><div className="text-[10px] font-bold text-slate-400">Sales</div></div>}
          <div><div className="text-base font-black tabular-nums text-amber-700">{inr(d.month.freight)}</div><div className="text-[10px] font-bold text-slate-400">Freight</div></div>
          {d.canSeeMoney && <div><div className={`text-base font-black tabular-nums ${profit >= 0 ? "text-emerald-700" : "text-rose-600"}`}>{profit >= 0 ? "" : "-"}{inr(Math.abs(profit))}</div><div className="text-[10px] font-bold text-slate-400">{profit >= 0 ? "Profit" : "Loss"}</div></div>}
        </div>
      </div>
    </WidgetShell>
  );
}
