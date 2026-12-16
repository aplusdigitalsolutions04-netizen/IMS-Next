"use client";
import React from "react";
import Link from "next/link";
import { PieChart, Pie, Cell, ResponsiveContainer } from "recharts";
import {
  ArrowRight, PlusCircle, ArrowDownToLine, ArrowUpFromLine, ArrowLeftRight, ShieldCheck,
  ShoppingCart, Package, Truck, CheckCircle2, Layers, Zap, ListOrdered, Printer, Boxes, Building2,
} from "lucide-react";

// Extra dashboard blocks. Everything here only displays numbers that page.js already works out from the same dispatches
// the existing cards use, so nothing new is fetched and the platform / date filters apply to it too.

const shell = "kpi-rise h-full flex flex-col bg-white rounded-2xl border border-slate-200/70 shadow-sm hover:shadow-md transition-shadow duration-300 overflow-hidden";
const delay = (ms) => ({ animationDelay: `${ms}ms` });

function Header({ icon: Icon, tone, title, right }) {
  return (
    <div className="px-4 py-3 border-b border-slate-100 flex items-center gap-2">
      <div className={`p-2 bg-gradient-to-br ${tone} rounded-xl shadow-md`}>
        <Icon size={14} className="text-white" />
      </div>
      <h3 className="text-sm font-bold text-slate-800">{title}</h3>
      {right ? <div className="ml-auto">{right}</div> : null}
    </div>
  );
}

// The photo comes from Settings stored on the server (an Admin changes it with the button on the banner). Until one is
// uploaded, the soft icons are shown instead.
export function WelcomeBanner({ name, title, subtitle, imageUrl }) {
  const heading = (title || "Welcome back, {name}").split("{name}").join(name);
  const [broken, setBroken] = React.useState(false);
  const showImage = !!imageUrl && !broken;
  return (
    <div className="kpi-rise relative overflow-hidden rounded-2xl border border-indigo-100 bg-gradient-to-r from-indigo-50 via-violet-50 to-indigo-100 px-6 py-3 min-h-[72px]">
      <span className="absolute left-0 top-3 bottom-3 w-1 rounded-r-full bg-indigo-600" />
      <span className="pointer-events-none absolute -right-10 -top-12 h-40 w-40 rounded-full bg-indigo-200/50" />
      {showImage && <span className="pointer-events-none absolute inset-0 z-[1] bg-gradient-to-r from-indigo-50/95 via-indigo-50/60 to-transparent" />}
      <div className="relative z-10 max-w-[62%]">
        <h2 className="text-xl font-extrabold text-slate-800 tracking-tight">{heading} <span aria-hidden="true">👋</span></h2>
        <p className="mt-0.5 text-sm text-slate-500">{subtitle}</p>
      </div>
      {showImage ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          key={imageUrl}
          src={imageUrl}
          alt=""
          onError={() => setBroken(true)}
          className="nd-pop pointer-events-none absolute inset-0 z-0 h-full w-full object-cover object-right"
        />
      ) : (
        <div className="pointer-events-none absolute right-5 top-1/2 -translate-y-1/2 hidden sm:flex items-end gap-2 text-indigo-300/80">
          <Boxes size={30} />
          <Printer size={38} className="text-indigo-400/80" />
          <Package size={26} />
        </div>
      )}
    </div>
  );
}

