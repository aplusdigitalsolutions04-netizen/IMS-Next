"use client";
import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import {
  ArrowLeft, Loader2, CheckCircle2, Circle, FileText, Truck, PackageCheck, CreditCard, Mail, RotateCcw, Ban, Wrench, FilePlus2, Clock, ArrowRightLeft, CircleDot,
  ShieldCheck, CalendarDays, Reply, RefreshCw, Hourglass, Pencil,
} from "lucide-react";
import { statusChipClass } from "@/components/orderTracking/helpers";
import { orderTimelineService } from "@/lib/services/orderTimelineService";
import { canDeleteOrders, deleteEcomOrder } from "@/components/ecommerce/softDelete";

// Same colours as the Order Processing page, so one status looks the same everywhere.
export const statusCls = (s) => statusChipClass(s);

// kind -> [icon, node gradient]. Rebuilt ("rec_") steps use the same look as the logged ones.
const KIND = [
  [/cancel/, Ban, "from-rose-500 to-red-600"],
  [/return/, RotateCcw, "from-orange-400 to-orange-600"],
  [/payment/, CreditCard, "from-emerald-500 to-green-700"],
  [/reply/, Reply, "from-sky-400 to-blue-600"],
  [/email/, Mail, "from-sky-400 to-blue-600"],
  [/installed|install/, Wrench, "from-teal-400 to-teal-700"],
  [/logistics|dispatch|delivered|pod/, Truck, "from-blue-500 to-indigo-700"],
  [/due|window/, Clock, "from-fuchsia-500 to-purple-700"],
  [/warranty|gem|eway|invoice/, FileText, "from-violet-500 to-purple-700"],
  [/order_edited|edited/, Pencil, "from-cyan-500 to-sky-700"],
  [/status|sent_/, ArrowRightLeft, "from-amber-400 to-orange-500"],
  [/file/, PackageCheck, "from-sky-500 to-blue-700"],
  [/created|confirmed|order_date|restored|stocked/, FilePlus2, "from-slate-600 to-slate-900"],
];
export const kindParts = (k) => { const hit = KIND.find(([re]) => re.test(k)); return hit ? [hit[1], hit[2]] : [CircleDot, "from-slate-400 to-slate-600"]; };

