"use client";
import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { History, Loader2, Search, RefreshCw, ChevronRight, Check } from "lucide-react";
import Swal from "sweetalert2";
import { orderTimelineService } from "@/lib/services/orderTimelineService";
import { statusCls } from "./OrderTimelineDetail";
import Pagination from "@/components/common/Pagination";
import { canDeleteOrders, deleteEcomOrder, DeleteButton } from "@/components/ecommerce/softDelete";

const errMsg = (err, fallback) => err?.response?.data?.message || err?.message || fallback;
const money = (v) => (v ? `₹${Number(v).toLocaleString("en-IN", { maximumFractionDigits: 2 })}` : "-");
const fmtDate = (v) => (v ? new Date(v).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "-");
const STORE_KEY = "orderTimelineFilters";

// Filters are remembered for the tab, so coming back from an order lands on the same list.
const readFilters = () => {
  try { return JSON.parse(sessionStorage.getItem(STORE_KEY)) || {}; } catch { return {}; }
};

// Where an order is in its life: one dot per stage (done = green tick, the stage it is waiting at = amber and
// pulsing, later stages = grey), joined by a line that fills in. Under it: where it is stuck and for how long.
export const STRIP_CSS = `
@keyframes opsFill { from { transform: scaleX(0); } to { transform: scaleX(1); } }
@keyframes opsPop { 0% { transform: scale(0); } 70% { transform: scale(1.2); } 100% { transform: scale(1); } }
@keyframes opsPulse { 0% { box-shadow: 0 0 0 0 rgba(245,158,11,.55); } 100% { box-shadow: 0 0 0 8px rgba(245,158,11,0); } }
.ops-line { transform-origin: left; animation: opsFill .45s ease-out both; }
.ops-dot { animation: opsPop .4s cubic-bezier(.34,1.56,.64,1) both; }
.ops-now { animation: opsPop .4s cubic-bezier(.34,1.56,.64,1) both, opsPulse 1.8s ease-out .6s infinite; }
@media (prefers-reduced-motion: reduce) { .ops-line, .ops-dot, .ops-now { animation: none !important; } }`;

const STRIP_TONE = {
  stuck: { text: "text-amber-700", dot: "bg-amber-400 border-amber-400", line: "bg-emerald-400" },
  hold: { text: "text-violet-700", dot: "bg-violet-400 border-violet-400", line: "bg-emerald-400" },
  done: { text: "text-emerald-700", dot: "bg-emerald-500 border-emerald-500", line: "bg-emerald-400" },
  cancelled: { text: "text-red-600", dot: "bg-red-400 border-red-400", line: "bg-red-300" },
};

export function ProgressStrip({ progress }) {
  if (!progress) return <span className="text-slate-300">-</span>;
  const tone = STRIP_TONE[progress.state] || STRIP_TONE.stuck;
  const firstUndone = progress.stages.findIndex((s) => !s.done);
  const title = progress.stages.map((s) => `${s.done ? "✓" : "○"} ${s.label}`).join("\n") + (progress.hold ? `\nOn hold: ${progress.hold}` : "");
  const label = progress.state === "stuck" ? `Stuck at ${progress.label}${progress.days > 0 ? ` · ${progress.days} day${progress.days === 1 ? "" : "s"}` : ""}`
    : progress.state === "hold" ? `${progress.label}${progress.days > 0 ? ` · ${progress.days}d` : ""}`
    : progress.label;
  return (
    <div title={title} className="min-w-[8.5rem]">
      <div className="flex items-center">
        {progress.stages.map((st, n) => {
          const now = progress.state !== "done" && progress.state !== "cancelled" && n === firstUndone;
          const failed = progress.state === "cancelled" && !st.done && n === firstUndone;
          return (
            <React.Fragment key={st.key}>
              {n > 0 && (
                <span className="relative w-3 h-0.5 bg-slate-200 mx-px overflow-hidden rounded">
                  {st.done && <span className={`ops-line absolute inset-0 ${tone.line}`} style={{ animationDelay: `${n * 70}ms` }} />}
                </span>
              )}
              <span
                className={`${now ? "ops-now" : "ops-dot"} inline-flex items-center justify-center w-3.5 h-3.5 rounded-full border ${st.done ? "bg-emerald-500 border-emerald-500" : now || failed ? tone.dot : "bg-white border-slate-300"}`}
                style={{ animationDelay: `${n * 70}ms` }}
              >
                {st.done && <Check size={9} className="text-white" strokeWidth={3} />}
              </span>
            </React.Fragment>
          );
        })}
      </div>
      <div className={`mt-1 text-[11px] font-semibold leading-tight ${tone.text}`}>{label}</div>
    </div>
  );
}