export function PlatformOrdersCard({ data, colors, total, rangeLabel, onOpen }) {
  const sum = data.reduce((s, x) => s + x.count, 0);
  return (
    <div className={shell} style={delay(380)}>
      <Header icon={Layers} tone="from-indigo-500 to-violet-600" title={<>Platform Orders{rangeLabel ? <span className="ml-2 text-[10px] font-semibold text-slate-400">{rangeLabel}</span> : null}</>}
        right={<button type="button" onClick={onOpen} className="text-xs font-semibold text-indigo-600 hover:text-indigo-800 flex items-center gap-1">View all <ArrowRight size={12} /></button>} />
      {sum === 0 ? (
        <p className="px-4 py-10 text-center text-xs text-slate-400">No orders yet in this financial year.</p>
      ) : (
        <div className="flex flex-1 items-center justify-center gap-6 p-5">
          <div className="relative h-44 w-44 shrink-0">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart margin={{ top: 4, right: 4, bottom: 4, left: 4 }}>
                <Pie data={data} dataKey="count" nameKey="name" innerRadius="64%" outerRadius="92%" paddingAngle={2} stroke="none" cornerRadius={4} animationDuration={900}>
                  {data.map((d, i) => <Cell key={d.name} fill={colors[i % colors.length]} />)}
                </Pie>
              </PieChart>
            </ResponsiveContainer>
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
              <span className="text-2xl font-extrabold text-slate-800 tabular-nums">{total}</span>
              <span className="text-[10px] font-semibold text-slate-400">Total orders</span>
            </div>
          </div>
          <ul className="min-w-0 flex-1 space-y-2.5">
            {data.slice(0, 6).map((d, i) => (
              <li key={d.name} className="flex items-center gap-2 text-xs">
                <span className="h-2.5 w-2.5 rounded-full shrink-0" style={{ background: colors[i % colors.length] }} />
                <span className="truncate font-semibold text-slate-700">{d.name}</span>
                <span className="ml-auto font-bold text-slate-800 tabular-nums">{d.count.toLocaleString("en-IN")}</span>
                <span className="w-12 text-right font-semibold text-slate-400 tabular-nums">{Math.round((d.count / sum) * 1000) / 10}%</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

const STAGE_ICONS = { processing: ShoppingCart, dispatched: Truck, delivered: Package, completed: CheckCircle2 };
const STAGE_TONES = {
  processing: "bg-indigo-50 text-indigo-600",
  dispatched: "bg-sky-50 text-sky-600",
  delivered: "bg-amber-50 text-amber-600",
  completed: "bg-emerald-50 text-emerald-600",
};

export function ActiveOrdersCard({ stages, total, onOpen }) {
  return (
    <div className={shell} style={delay(440)}>
      <Header icon={ListOrdered} tone="from-sky-500 to-blue-600" title="Order stages"
        right={<span className="text-xs font-semibold text-slate-500">{total} total</span>} />
      <div className="p-4 flex items-center justify-between gap-1">
        {stages.map((s, i) => {
          const Icon = STAGE_ICONS[s.key] || Package;
          return (
            <React.Fragment key={s.key}>
              <button type="button" onClick={onOpen} className="group flex flex-col items-center gap-1.5 rounded-xl px-1.5 py-1 transition-transform hover:-translate-y-0.5">
                <span className={`flex h-11 w-11 items-center justify-center rounded-full ${STAGE_TONES[s.key] || STAGE_TONES.processing} transition-transform group-hover:scale-110`}>
                  <Icon size={20} />
                </span>
                <span className="text-[10px] font-semibold text-slate-400">{s.label}</span>
                <span className="text-lg font-extrabold text-slate-800 tabular-nums leading-none">{s.count}</span>
              </button>
              {i < stages.length - 1 && <ArrowRight size={14} className="text-slate-300 shrink-0" />}
            </React.Fragment>
          );
        })}
      </div>
    </div>
  );
}

const ACTION_STYLES = {
  indigo: "bg-indigo-50 text-indigo-700 hover:bg-indigo-100",
  emerald: "bg-emerald-50 text-emerald-700 hover:bg-emerald-100",
  amber: "bg-amber-50 text-amber-700 hover:bg-amber-100",
  sky: "bg-sky-50 text-sky-700 hover:bg-sky-100",
  rose: "bg-rose-50 text-rose-700 hover:bg-rose-100",
  violet: "bg-violet-50 text-violet-700 hover:bg-violet-100",
};
const ACTION_ICONS = { create: PlusCircle, stockIn: ArrowDownToLine, stockOut: ArrowUpFromLine, transfer: ArrowLeftRight, companyTransfer: Building2, warranty: ShieldCheck };

export function QuickActionsCard({ actions }) {
  if (!actions.length) return null;
  return (
    <div className={shell} style={delay(500)}>
      <Header icon={Zap} tone="from-violet-500 to-purple-600" title="Quick actions" />
      <div className="p-3 grid grid-cols-2 gap-2.5">
        {actions.map((a) => {
          const Icon = ACTION_ICONS[a.icon] || PlusCircle;
          return (
            <Link key={a.href} href={a.href}
              className={`flex flex-col items-center justify-center gap-1.5 rounded-xl px-2 py-3 text-xs font-bold text-center transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md active:translate-y-0 ${ACTION_STYLES[a.tone] || ACTION_STYLES.indigo}`}>
              <Icon size={20} />
              {a.label}
            </Link>
          );
        })}
      </div>
    </div>
  );
}

function statusChip(status) {
  const s = String(status || "");
  if (/cancel|reject|hold|not confirmed/i.test(s)) return "bg-rose-50 text-rose-700 border-rose-100";
  if (/complete|deliver/i.test(s)) return "bg-emerald-50 text-emerald-700 border-emerald-100";
  if (/dispatch|transit/i.test(s)) return "bg-sky-50 text-sky-700 border-sky-100";
  if (/billing|payment/i.test(s)) return "bg-violet-50 text-violet-700 border-violet-100";
  return "bg-amber-50 text-amber-700 border-amber-100";
}

export function RecentOrdersCard({ rows, showAmount, onOpen }) {
  return (
    <div className={shell} style={delay(560)}>
      <Header icon={ShoppingCart} tone="from-indigo-500 to-indigo-600" title="Recent orders"
        right={<button type="button" onClick={onOpen} className="text-xs font-semibold text-indigo-600 hover:text-indigo-800 flex items-center gap-1">View all <ArrowRight size={12} /></button>} />
      {rows.length === 0 ? (
        <p className="px-4 py-10 text-center text-xs text-slate-400">No orders yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-[10px] font-bold uppercase tracking-wider text-slate-400 bg-slate-50/70">
                <th className="px-4 py-2 w-12">#</th>
                <th className="px-4 py-2">Order</th>
                <th className="px-3 py-2">Platform</th>
                <th className="px-3 py-2">Customer</th>
                <th className="px-3 py-2 text-right">Items</th>
                {showAmount && <th className="px-3 py-2 text-right">Amount</th>}
                <th className="px-3 py-2">Status</th>
                <th className="px-4 py-2">Date</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, rowIdx) => (
                <tr key={r.key} onClick={onOpen} className="border-t border-slate-100 cursor-pointer transition-colors hover:bg-indigo-50/40">
                  <td className="px-4 py-2.5 font-bold text-slate-400 tabular-nums">{rowIdx + 1}</td>
                  <td className="px-4 py-2.5 font-bold text-slate-700 max-w-[160px] truncate">{r.order}</td>
                  <td className="px-3 py-2.5 text-slate-600">{r.platform}</td>
                  <td className="px-3 py-2.5 text-slate-600 max-w-[160px] truncate">{r.customer}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums text-slate-600">{r.items}</td>
                  {showAmount && <td className="px-3 py-2.5 text-right tabular-nums font-semibold text-slate-700">₹{r.amount.toLocaleString("en-IN")}</td>}
                  <td className="px-3 py-2.5"><span className={`inline-block rounded-full border px-2 py-0.5 text-[10px] font-bold ${statusChip(r.status)}`}>{r.status || "—"}</span></td>
                  <td className="px-4 py-2.5 text-slate-500 whitespace-nowrap">{r.date}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
