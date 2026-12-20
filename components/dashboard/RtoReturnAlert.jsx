"use client";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, RotateCcw, PackageX, Check, CheckCheck, ArrowRight, X } from "lucide-react";
import api from "@/lib/client/apiClient";

// RTO / Returns on the Dashboard, three parts:
//  1. a slim scrolling strip (marquee) under the welcome banner while something needs attention. Click it to open the list.
//  2. the list in a popup, which also opens by itself once per login session.
//  3. while the person stays logged in, a new RTO / return that arrives pops up as a small message (bottom right) with a View button.
// Nothing is shown when there is nothing to attend to.
const SEEN_KEY = "ims_rto_popup_shown";
const ageDays = (d) => { const t = d ? new Date(d).getTime() : NaN; return Number.isFinite(t) ? Math.max(0, Math.floor((Date.now() - t) / 86400000)) : null; };
const dayText = (d) => (d ? new Date(d).toLocaleDateString("en-IN", { day: "2-digit", month: "short" }) : "");
const ageTone = (n) => (n === null ? "bg-slate-100 text-slate-500" : n >= 7 ? "bg-red-100 text-red-700" : "bg-amber-100 text-amber-700");
const ageLabel = (n) => (n === null ? "" : n === 0 ? "today" : n === 1 ? "1 day" : `${n} days`);

const CSS = `
@keyframes rtoMarquee { from { transform: translateX(0); } to { transform: translateX(-50%); } }
.rto-marquee-track { display: inline-flex; width: max-content; animation: rtoMarquee var(--rto-dur, 40s) linear infinite; }
.rto-marquee:hover .rto-marquee-track { animation-play-state: paused; }
@media (prefers-reduced-motion: reduce) { .rto-marquee-track { animation: none; } .rto-marquee { overflow-x: auto; } }
@keyframes rtoToastIn { from { opacity: 0; transform: translateY(12px); } to { opacity: 1; transform: translateY(0); } }
`;

function Row({ tone, age, title, sub, side, children }) {
  return (
    <li className="flex items-center gap-3 px-5 py-2.5 transition hover:bg-slate-50">
      <span className={`w-16 shrink-0 rounded-full px-2 py-1 text-center text-[11px] font-bold ${tone}`}>{age}</span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-bold text-slate-800">{title}</p>
        <p className="truncate text-xs text-slate-500">{sub}</p>
      </div>
      {side}
      <div className="flex shrink-0 items-center gap-2">{children}</div>
    </li>
  );
}