// Every order of every platform. Clicking an order opens its own timeline page.
export default function OrderTimelinePage() {
  const router = useRouter();
  const canDeleteEcomOrders = canDeleteOrders();
  const [ready, setReady] = useState(false);
  const [q, setQ] = useState("");
  const [platform, setPlatform] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [list, setList] = useState({ data: [], pages: 1, total: 0, platforms: [], grandTotal: 0 });
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const t = setTimeout(() => {
      const f = readFilters();
      setQ(f.q || ""); setPlatform(f.platform || ""); setPage(f.page || 1); setPageSize(f.pageSize || 25);
      setReady(true);
    }, 0);
    return () => clearTimeout(t);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setList(await orderTimelineService.list({ q, platform, page, pageSize }));
    } catch (err) {
      Swal.fire("Error", errMsg(err, "Failed to load orders"), "error");
    } finally {
      setLoading(false);
    }
  }, [q, platform, page, pageSize]);

  useEffect(() => {
    if (!ready) return undefined;
    try { sessionStorage.setItem(STORE_KEY, JSON.stringify({ q, platform, page, pageSize })); } catch { /* storage can be blocked; the list still works */ }
    const t = setTimeout(load, 250);
    return () => clearTimeout(t);
  }, [ready, load, q, platform, page, pageSize]);

  const href = (o) => `/orderTimeline/${o.source}/${o.guid}`;

  return (
    <div className="p-4 md:p-6 space-y-4">
      <style>{STRIP_CSS}</style>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-indigo-100 flex items-center justify-center"><History size={20} className="text-indigo-600" /></div>
          <div>
            <h1 className="text-2xl font-extrabold tracking-tight text-slate-800">Order Timeline</h1>
            <p className="text-xs text-slate-500">Every order of every platform. Open an order to see each step with date, time and who did it.</p>
          </div>
        </div>
        <button onClick={load} title="Refresh" className="p-2 rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50"><RefreshCw size={16} /></button>
      </div>

      <div className="relative w-full sm:w-96">
        <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
        <input value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} placeholder="Search Order ID, customer, invoice, tracking / AWB"
          className="w-full pl-8 pr-3 py-2 text-sm border border-slate-300 rounded-lg outline-none focus:ring-2 focus:ring-indigo-500" />
      </div>

      <div className="flex flex-wrap gap-1.5">
        <button onClick={() => { setPlatform(""); setPage(1); }} className={`px-3 py-1.5 text-xs font-semibold rounded-lg border ${platform === "" ? "bg-indigo-600 text-white border-indigo-600" : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50"}`}>
          All ({list.grandTotal})
        </button>
        {list.platforms.map((p) => (
          <button key={p.platform || "none"} onClick={() => { setPlatform(p.platform || ""); setPage(1); }}
            className={`px-3 py-1.5 text-xs font-semibold rounded-lg border ${platform === p.platform ? "bg-indigo-600 text-white border-indigo-600" : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50"}`}>
            {p.platform || "No platform"} ({p.n})
          </button>
        ))}
      </div>

      <div className="border border-slate-200 rounded-2xl overflow-hidden bg-white shadow-sm">
        <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-xs text-slate-500 uppercase">
            <tr>
              <th className="py-2.5 px-3 text-xs font-bold text-slate-500 uppercase tracking-wider text-center w-14">#</th>
              <th className="text-left px-3 py-2.5">Order</th>
              <th className="text-left px-3 py-2.5">Platform</th>
              <th className="text-left px-3 py-2.5">Customer</th>
              <th className="text-left px-3 py-2.5">Status</th>
              <th className="text-left px-3 py-2.5">Progress / stuck at</th>
              <th className="text-left px-3 py-2.5">Order date</th>
              <th className="text-right px-3 py-2.5">Amount</th>
              <th className="w-8" />
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={9} className="px-3 py-12 text-center text-slate-400"><Loader2 className="inline animate-spin" size={18} /></td></tr>
            ) : list.data.length === 0 ? (
              <tr><td colSpan={9} className="px-3 py-12 text-center text-slate-400">No orders found.</td></tr>
            ) : list.data.map((o, idx) => (
              <tr key={`${o.source}-${o.guid}`} onClick={() => router.push(href(o))} className="border-t border-slate-100 hover:bg-indigo-50/50 cursor-pointer group">
                <td className="px-3 py-2.5 text-xs font-semibold text-slate-400 text-center">{(page - 1) * pageSize + idx + 1}</td>
                <td className="px-3 py-2.5 font-mono text-xs font-semibold text-slate-700">
                  <Link href={href(o)} onClick={(e) => e.stopPropagation()} className="hover:text-indigo-600">{o.orderRef || "Order ID missing"}</Link>
                  {o.tracking && <div className="font-normal text-slate-400">{o.tracking}</div>}
                </td>
                <td className="px-3 py-2.5 text-xs text-slate-600">{o.platform || "-"}</td>
                <td className="px-3 py-2.5 text-xs text-slate-600 max-w-[16rem] truncate" title={o.customer || ""}>{o.customer || ""}</td>
                <td className="px-3 py-2.5">
                  <span className={`text-[11px] font-semibold border rounded-full px-2 py-0.5 whitespace-nowrap ${statusCls(o.cancelled ? "Order Cancelled" : o.status)}`}>{o.cancelled ? "Order Cancelled" : o.status}</span>
                </td>
                <td className="px-3 py-2.5"><ProgressStrip progress={o.progress} /></td>
                <td className="px-3 py-2.5 text-xs text-slate-500 whitespace-nowrap">{fmtDate(o.refDate)}</td>
                <td className="px-3 py-2.5 text-right text-xs text-slate-600 whitespace-nowrap">{money(o.amount)}</td>
                <td className="pr-3 text-slate-300 group-hover:text-indigo-500 whitespace-nowrap">
                  <div className="flex items-center justify-end gap-1">
                    {o.source === "ecom" && canDeleteEcomOrders && (
                      <DeleteButton size={14} title="Delete order" onClick={async () => { if (await deleteEcomOrder({ guid: o.guid, orderId: o.orderRef, isStocked: o.status === "Stocked out" })) load(); }} />
                    )}
                    <ChevronRight size={16} />
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
        <Pagination currentPage={page} pageSize={pageSize} totalRecords={list.total} onPageChange={setPage} onPageSizeChange={(n) => { setPageSize(n); setPage(1); }} />
      </div>
    </div>
  );
}
