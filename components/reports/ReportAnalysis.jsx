"use client";
import React from "react";
import { ResponsiveContainer, ComposedChart, BarChart, PieChart, Pie, Cell, Bar, Line, XAxis, YAxis, Tooltip, CartesianGrid, Legend } from "recharts";
import { format } from "date-fns";

export const inr = (n) => `₹${(Number(n) || 0).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
const compact = (n) => {
  const v = Number(n) || 0;
  const a = Math.abs(v);
  if (a >= 1e7) return `${(v / 1e7).toFixed(1)}Cr`;
  if (a >= 1e5) return `${(v / 1e5).toFixed(1)}L`;
  if (a >= 1e3) return `${(v / 1e3).toFixed(0)}k`;
  return `${v}`;
};

const PALETTE = ["#6366f1", "#10b981", "#f59e0b", "#ef4444", "#06b6d4", "#8b5cf6", "#ec4899", "#84cc16", "#64748b"];
const short = (t, n = 18) => (String(t).length > n ? `${String(t).slice(0, n - 1)}…` : String(t));

// Horizontal bar chart: easiest way to compare named things (platforms, items, couriers).
function HBars({ data, bars, height }) {
  const h = height || Math.max(150, data.length * (bars.length > 1 ? 40 : 32) + 30);
  return (
    <div style={{ height: h }} className="px-2 pb-2">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} layout="vertical" margin={{ top: 4, right: 16, left: 0, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" horizontal={false} />
          <XAxis type="number" tickFormatter={compact} tick={{ fontSize: 10 }} />
          <YAxis type="category" dataKey="label" width={110} tick={{ fontSize: 10 }} />
          <Tooltip formatter={(v) => inr(v)} />
          {bars.length > 1 && <Legend wrapperStyle={{ fontSize: 11 }} />}
          {bars.map((b) => <Bar key={b.key} dataKey={b.key} name={b.name} fill={b.color} radius={[0, 4, 4, 0]} barSize={bars.length > 1 ? 10 : 16} />)}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

function Donut({ data }) {
  const total = data.reduce((n, d) => n + d.value, 0) || 1;
  return (
    <div className="flex items-center gap-3 p-3">
      <div className="shrink-0">
        <PieChart width={170} height={170}>
          <Pie data={data} dataKey="value" nameKey="name" cx="50%" cy="50%" innerRadius={44} outerRadius={72} paddingAngle={2} stroke="#fff">
            {data.map((d, i) => <Cell key={d.name} fill={PALETTE[i % PALETTE.length]} />)}
          </Pie>
          <Tooltip formatter={(v) => inr(v)} />
        </PieChart>
      </div>
      <ul className="flex-1 min-w-0 max-w-xs space-y-1.5 text-xs">
        {data.map((d, i) => (
          <li key={d.name} className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ background: PALETTE[i % PALETTE.length] }} />
            <span className="truncate text-slate-600" title={d.name}>{d.name}</span>
            <span className="ml-auto font-bold text-slate-700 tabular-nums">{((d.value / total) * 100).toFixed(0)}%</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

const PENDING_BUCKETS = ["0-15 days", "16-30 days", "31-60 days", "60+ days"];

// Everything the "Analysis" tab shows, derived from the same filtered rows as the table.
// orderRows = one row per order group (from buildReport "orders"); itemRows = one row per model (from "items").
export function buildAnalytics(orderRows, itemRows) {
  const platform = {}; const company = {}; const month = {}; const courier = {};
  const pending = { total: 0, count: 0, buckets: PENDING_BUCKETS.map((label) => ({ label, count: 0, amount: 0 })), list: [] };
  const now = Date.now();

  const bump = (map, key, patch) => {
    if (!map[key]) map[key] = { name: key, orders: 0, revenue: 0, profit: 0, commission: 0, freight: 0 };
    Object.keys(patch).forEach((k) => { map[key][k] += patch[k]; });
  };

  orderRows.forEach((b) => {
    if (b.isStockIn) return;
    const sell = (b.selling || 0) - (b.refundAmount || 0);
    if (b.flow === "delivered") {
      const p = { orders: 1, revenue: sell, profit: b.netProfit, commission: b.commission, freight: b.freight };
      bump(platform, b.platform || "Other", p);
      if (b.companyLabel) bump(company, b.companyLabel, p);
      let mk = null;
      try { mk = b.dispatchDate ? format(new Date(b.dispatchDate), "yyyy-MM") : null; } catch { mk = null; }
      if (mk) bump(month, mk, { orders: 1, revenue: sell, profit: b.netProfit });
    }
    if (b.flow !== "none" && b.freight > 0) {
      const c = b.courierPartner || "Not set";
      if (!courier[c]) courier[c] = { name: c, orders: 0, freight: 0 };
      courier[c].orders += 1;
      courier[c].freight += b.freight;
    }
    if (b.isPaymentPending) {
      const days = b.dispatchDate ? Math.max(0, Math.floor((now - new Date(b.dispatchDate).getTime()) / 86400000)) : 0;
      const bi = days <= 15 ? 0 : days <= 30 ? 1 : days <= 60 ? 2 : 3;
      pending.total += sell; pending.count += 1;
      pending.buckets[bi].count += 1; pending.buckets[bi].amount += sell;
      pending.list.push({ id: b.rowKey, order: b.customerName || b.customer || b.orderId || "-", platform: b.platform, amount: sell, days });
    }
  });
  pending.list.sort((a, c) => c.days - a.days);
  pending.list = pending.list.slice(0, 10);

  const sold = itemRows.filter((r) => !r.isStockIn && r.sQty > 0);
  const top = (key, dir = -1) => [...sold].sort((a, c) => dir * (a[key] - c[key])).slice(0, 10);

  const by = (map, key) => Object.values(map).sort((a, c) => c[key] - a[key]);
  return {
    platforms: by(platform, "revenue"),
    companies: by(company, "revenue"),
    months: Object.keys(month).sort().map((k) => ({ ...month[k], key: k, label: format(new Date(`${k}-01T00:00:00`), "MMM yy") })),
    couriers: Object.values(courier).map((c) => ({ ...c, avg: c.orders ? c.freight / c.orders : 0 })).sort((a, c) => c.freight - a.freight),
    pending,
    topRevenue: top("sRev"),
    topProfit: top("sProfit"),
    lossItems: sold.filter((r) => r.sProfit < 0).sort((a, c) => a.sProfit - c.sProfit).slice(0, 10),
  };
}

// Plain-language highlights, so the numbers can be read at a glance (also used for the PPT).
export function buildInsights(a, aging) {
  const totalRev = a.platforms.reduce((n, p) => n + p.revenue, 0) || 1;
  const agingTotal = aging ? aging.buckets.reduce((n, b) => n + b.value, 0) : 0;
  const insights = [];
  if (a.platforms[0]) insights.push({ tone: "indigo", text: `${a.platforms[0].name} brings the most revenue (${inr(a.platforms[0].revenue)}, ${((a.platforms[0].revenue / totalRev) * 100).toFixed(0)}% of the total).` });
  const margins = a.platforms.filter((p) => p.revenue > 0).map((p) => ({ ...p, m: (p.profit / p.revenue) * 100 })).sort((x, y) => y.m - x.m);
  if (margins.length > 1) insights.push({ tone: "emerald", text: `Best margin: ${margins[0].name} (${margins[0].m.toFixed(1)}%). Lowest: ${margins[margins.length - 1].name} (${margins[margins.length - 1].m.toFixed(1)}%).` });
  const dear = [...a.couriers].filter((c) => c.orders >= 3).sort((x, y) => y.avg - x.avg)[0];
  if (a.couriers.length > 1 && dear) insights.push({ tone: "amber", text: `${dear.name} is the costliest courier: ${inr(dear.avg)} freight per order on average.` });
  if (a.lossItems.length) insights.push({ tone: "red", text: `${a.lossItems.length} item${a.lossItems.length > 1 ? "s are" : " is"} selling at a loss (worst: ${a.lossItems[0].modelName}, ${inr(a.lossItems[0].sProfit)}).` });
  if (a.pending.count) insights.push({ tone: "amber", text: `${inr(a.pending.total)} is still to be received from ${a.pending.count} orders${a.pending.buckets[3].count ? `, ${a.pending.buckets[3].count} of them older than 60 days` : ""}.` });
  if (aging && agingTotal > 0) {
    const old = aging.buckets[3].value + aging.buckets[4].value;
    if (old > 0) insights.push({ tone: "red", text: `${inr(old)} (${((old / agingTotal) * 100).toFixed(0)}%) of your stock has been lying for more than 90 days.` });
  }
  return insights;
}

function Card({ title, subtitle, children, className = "" }) {
  return (
    <section className={`bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden ${className}`}>
      <div className="px-4 py-2.5 border-b border-slate-100">
        <h3 className="text-sm font-bold text-slate-700">{title}</h3>
        {subtitle && <p className="text-[11px] text-slate-400">{subtitle}</p>}
      </div>
      {children}
    </section>
  );
}

function MiniTable({ cols, rows, empty = "No data for these filters." }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-xs">
        <thead>
          <tr className="bg-slate-50 text-[10px] uppercase tracking-wide text-slate-500">
            {cols.map((c) => <th key={c.key} className={`px-3 py-2 font-bold whitespace-nowrap ${c.right ? "text-right" : "text-left"}`}>{c.label}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && <tr><td colSpan={cols.length} className="px-3 py-6 text-center text-slate-400">{empty}</td></tr>}
          {rows.map((r, i) => (
            <tr key={r.id || r.name || i} className="border-t border-slate-100 hover:bg-slate-50">
              {cols.map((c) => (
                <td key={c.key} className={`px-3 py-2 ${c.right ? "text-right tabular-nums whitespace-nowrap" : "max-w-[220px] truncate"} ${c.cls ? c.cls(r) : "text-slate-600"}`} title={!c.right ? String(r[c.key] ?? "") : undefined}>
                  {c.render ? c.render(r, i) : r[c.key]}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const profitCls = (r) => ((r.profit ?? r.sProfit) < 0 ? "text-red-600 font-bold" : "text-emerald-600 font-bold");

export default function AnalysisTab({ a, aging, allCompaniesView }) {
  const totalRev = a.platforms.reduce((n, p) => n + p.revenue, 0) || 1;
  const platformCols = [
    { key: "name", label: "Platform", cls: () => "font-bold text-slate-700" },
    { key: "orders", label: "Orders", right: true },
    { key: "revenue", label: "Revenue", right: true, render: (r) => inr(r.revenue) },
    { key: "share", label: "Share", right: true, render: (r) => (
      <span className="inline-flex items-center gap-1.5 justify-end">
        <span className="w-14 h-1.5 bg-slate-100 rounded-full overflow-hidden inline-block"><span className="block h-full bg-indigo-500" style={{ width: `${Math.min(100, (r.revenue / totalRev) * 100)}%` }} /></span>
        {((r.revenue / totalRev) * 100).toFixed(0)}%
      </span>
    ) },
    { key: "commission", label: "Commission", right: true, render: (r) => inr(r.commission) },
    { key: "freight", label: "Freight", right: true, render: (r) => inr(r.freight) },
    { key: "profit", label: "Profit", right: true, render: (r) => inr(r.profit), cls: profitCls },
    { key: "margin", label: "Margin", right: true, render: (r) => `${r.revenue > 0 ? ((r.profit / r.revenue) * 100).toFixed(1) : 0}%` },
  ];
  const itemCols = (profitKey) => [
    { key: "modelName", label: "Item / model", cls: () => "font-semibold text-slate-700" },
    { key: "brandName", label: "Brand", render: (r) => r.brandName || "-" },
    { key: "sQty", label: "Qty", right: true },
    { key: "sRev", label: "Revenue", right: true, render: (r) => inr(r.sRev) },
    { key: profitKey, label: "Profit", right: true, render: (r) => inr(r.sProfit), cls: (r) => (r.sProfit < 0 ? "text-red-600 font-bold" : "text-emerald-600 font-bold") },
  ];
  const agingTotal = aging ? aging.buckets.reduce((n, b) => n + b.value, 0) : 0;
  const agingMax = aging ? Math.max(1, ...aging.buckets.map((b) => b.value)) : 1;
  const prev = a.compare;

  // Chart data (names shortened so labels stay readable)
  const platformData = a.platforms.slice(0, 8).map((p) => ({ ...p, label: short(p.name) }));
  const platformShare = a.platforms.slice(0, 8).map((p) => ({ name: p.name, value: p.revenue }));
  const companyData = a.companies.slice(0, 8).map((p) => ({ ...p, label: short(p.name) }));
  const itemRevData = a.topRevenue.map((r) => ({ label: short(r.modelName), revenue: r.sRev, profit: r.sProfit }));
  const itemProfitData = a.topProfit.map((r) => ({ label: short(r.modelName), profit: r.sProfit }));
  const lossData = a.lossItems.map((r) => ({ label: short(r.modelName), loss: Math.abs(r.sProfit) }));
  const courierData = a.couriers.slice(0, 8).map((c) => ({ label: short(c.name), freight: c.freight, avg: c.avg }));
  const pendingData = a.pending.buckets.map((b) => ({ label: b.label, amount: b.amount }));
  const compareData = prev ? prev.rows.filter((r) => ["Revenue", "Net profit", "Freight", "Commission"].includes(r.name)).map((r) => ({ label: r.name, current: r.curN, previous: r.oldN })) : [];

  const insights = buildInsights(a, aging);
  const toneCls = { indigo: "bg-indigo-50 text-indigo-800 border-indigo-100", emerald: "bg-emerald-50 text-emerald-800 border-emerald-100", amber: "bg-amber-50 text-amber-800 border-amber-100", red: "bg-red-50 text-red-800 border-red-100" };

  return (
    <div className="space-y-4">
      {insights.length > 0 && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-2">
          {insights.map((i, k) => <p key={k} className={`text-xs font-semibold rounded-xl border px-3 py-2 ${toneCls[i.tone]}`}>{i.text}</p>)}
        </div>
      )}

      {/* Trend */}
      <Card title="Month-wise trend" subtitle="Revenue and net profit of delivered orders">
        {a.months.length === 0 ? <p className="p-8 text-center text-xs text-slate-400">No delivered orders in this period.</p> : (
          <div className="h-64 p-3">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={a.months} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                <YAxis tickFormatter={compact} tick={{ fontSize: 11 }} width={48} />
                <Tooltip formatter={(v) => inr(v)} />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Bar dataKey="revenue" name="Revenue" fill="#6366f1" radius={[4, 4, 0, 0]} />
                <Line type="monotone" dataKey="profit" name="Net profit" stroke="#10b981" strokeWidth={2} dot={{ r: 3 }} />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        )}
      </Card>

      {/* Period comparison */}
      {prev && (
        <Card title="Compared with the previous period" subtitle={prev.label}>
          <div className="h-52 px-2 pt-3">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={compareData} margin={{ top: 4, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                <YAxis tickFormatter={compact} tick={{ fontSize: 11 }} width={48} />
                <Tooltip formatter={(v) => inr(v)} />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Bar dataKey="previous" name="Previous" fill="#cbd5e1" radius={[4, 4, 0, 0]} />
                <Bar dataKey="current" name="This period" fill="#6366f1" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
          <MiniTable
            cols={[
              { key: "name", label: "Metric", cls: () => "font-bold text-slate-700" },
              { key: "cur", label: "This period", right: true },
              { key: "old", label: "Previous", right: true },
              { key: "chg", label: "Change", right: true, render: (r) => r.chg },
            ]}
            rows={prev.rows}
          />
        </Card>
      )}

      <Card title="Platform-wise" subtitle="Delivered / processed orders only">
        {platformData.length > 0 && (
          <div className="grid grid-cols-1 lg:grid-cols-2 border-b border-slate-100">
            <div><p className="px-4 pt-3 text-[11px] font-bold uppercase text-slate-400">Share of revenue</p><Donut data={platformShare} /></div>
            <div><p className="px-4 pt-3 text-[11px] font-bold uppercase text-slate-400">Revenue vs profit</p><HBars data={platformData} bars={[{ key: "revenue", name: "Revenue", color: "#6366f1" }, { key: "profit", name: "Profit", color: "#10b981" }]} /></div>
          </div>
        )}
        <MiniTable cols={platformCols} rows={a.platforms} />
      </Card>

      {allCompaniesView && (
        <Card title="Company-wise" subtitle="All companies compared">
          {companyData.length > 0 && <HBars data={companyData} bars={[{ key: "revenue", name: "Revenue", color: "#6366f1" }, { key: "profit", name: "Profit", color: "#10b981" }]} />}
          <MiniTable cols={platformCols.map((c) => (c.key === "name" ? { ...c, label: "Company" } : c))} rows={a.companies} />
        </Card>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 items-start">
        <Card title="Top items by revenue" subtitle="Blue = revenue, green = profit it left">
          {itemRevData.length > 0 && <HBars data={itemRevData} bars={[{ key: "revenue", name: "Revenue", color: "#6366f1" }, { key: "profit", name: "Profit", color: "#10b981" }]} />}
          <MiniTable cols={itemCols("sRev")} rows={a.topRevenue} />
        </Card>
        <Card title="Top items by profit" subtitle="Items that left the most money after all costs">
          {itemProfitData.length > 0 && <HBars data={itemProfitData} bars={[{ key: "profit", name: "Profit", color: "#10b981" }]} height={Math.max(150, itemRevData.length * 40 + 30)} />}
          <MiniTable cols={itemCols("sProfit")} rows={a.topProfit} />
        </Card>
      </div>
      <Card title="Items selling at a loss" subtitle="Net profit below zero after landing, commission, freight and packing">
        {lossData.length > 0 && <HBars data={lossData} bars={[{ key: "loss", name: "Loss", color: "#ef4444" }]} />}
        <MiniTable cols={itemCols("sProfit")} rows={a.lossItems} empty="No loss-making items. 🎉" />
      </Card>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 items-start">
        <Card title="Courier-wise freight" subtitle="Average freight per order shows which courier is costly">
          {courierData.length > 0 && <HBars data={courierData} bars={[{ key: "freight", name: "Total freight", color: "#f59e0b" }]} />}
          <MiniTable
            cols={[
              { key: "name", label: "Courier", cls: () => "font-bold text-slate-700" },
              { key: "orders", label: "Orders", right: true },
              { key: "freight", label: "Freight", right: true, render: (r) => inr(r.freight) },
              { key: "avg", label: "Avg / order", right: true, render: (r) => inr(r.avg) },
            ]}
            rows={a.couriers}
            empty="No freight recorded."
          />
        </Card>
        <Card title="Payment pending" subtitle={`${a.pending.count} orders · ${inr(a.pending.total)} still to receive`}>
          <div className="grid grid-cols-4 gap-px bg-slate-100 border-b border-slate-100">
            {a.pending.buckets.map((b) => (
              <div key={b.label} className="bg-white px-2 py-2 text-center">
                <p className="text-[10px] text-slate-400 font-bold uppercase">{b.label}</p>
                <p className="text-sm font-extrabold text-slate-800 tabular-nums">{inr(b.amount)}</p>
                <p className="text-[10px] text-slate-400">{b.count} orders</p>
              </div>
            ))}
          </div>
          <div className="h-40 px-2 pt-2">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={pendingData} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 10 }} />
                <YAxis tickFormatter={compact} tick={{ fontSize: 10 }} width={40} />
                <Tooltip formatter={(v) => inr(v)} />
                <Bar dataKey="amount" name="Pending" radius={[4, 4, 0, 0]}>
                  {pendingData.map((d, i) => <Cell key={d.label} fill={["#10b981", "#f59e0b", "#f97316", "#ef4444"][i]} />)}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
          <MiniTable
            cols={[
              { key: "order", label: "Oldest pending", cls: () => "font-mono font-bold text-slate-700" },
              { key: "platform", label: "Platform" },
              { key: "amount", label: "Amount", right: true, render: (r) => inr(r.amount) },
              { key: "days", label: "Days", right: true, cls: (r) => (r.days > 30 ? "text-red-600 font-bold" : "text-slate-600") },
            ]}
            rows={a.pending.list}
            empty="No payment pending."
          />
        </Card>
      </div>

      <Card title="Stock aging" subtitle={aging ? `${inr(agingTotal)} of available stock, by how long it has been lying in the godown (not affected by the date filter)` : "Loading..."}>
        {aging && (
          <>
            <div className="p-4 space-y-2">
              {aging.buckets.map((b, i) => (
                <div key={b.label} className="flex items-center gap-3 text-xs">
                  <span className="w-24 font-bold text-slate-500">{b.label}</span>
                  <span className="flex-1 h-3 bg-slate-100 rounded-full overflow-hidden">
                    <span className={`block h-full ${i >= 3 ? "bg-red-400" : i === 2 ? "bg-amber-400" : "bg-emerald-400"}`} style={{ width: `${(b.value / agingMax) * 100}%` }} />
                  </span>
                  <span className="w-28 text-right font-bold text-slate-700 tabular-nums">{inr(b.value)}</span>
                  <span className="w-16 text-right text-slate-400 tabular-nums">{b.qty} pcs</span>
                </div>
              ))}
            </div>
            <MiniTable
              cols={[
                { key: "name", label: "Oldest stock", cls: () => "font-semibold text-slate-700" },
                { key: "brand", label: "Brand", render: (r) => r.brand || "-" },
                { key: "qty", label: "Qty", right: true },
                { key: "value", label: "Value", right: true, render: (r) => inr(r.value) },
                { key: "oldestDays", label: "Oldest (days)", right: true, cls: (r) => (r.oldestDays > 90 ? "text-red-600 font-bold" : "text-slate-600") },
              ]}
              rows={aging.oldest}
            />
          </>
        )}
      </Card>
    </div>
  );
}