export default function RtoReturnAlert({ onNavigate }) {
  const [data, setData] = useState(null);
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState("rto");
  const [toast, setToast] = useState(null);
  const known = useRef(null); // guids already known, to spot the new ones that arrive later
  const toastTimer = useRef(null);

  const handle = useCallback((d) => {
    const ids = new Set([...d.rto.latest.map((x) => `r${x.guid}`), ...d.returns.latest.map((x) => `x${x.guid}`)]);
    if (known.current === null) {
      // the first load of this page: show the popup once per login session
      known.current = ids;
      if ((d.rto.count || d.returns.count)) {
        let shownBefore = false;
        try { shownBefore = window.sessionStorage.getItem(SEEN_KEY) === "1"; window.sessionStorage.setItem(SEEN_KEY, "1"); } catch { /* ignore */ }
        if (!shownBefore) { setTab(d.rto.count ? "rto" : "returns"); setOpen(true); }
      }
    } else {
      const freshRto = d.rto.latest.filter((x) => !known.current.has(`r${x.guid}`));
      const freshRet = d.returns.latest.filter((x) => !known.current.has(`x${x.guid}`));
      known.current = ids;
      if (freshRto.length || freshRet.length) {
        setToast({
          tab: freshRto.length ? "rto" : "returns",
          text: freshRto.length
            ? `New RTO: ${freshRto[0].orderid || "an order"}${freshRto[0].courierPartner ? ` (${freshRto[0].courierPartner})` : ""}${freshRto.length > 1 ? ` and ${freshRto.length - 1} more` : ""}`
            : `New return: ${freshRet[0].serial || "an item"}${freshRet.length > 1 ? ` and ${freshRet.length - 1} more` : ""}`,
        });
        clearTimeout(toastTimer.current);
        toastTimer.current = setTimeout(() => setToast(null), 15000);
      }
    }
    setData(d);
  }, []);

  const load = useCallback(() => api.get("/dashboard/rto-alert").then((r) => handle(r.data)).catch(() => {}), [handle]);
  useEffect(() => {
    load();
    const t = setInterval(load, 60000);
    return () => { clearInterval(t); clearTimeout(toastTimer.current); };
  }, [load]);
  const markSeen = async (body) => { try { await api.post("/dashboard/rto-alert", body); } catch { /* the next refresh shows the truth */ } load(); };

  if (!data || (!data.rto.count && !data.returns.count)) return null;
  const active = tab === "returns" && data.returns.count ? "returns" : data.rto.count ? "rto" : "returns";
  const list = active === "rto" ? data.rto.latest : data.returns.latest;
  const openList = (t) => { if (t) setTab(t); setOpen(true); setToast(null); };

  // the strip: each shipment as a short phrase; the set is shown twice so the loop has no gap
  const phrases = [
    ...data.rto.latest.map((o) => `RTO · ${o.orderid || "-"}${o.courierPartner ? ` · ${o.courierPartner}` : ""}${ageDays(o.dispatchDate) !== null ? ` · ${ageLabel(ageDays(o.dispatchDate))}` : ""}`),
    ...data.returns.latest.map((r) => `Return · ${r.serial || "-"}${r.reason ? ` · ${r.reason}` : ""}`),
  ];
  const dur = Math.max(25, phrases.length * 6);
  const tabBtn = (id, label, n, Icon) => (
    <button type="button" onClick={() => setTab(id)} disabled={!n}
      className={`flex items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-bold transition disabled:opacity-40 ${active === id ? "bg-red-600 text-white shadow-sm" : "text-slate-600 hover:bg-slate-100"}`}>
      <Icon size={13} /> {label}
      <span className={`rounded-full px-1.5 text-[10px] ${active === id ? "bg-white/25" : "bg-slate-200 text-slate-600"}`}>{n}</span>
    </button>
  );

  return (
    <>
      <style>{CSS}</style>

      {/* 1. the strip */}
      <div role="alert" className="flex items-stretch overflow-hidden rounded-xl border border-red-200 bg-red-50">
        <button type="button" onClick={() => openList()} className="flex shrink-0 items-center gap-2 bg-red-600 px-3 py-1.5 text-xs font-black text-white hover:bg-red-700">
          <AlertTriangle size={14} />
          {data.rto.count > 0 && <span>{data.rto.count} RTO</span>}
          {data.returns.count > 0 && <span>{data.returns.count} Return{data.returns.count === 1 ? "" : "s"}</span>}
        </button>
        <button type="button" onClick={() => openList()} title="Click to see the list" className="rto-marquee min-w-0 flex-1 cursor-pointer overflow-hidden py-1.5 text-left">
          <span className="rto-marquee-track" style={{ "--rto-dur": `${dur}s` }}>
            {[0, 1].map((k) => (
              <span key={k} className="flex shrink-0 items-center" aria-hidden={k === 1}>
                {phrases.map((p, i) => <span key={i} className="whitespace-nowrap px-5 text-xs font-semibold text-red-800">{p}<span className="ml-5 text-red-300">&bull;</span></span>)}
              </span>
            ))}
          </span>
        </button>
      </div>

      {/* 3. a new one arrived while logged in. Portals to <body>: inside the dashboard the page's own transforms/scroll area would cut the layer to part of the window */}
      {toast && !open && createPortal(
        <div role="status" style={{ animation: "rtoToastIn .25s ease-out" }} className="fixed bottom-5 right-5 z-[60] flex w-80 items-start gap-3 rounded-2xl border border-slate-200 border-l-4 border-l-red-500 bg-white p-4 shadow-2xl">
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-red-50 text-red-600"><AlertTriangle size={16} /></span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-bold text-slate-800">{toast.text}</p>
            <button type="button" onClick={() => openList(toast.tab)} className="mt-1.5 flex items-center gap-1 text-xs font-bold text-red-600 hover:underline">View <ArrowRight size={12} /></button>
          </div>
          <button type="button" aria-label="Close" onClick={() => setToast(null)} className="rounded-md p-1 text-slate-400 hover:bg-slate-100"><X size={14} /></button>
        </div>,
        document.body
      )}

      {/* 2. the popup */}
      {open && createPortal(
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/40 p-4" onClick={() => setOpen(false)}>
          <div role="dialog" aria-modal="true" className="flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border-l-4 border-l-red-500 bg-white shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
              <div className="flex items-center gap-3">
                <span className="grid h-10 w-10 place-items-center rounded-xl bg-red-50 text-red-600"><AlertTriangle size={20} /></span>
                <div>
                  <h3 className="text-base font-black text-slate-800">Needs attention</h3>
                  <p className="text-xs text-slate-500">{active === "rto" ? "The courier sent these back. Record the return so the stock is not lost." : "Returns booked in the last 7 days."}</p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <div className="flex items-center gap-1 rounded-xl bg-slate-50 p-1">
                  {tabBtn("rto", "RTO", data.rto.count, PackageX)}
                  {tabBtn("returns", "Returns", data.returns.count, RotateCcw)}
                </div>
                <button type="button" aria-label="Close" onClick={() => setOpen(false)} className="rounded-lg p-2 text-slate-400 hover:bg-slate-100"><X size={18} /></button>
              </div>
            </div>

            <ul className="min-h-0 flex-1 divide-y divide-slate-100 overflow-y-auto border-t border-slate-100">
              {active === "rto" && list.map((o) => {
                const n = ageDays(o.dispatchDate);
                const sameName = !o.customer || String(o.customer).trim() === String(o.orderid || "").trim();
                return (
                  <Row key={o.guid} tone={ageTone(n)} age={ageLabel(n)} title={o.orderid || "-"}
                    sub={[sameName ? null : o.customer, o.platform, o.dispatchDate ? `sent ${dayText(o.dispatchDate)}` : null].filter(Boolean).join(" · ")}
                    side={<div className="hidden text-right sm:block"><p className="text-xs font-bold text-slate-700">{o.courierPartner || "-"}</p><p className="font-mono text-[11px] text-slate-400">{o.trackingId || ""}</p></div>}>
                    <button type="button" onClick={() => { setOpen(false); onNavigate("returns", ""); }} className="flex items-center gap-1 rounded-lg bg-red-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-red-700">Record return <ArrowRight size={12} /></button>
                    <button type="button" title="Mark as seen (hides it from here, it stays in Dispatch > RTO)" onClick={() => markSeen({ guids: [o.guid] })} className="rounded-lg border border-slate-200 p-1.5 text-slate-400 hover:border-emerald-300 hover:bg-emerald-50 hover:text-emerald-600"><Check size={15} /></button>
                  </Row>
                );
              })}
              {active === "returns" && list.map((r) => (
                <Row key={r.guid} tone="bg-slate-100 text-slate-600" age={ageLabel(ageDays(r.returnDate))} title={r.serial || "-"} sub={r.customer || "-"}
                  side={<p className="hidden max-w-[200px] truncate text-xs font-semibold text-slate-600 sm:block">{r.reason || ""}</p>}>
                  <button type="button" onClick={() => { setOpen(false); onNavigate("returns", ""); }} className="flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50">Open <ArrowRight size={12} /></button>
                </Row>
              ))}
            </ul>

            <div className="flex items-center justify-between border-t border-slate-100 bg-slate-50/60 px-5 py-3">
              {active === "rto" ? <button type="button" onClick={() => markSeen({ all: true })} className="flex items-center gap-1 text-xs font-bold text-slate-500 hover:text-emerald-600"><CheckCheck size={14} /> Mark all seen</button> : <span />}
              <button type="button" onClick={() => { setOpen(false); onNavigate(active === "rto" ? "dispatch" : "returns", active === "rto" ? "day=all&tab=rto" : ""); }} className="flex items-center gap-1 text-xs font-bold text-red-600 hover:underline">{active === "rto" ? "Open Dispatch" : "Open Returns"} <ArrowRight size={12} /></button>
            </div>
          </div>
        </div>,
        document.body
      )}
    </>
  );
}