// kind -> the small status pill on a card
const BADGES = [
  [/cancel/, { label: "Cancelled", cls: "bg-red-50 text-red-700", Icon: Ban }],
  [/return/, { label: "Returned", cls: "bg-orange-50 text-orange-700", Icon: RotateCcw }],
  [/payment/, { label: "Received", cls: "bg-emerald-50 text-emerald-700", Icon: CheckCircle2 }],
  [/reply/, { label: "Replied", cls: "bg-sky-50 text-sky-700", Icon: Reply }],
  [/email/, { label: "Sent", cls: "bg-sky-50 text-sky-700", Icon: Mail }],
  [/invoice|eway/, { label: "Generated", cls: "bg-violet-50 text-violet-700", Icon: FileText }],
  [/order_edited|edited/, { label: "Edited", cls: "bg-cyan-50 text-cyan-700", Icon: Pencil }],
  [/status|sent_/, { label: "Updated", cls: "bg-amber-50 text-amber-700", Icon: RefreshCw }],
  [/logistics|dispatch/, { label: "Dispatched", cls: "bg-blue-50 text-blue-700", Icon: Truck }],
  [/delivered/, { label: "Delivered", cls: "bg-emerald-50 text-emerald-700", Icon: CheckCircle2 }],
];
export const badgeFor = (e) => {
  if (e.future) return { label: "Due", cls: "bg-blue-50 text-blue-700", Icon: Clock };
  if (/due|window/.test(e.kind)) return { label: "Due date", cls: "bg-slate-100 text-slate-600", Icon: Hourglass };
  const hit = BADGES.find(([re]) => re.test(e.kind));
  return hit ? hit[1] : { label: "Completed", cls: "bg-emerald-50 text-emerald-700", Icon: CheckCircle2 };
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sept", "Oct", "Nov", "Dec"];
export const dayParts = (v) => { const d = new Date(v); return { day: String(d.getDate()).padStart(2, "0"), monthYear: `${MONTHS[d.getMonth()]} ${d.getFullYear()}` }; };
export const fmtDate = (v) => { const p = dayParts(v); return `${p.day} ${p.monthYear}`; };
export const fmtDateTime = (v) => `${fmtDate(v)}, ${new Date(v).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" }).toLowerCase()}`;

// "3 days later" between two consecutive steps; nothing for steps on the same day.
export const gapText = (a, b) => {
  const days = Math.round((new Date(b) - new Date(a)) / 86400000);
  if (days < 1) return null;
  if (days < 31) return `${days} day${days === 1 ? "" : "s"} later`;
  const months = Math.round(days / 30);
  return `${months} month${months === 1 ? "" : "s"} later`;
};

// Animation: each card slides in from its own side, the node pops, the curve between nodes draws itself,
// the newest step pulses. Everything is switched off for people who prefer reduced motion.
const ANIMATION_CSS = `
@keyframes tlSlide { from { opacity: 0; transform: translateY(-8px); } to { opacity: 1; transform: none; } }
@keyframes tlFromLeft { from { opacity: 0; transform: translateX(-46px); } to { opacity: 1; transform: none; } }
@keyframes tlFromRight { from { opacity: 0; transform: translateX(46px); } to { opacity: 1; transform: none; } }
@keyframes tlFade { from { opacity: 0; transform: scale(.92); } to { opacity: 1; transform: none; } }
@keyframes tlPop { 0% { transform: scale(0) rotate(-30deg); } 70% { transform: scale(1.18) rotate(4deg); } 100% { transform: scale(1) rotate(0); } }
@keyframes tlDraw { to { stroke-dashoffset: 0; } }
@keyframes tlPulse { 0% { box-shadow: 0 0 0 0 rgba(99,102,241,.5); } 100% { box-shadow: 0 0 0 18px rgba(99,102,241,0); } }
@keyframes tlFloat { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-3px); } }
@keyframes tlRise { from { opacity: 0; transform: translateY(14px); } to { opacity: 1; transform: none; } }
@keyframes tlFill { from { transform: scaleX(0); } to { transform: scaleX(1); } }
.tl-card { animation: tlSlide .45s ease-out both; }
.tl-stage { animation: tlRise .45s ease-out both; }
.tl-stage-line { transform-origin: left; animation: tlFill .5s ease-out both; }
.tl-from-left { animation: tlFromLeft .65s cubic-bezier(.22,1,.36,1) both; }
.tl-from-right { animation: tlFromRight .65s cubic-bezier(.22,1,.36,1) both; }
.tl-date { animation: tlFade .5s ease-out both; }
.tl-node { animation: tlPop .55s cubic-bezier(.34,1.56,.64,1) both; }
.tl-node-latest { animation: tlPop .55s cubic-bezier(.34,1.56,.64,1) both, tlPulse 2.2s ease-out 1.2s infinite; }
.tl-draw { stroke-dasharray: 1; stroke-dashoffset: 1; animation: tlDraw .8s ease-in-out forwards; }
.tl-event-card { transition: transform .25s ease, box-shadow .25s ease; }
.tl-event-card:hover { transform: translateY(-4px); box-shadow: 0 16px 40px rgba(79,70,229,.16); }
.tl-event-card:hover .tl-badge-icon { animation: tlFloat 1.2s ease-in-out infinite; }
.tl-row-node:hover .tl-node-core { transform: scale(1.08); }
.tl-node-core { transition: transform .25s ease; }
.tl-rise { animation: tlRise .55s cubic-bezier(.22,1,.36,1) both; }
@media (prefers-reduced-motion: reduce) {
  .tl-card, .tl-stage, .tl-stage-line, .tl-from-left, .tl-from-right, .tl-date, .tl-node, .tl-node-latest, .tl-draw, .tl-rise, .tl-event-card:hover .tl-badge-icon { animation: none !important; }
  .tl-draw { stroke-dashoffset: 0; }
}`;

const NODE = 56; // px, node circle
const NODE_TOP = 22; // px from the top of a row to the top of its node
const X_LEFT = 36; // node centre, % of the middle column, for the left-leaning and right-leaning rows
const X_RIGHT = 64;

function EventCard({ e, n, side }) {
  const badge = badgeFor(e);
  return (
    <div className={`tl-event-card relative rounded-2xl border border-white bg-gradient-to-br from-white to-indigo-50/60 p-4 shadow-[0_8px_30px_rgba(79,70,229,.08)] ring-1 ring-slate-100 ${e.future ? "opacity-75" : ""}`}>
      <div className="flex items-start gap-3">
        <span className="shrink-0 w-9 h-9 rounded-full bg-indigo-50 text-indigo-600 text-sm font-bold flex items-center justify-center">{String(n + 1).padStart(2, "0")}</span>
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <div className={`text-base font-bold ${e.future ? "text-slate-500" : "text-slate-800"}`}>{e.title}</div>
            <span className={`shrink-0 inline-flex items-center gap-1 text-xs font-semibold rounded-full px-2.5 py-1 ${badge.cls}`}>
              <badge.Icon size={13} className="tl-badge-icon" /> {badge.label}
            </span>
          </div>
          {e.detail && <div className="text-sm text-slate-500 break-words mt-0.5">{e.detail}</div>}
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 mt-2">
            <CalendarDays size={14} className="text-indigo-400" />
            <span className="font-medium text-slate-600">{e.dateOnly ? fmtDate(e.at) : fmtDateTime(e.at)}</span>
            {e.actor && <span>· {e.actor}</span>}
            {e.approx && <span className="text-slate-400" title="Rebuilt from the date saved on the order; the exact time or user was not recorded">· from record</span>}
          </div>
        </div>
      </div>
      {/* a small notch pointing at the node */}
      <span className={`hidden md:block absolute top-[34px] w-3 h-3 rotate-45 bg-indigo-50/80 ${side === "left" ? "-right-1.5" : "-left-1.5"}`} />
    </div>
  );
}

function ZigzagTimeline({ events }) {
  let latest = -1;
  events.forEach((e, n) => { if (!e.future) latest = n; });
  const delay = (n) => `${Math.min(n * 0.16, 2.4)}s`;

  return (
    <>
      {/* Desktop: cards alternate left and right of a curved line, the date sits on the opposite side. */}
      <div className="hidden md:block">
        <div className="relative">
          {events.map((e, n) => {
            const left = n % 2 === 0; // card on the left, date on the right
            const [Icon, grad] = kindParts(e.kind);
            const xs = left ? X_LEFT : X_RIGHT;
            const nextX = left ? X_RIGHT : X_LEFT;
            const last = n === events.length - 1;
            const { day, monthYear } = dayParts(e.at);
            const gap = n > 0 && !e.future ? gapText(events[n - 1].at, e.at) : null;
            const cardEl = <div className={`${left ? "tl-from-left" : "tl-from-right"}`} style={{ animationDelay: delay(n) }}><EventCard e={e} n={n} side={left ? "left" : "right"} /></div>;
            const dateEl = (
              <div className={`tl-date pt-3 ${left ? "text-left pl-2" : "text-right pr-2"}`} style={{ animationDelay: `calc(${delay(n)} + .25s)` }}>
                <div className="text-3xl font-bold text-slate-800 leading-none">{day}</div>
                <div className="text-sm font-medium text-slate-500 mt-1">{monthYear}</div>
                {gap && <div className="text-[10px] font-semibold text-slate-300 uppercase tracking-wide mt-1">{gap}</div>}
              </div>
            );
            return (
              <div key={n} className="grid grid-cols-[minmax(0,1fr)_11rem_minmax(0,1fr)] items-start pb-8">
                <div>{left ? cardEl : dateEl}</div>

                {/* middle column: the node, and the curve down to the next node */}
                <div className="tl-row-node relative" style={{ minHeight: NODE + NODE_TOP }}>
                  {!last && (
                    <svg className="absolute left-0 w-full overflow-visible pointer-events-none" style={{ top: NODE_TOP + NODE / 2, height: "100%" }} viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
                      <defs>
                        <linearGradient id={`tlg-${n}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#6366f1" /><stop offset="1" stopColor="#a78bfa" /></linearGradient>
                      </defs>
                      <path d={`M ${xs} 0 C ${xs} 55, ${nextX} 45, ${nextX} 100`} fill="none" stroke="#e0e7ff" strokeWidth="3" vectorEffect="non-scaling-stroke" />
                      <path className="tl-draw" pathLength="1" d={`M ${xs} 0 C ${xs} 55, ${nextX} 45, ${nextX} 100`} fill="none" stroke={`url(#tlg-${n})`} strokeWidth="3" strokeLinecap="round" vectorEffect="non-scaling-stroke"
                        style={{ animationDelay: `calc(${delay(n)} + .35s)` }} />
                    </svg>
                  )}
                  <span className={`${n === latest ? "tl-node-latest" : "tl-node"} absolute rounded-full p-1.5 bg-white/70 shadow-[0_10px_30px_rgba(79,70,229,.22)]`}
                    style={{ top: NODE_TOP - 8, left: `calc(${xs}% - ${NODE / 2 + 6}px)`, animationDelay: `calc(${delay(n)} + .1s)` }}>
                    <span className={`tl-node-core flex items-center justify-center rounded-full text-white bg-gradient-to-br ${grad} ${e.future ? "opacity-60" : ""}`} style={{ width: NODE, height: NODE }}>
                      <Icon size={24} />
                    </span>
                  </span>
                  <span className="tl-date absolute w-2.5 h-2.5 rounded-full bg-indigo-300 ring-4 ring-white" style={{ top: NODE_TOP + NODE / 2 - 5, left: `calc(${left ? xs + 17 : xs - 17}% - 5px)`, animationDelay: `calc(${delay(n)} + .3s)` }} />
                </div>

                <div>{left ? dateEl : cardEl}</div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Phones: one column, node on the left. */}
      <div className="md:hidden relative pl-14">
        <span className="absolute left-[21px] top-3 bottom-3 w-0.5 bg-gradient-to-b from-indigo-300 via-violet-200 to-slate-100 rounded" />
        <ol className="space-y-5">
          {events.map((e, n) => {
            const [Icon, grad] = kindParts(e.kind);
            return (
              <li key={n} className="relative tl-rise" style={{ animationDelay: delay(n) }}>
                <span className={`${n === latest ? "tl-node-latest" : "tl-node"} absolute -left-14 top-3 w-11 h-11 rounded-full flex items-center justify-center text-white ring-4 ring-white bg-gradient-to-br ${grad} ${e.future ? "opacity-60" : ""}`}
                  style={{ animationDelay: `calc(${delay(n)} + .1s)` }}><Icon size={19} /></span>
                <EventCard e={e} n={n} side="left" />
              </li>
            );
          })}
        </ol>
      </div>
    </>
  );
}

export function TimelineView({ data }) {
  const { summary: s, items, events } = data;

  return (
    <div className="space-y-5">
      <style>{ANIMATION_CSS}</style>

      <div className="tl-card border border-slate-200 rounded-2xl p-5 bg-white shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
          <div className="min-w-0">
            <div className="text-lg font-bold text-slate-800 break-all">{s.title}</div>
            <div className="text-xs text-slate-500">{s.subtitle}</div>
          </div>
          <span className={`text-xs font-semibold border rounded-full px-3 py-1 ${statusCls(s.status)}`}>{s.status}</span>
        </div>

        <div className="flex flex-wrap items-center gap-y-2 mb-5">
          {s.stages.map((st, n) => (
            <React.Fragment key={st.key}>
              {n > 0 && (
                <span className="relative w-6 h-0.5 bg-slate-200 mx-1 overflow-hidden rounded">
                  {st.done && <span className="tl-stage-line absolute inset-0 bg-emerald-400" style={{ animationDelay: `${300 + n * 140}ms` }} />}
                </span>
              )}
              <span className={`tl-stage inline-flex items-center gap-1 text-[11px] font-semibold ${st.done ? "text-emerald-700" : "text-slate-400"}`} style={{ animationDelay: `${150 + n * 140}ms` }}>
                {st.done ? <CheckCircle2 size={15} /> : <Circle size={15} />} {st.label}
              </span>
            </React.Fragment>
          ))}
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-x-5 gap-y-3">
          {s.stats.map((x) => (
            <div key={x.label} className="min-w-0">
              <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wide">{x.label}</div>
              <div className="text-sm text-slate-700 break-words">{x.value}</div>
            </div>
          ))}
        </div>
        <div className="mt-4 text-xs bg-indigo-50 border border-indigo-100 text-indigo-800 rounded-lg px-3 py-2"><b>Next:</b> {s.nextStep}{s.holdReason ? ` · On hold: ${s.holdReason}` : ""}</div>

        {items.length > 0 && (
          <div className="mt-4 space-y-2">
            <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wide">Items</div>
            {items.map((i, n) => (
              <div key={n} className="text-sm text-slate-700 border-t border-slate-100 pt-2">
                <div className="break-words">{i.description}</div>
                <div className="text-xs text-slate-400 break-words">{i.detail}</div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="border border-slate-200 rounded-3xl bg-gradient-to-b from-white to-slate-50 shadow-sm p-5 md:p-8 overflow-hidden">
        <div className="mb-6">
          <div className="text-2xl font-bold text-slate-800">Timeline</div>
          <div className="text-sm text-slate-500">Order journey with key milestones</div>
        </div>
        {events.length === 0 ? (
          <div className="text-sm text-slate-400">Nothing has been recorded for this order yet.</div>
        ) : (
          <ZigzagTimeline events={events} />
        )}
      </div>
      <p className="text-[11px] text-slate-400"><ShieldCheck size={11} className="inline mr-1" />Steps marked “from record” come from dates already saved on the order. Changes made from now on are logged with the exact time and user.</p>
    </div>
  );
}

// The page of one order: /orderTimeline/<source>/<id>
export default function OrderTimelineDetail() {
  const { source, id } = useParams();
  const router = useRouter();
  const [state, setState] = useState({ loading: true, data: null, error: null });

  useEffect(() => {
    let alive = true;
    orderTimelineService.get(source, id)
      .then((data) => { if (alive) setState({ loading: false, data, error: null }); })
      .catch((err) => { if (alive) setState({ loading: false, data: null, error: err?.response?.data?.message || err?.message || "Could not load this order" }); });
    return () => { alive = false; };
  }, [source, id]);

  return (
    <div className="p-4 md:p-6 space-y-4">
      <Link href="/orderTimeline" className="inline-flex items-center gap-1.5 text-sm font-semibold text-indigo-600 hover:text-indigo-800">
        <ArrowLeft size={16} /> All orders
      </Link>
      {source === "ecom" && state.data && canDeleteOrders() && (
        <button onClick={async () => { const s = state.data.summary; if (await deleteEcomOrder({ guid: id, orderId: s.title, isStocked: s.status === "Stocked out" })) router.push("/orderTimeline"); }}
          className="ml-3 inline-flex items-center gap-1.5 px-3 py-1 text-xs font-semibold text-red-700 bg-white border border-red-200 rounded-lg hover:bg-red-50">Delete order</button>
      )}
      {state.loading ? (
        <div className="p-16 text-center text-slate-400"><Loader2 className="inline animate-spin" size={24} /></div>
      ) : state.error ? (
        <div className="p-8 text-center text-sm text-red-600 bg-red-50 border border-red-200 rounded-xl">{state.error}</div>
      ) : (
        <TimelineView data={state.data} />
      )}
    </div>
  );
}
