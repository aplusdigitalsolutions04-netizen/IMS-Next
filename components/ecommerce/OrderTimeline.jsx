"use client";
import React from "react";
import { CalendarDays, CircleDot } from "lucide-react";
import { formatRemaining } from "./Uploads";
import { kindParts, badgeFor, dayParts, fmtDate, fmtDateTime, gapText } from "@/components/timeline/OrderTimelineDetail";

const money = (v) => (v == null ? "-" : `₹${Number(v).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`);
const when = (v) => (v ? new Date(v).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "-");

const STATE = {
  review: { label: "Needs review", cls: "bg-amber-50 text-amber-700 border-amber-200" },
  sku: { label: "SKU needed", cls: "bg-orange-50 text-orange-700 border-orange-200" },
  ready: { label: "Ready for Stock Out", cls: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  stocked: { label: "Stocked out", cls: "bg-indigo-50 text-indigo-700 border-indigo-200" },
};

function Stat({ label, children }) {
  return (
    <div className="min-w-0">
      <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wide">{label}</div>
      <div className="text-sm text-slate-700 break-words">{children}</div>
    </div>
  );
}

// Animation: the line draws itself from left to right, each node pops in, each card rises from its own side
// (above the line or below it), and the newest step pulses. All of it is off for people who prefer reduced motion.
const CSS = `
@keyframes htlFill { from { transform: scaleX(0); } to { transform: scaleX(1); } }
@keyframes htlPop { 0% { transform: scale(0) rotate(-30deg); } 70% { transform: scale(1.18) rotate(4deg); } 100% { transform: scale(1) rotate(0); } }
@keyframes htlUp { from { opacity: 0; transform: translateY(26px); } to { opacity: 1; transform: none; } }
@keyframes htlDown { from { opacity: 0; transform: translateY(-26px); } to { opacity: 1; transform: none; } }
@keyframes htlFade { from { opacity: 0; transform: scale(.92); } to { opacity: 1; transform: none; } }
@keyframes htlPulse { 0% { box-shadow: 0 0 0 0 rgba(99,102,241,.5); } 100% { box-shadow: 0 0 0 18px rgba(99,102,241,0); } }
@keyframes htlStem { from { transform: scaleY(0); } to { transform: scaleY(1); } }
.htl-fill { transform-origin: left; animation: htlFill .6s ease-out both; }
.htl-node { animation: htlPop .55s cubic-bezier(.34,1.56,.64,1) both; }
.htl-node-latest { animation: htlPop .55s cubic-bezier(.34,1.56,.64,1) both, htlPulse 2.2s ease-out 1.4s infinite; }
.htl-up { animation: htlUp .6s cubic-bezier(.22,1,.36,1) both; }
.htl-down { animation: htlDown .6s cubic-bezier(.22,1,.36,1) both; }
.htl-date { animation: htlFade .5s ease-out both; }
.htl-stem-top { transform-origin: bottom; animation: htlStem .4s ease-out both; }
.htl-stem-bottom { transform-origin: top; animation: htlStem .4s ease-out both; }
.htl-card { transition: transform .25s ease, box-shadow .25s ease; }
.htl-card:hover { transform: translateY(-4px); box-shadow: 0 16px 40px rgba(79,70,229,.16); }
@media (prefers-reduced-motion: reduce) {
  .htl-fill, .htl-node, .htl-node-latest, .htl-up, .htl-down, .htl-date, .htl-stem-top, .htl-stem-bottom { animation: none !important; }
}`;

const NODE = 52;

function Card({ e, n }) {
  const badge = badgeFor(e);
  return (
    <div className={`htl-card w-full rounded-2xl border border-white bg-gradient-to-br from-white to-indigo-50/60 p-3.5 shadow-[0_8px_30px_rgba(79,70,229,.08)] ring-1 ring-slate-100 ${e.future ? "opacity-75" : ""}`}>
      <div className="flex items-start gap-2.5">
        <span className="shrink-0 w-8 h-8 rounded-full bg-indigo-50 text-indigo-600 text-xs font-bold flex items-center justify-center">{String(n + 1).padStart(2, "0")}</span>
        <div className="min-w-0 flex-1">
          <div className={`text-sm font-bold leading-snug ${e.future ? "text-slate-500" : "text-slate-800"}`}>{e.title}</div>
          <span className={`mt-1 inline-flex items-center gap-1 text-[11px] font-semibold rounded-full px-2 py-0.5 ${badge.cls}`}><badge.Icon size={12} /> {badge.label}</span>
        </div>
      </div>
      {e.detail && <div className="text-xs text-slate-500 break-words mt-2">{e.detail}</div>}
      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-slate-500 mt-2">
        <CalendarDays size={12} className="text-indigo-400" />
        <span className="font-medium text-slate-600">{e.dateOnly ? fmtDate(e.at) : fmtDateTime(e.at)}</span>
        {e.actor && <span className="truncate max-w-full">· {e.actor}</span>}
      </div>
    </div>
  );
}

function DateBlock({ e, prev, delay }) {
  const { day, monthYear } = dayParts(e.at);
  const gap = prev && !e.future ? gapText(prev.at, e.at) : null;
  return (
    <div className="htl-date text-center" style={{ animationDelay: delay }}>
      <div className="text-3xl font-bold text-slate-800 leading-none">{day}</div>
      <div className="text-sm font-medium text-slate-500 mt-1">{monthYear}</div>
      {gap && <div className="text-[10px] font-semibold text-slate-300 uppercase tracking-wide mt-1">{gap}</div>}
    </div>
  );
}

// Full-width horizontal timeline: steps run left to right along one line, cards alternate above and below it, and
// the date sits on the opposite side. It scrolls sideways when there are many steps. Phones get a plain list.
function HorizontalTimeline({ events }) {
  let latest = -1;
  events.forEach((e, n) => { if (!e.future) latest = n; });
  const delay = (n) => `${Math.min(n * 0.16, 2.4)}s`;

  return (
    <>
      <style>{CSS}</style>
      <div className="hidden md:block overflow-x-auto pb-2">
        <div className="flex" style={{ minWidth: events.length * 200 }}>
          {events.map((e, n) => {
            const [Icon, grad] = kindParts(e.kind);
            const above = n % 2 === 0; // card above the line, date below it
            const first = n === 0;
            const last = n === events.length - 1;
            const card = (
              <div className={`w-full px-2 ${above ? "htl-up" : "htl-down"}`} style={{ animationDelay: delay(n) }}><Card e={e} n={n} /></div>
            );
            return (
              <div key={n} className="flex-1 min-w-0 flex flex-col" style={{ flexBasis: 0 }}>
                <div className="min-h-[190px] flex flex-col justify-end items-center">
                  {above ? card : <div className="pb-1"><DateBlock e={e} prev={events[n - 1]} delay={`calc(${delay(n)} + .25s)`} /></div>}
                  <span className="htl-stem-top block w-0.5 h-5 bg-indigo-200 mt-1" style={{ animationDelay: `calc(${delay(n)} + .3s)` }} />
                </div>

                <div className="relative flex items-center justify-center" style={{ height: NODE + 12 }}>
                  {!first && <span className="absolute left-0 right-1/2 top-1/2 -translate-y-1/2 h-[3px] bg-indigo-100 rounded" />}
                  {!last && <span className="absolute left-1/2 right-0 top-1/2 -translate-y-1/2 h-[3px] bg-indigo-100 rounded" />}
                  {!first && <span className="htl-fill absolute left-0 right-1/2 top-1/2 -translate-y-1/2 h-[3px] rounded bg-gradient-to-r from-indigo-500 to-violet-400" style={{ animationDelay: delay(n) }} />}
                  {!last && !events[n + 1].future && <span className="htl-fill absolute left-1/2 right-0 top-1/2 -translate-y-1/2 h-[3px] rounded bg-gradient-to-r from-indigo-500 to-violet-400" style={{ animationDelay: `calc(${delay(n)} + .2s)` }} />}
                  <span className={`${n === latest ? "htl-node-latest" : "htl-node"} relative rounded-full p-1.5 bg-white/80 shadow-[0_10px_30px_rgba(79,70,229,.22)]`} style={{ animationDelay: `calc(${delay(n)} + .1s)` }}>
                    <span className={`flex items-center justify-center rounded-full text-white bg-gradient-to-br ${grad} ${e.future ? "opacity-60" : ""}`} style={{ width: NODE, height: NODE }}><Icon size={22} /></span>
                  </span>
                </div>

                <div className="min-h-[190px] flex flex-col justify-start items-center">
                  <span className="htl-stem-bottom block w-0.5 h-5 bg-indigo-200 mb-1" style={{ animationDelay: `calc(${delay(n)} + .3s)` }} />
                  {above ? <div className="pt-1"><DateBlock e={e} prev={events[n - 1]} delay={`calc(${delay(n)} + .25s)`} /></div> : card}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* phones: a simple vertical list */}
      <ol className="md:hidden relative border-l-2 border-indigo-100 ml-3 space-y-4">
        {events.map((e, n) => {
          const [Icon, grad] = kindParts(e.kind);
          return (
            <li key={n} className="ml-6">
              <span className={`absolute -left-[15px] w-7 h-7 rounded-full flex items-center justify-center text-white bg-gradient-to-br ${grad} ${e.future ? "opacity-60" : ""}`}><Icon size={14} /></span>
              <Card e={e} n={n} />
            </li>
          );
        })}
      </ol>
    </>
  );
}

// Summary + items + horizontal timeline of one order, using the full width. `data` is the response of
// GET /api/ecom/orders/[id]/timeline.
export default function OrderTimeline({ data }) {
  const { summary: s, items, events } = data;
  const st = STATE[s.state] || STATE.review;
  return (
    <div className="space-y-4">
      <div className="border border-slate-200 rounded-2xl p-5 bg-white shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-2 mb-4">
          <div>
            <div className="font-mono text-lg font-bold text-slate-800">{s.orderId || "Order ID missing"}</div>
            <div className="font-mono text-xs text-slate-400">AWB {s.awb || "-"} · {s.platform}</div>
          </div>
          <span className={`text-xs font-semibold border rounded-full px-3 py-1 ${st.cls}`}>{st.label}</span>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-8 gap-x-5 gap-y-3">
          <Stat label="Read on">{when(s.readAt)}</Stat>
          <Stat label="Age">{s.daysSinceRead === 0 ? "Today" : `${s.daysSinceRead} day${s.daysSinceRead === 1 ? "" : "s"}`}</Stat>
          <Stat label="Invoice total">{money(s.invoiceTotal)}</Stat>
          <Stat label="Shipping">{money(s.shippingCharges)}</Stat>
          <Stat label="Products">{s.itemCount} ({s.unitsOrdered} unit{s.unitsOrdered === 1 ? "" : "s"})</Stat>
          <Stat label="Sent differently">{s.changedLines ? `${s.changedLines} line${s.changedLines === 1 ? "" : "s"}` : "None"}</Stat>
          <Stat label="Stocked out">{s.stockedOutAt ? `${when(s.stockedOutAt)} by ${s.stockedOutBy || "-"}` : "Not yet"}</Stat>
          <Stat label="Correction window">{!s.stockOutId ? "-" : s.windowOpen ? formatRemaining(s.editRemainingSeconds) : "Locked"}</Stat>
        </div>
        <div className="mt-4 text-xs bg-indigo-50 border border-indigo-100 text-indigo-800 rounded-lg px-3 py-2"><b>Next:</b> {s.nextStep}</div>
        {items.length > 0 && (
          <div className="mt-4 space-y-2">
            <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wide">Items</div>
            {items.map((i) => (
              <div key={i.guid} className="text-sm text-slate-700 border-t border-slate-100 pt-2">
                <div className="break-words">{i.description}</div>
                <div className="text-xs text-slate-400">Ordered {i.quantity} · {i.sku || "no SKU"}{i.itemName ? ` · ${i.itemName}` : ""}</div>
                {(i.sentVariantId || i.sentQty) && (
                  <div className="text-xs text-amber-700">Sent {i.sentItemName || i.itemName} · {i.sentVariantName || i.variantName} × {i.sentQty || i.quantity}{i.reasonName ? ` (${i.reasonName})` : ""}</div>
                )}
                {i.sentSerials?.length > 0 && <div className="font-mono text-[10px] text-slate-400">{i.sentSerials.map((x) => x.serialNumber).join(", ")}</div>}
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="border border-slate-200 rounded-3xl bg-gradient-to-b from-white to-slate-50 shadow-sm p-5 md:p-8 overflow-hidden">
        <div className="mb-4">
          <div className="text-2xl font-bold text-slate-800">Timeline</div>
          <div className="text-sm text-slate-500">Order journey with key milestones</div>
        </div>
        {events.length === 0 ? (
          <div className="text-sm text-slate-400"><CircleDot size={14} className="inline mr-1" />Nothing has been recorded for this order yet.</div>
        ) : (
          <HorizontalTimeline events={events} />
        )}
      </div>
    </div>
  );
}
