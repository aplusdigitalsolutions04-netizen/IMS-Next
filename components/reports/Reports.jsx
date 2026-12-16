"use client";
import React, { useState, useEffect, useMemo, useRef } from "react";
import { printerService } from "@/lib/services/api";
import { useToast } from "@/lib/client/ToastContext";
import {
  Download, TrendingUp, FileText, Printer, Layers, AlertTriangle, CheckCircle, Edit2, Save, X,
  ChevronLeft, ChevronRight, ChevronDown, Truck, RefreshCw, ArrowDownRight, ArrowUpRight,
  Search, Check, BarChart3, Wallet, SlidersHorizontal, Bookmark, Trash2, FileSpreadsheet, TrendingDown, Presentation,
} from "lucide-react";
import { format, startOfDay, endOfDay, startOfWeek, endOfWeek, startOfYear, endOfYear, subDays, subWeeks, subYears, differenceInCalendarDays } from "date-fns";
import AnalysisTab, { buildAnalytics } from "./ReportAnalysis";
import ShopifyReport from "@/components/shopify/ShopifyReport";
import CourierReport from "./CourierReport";
import { exportReportPpt } from "./exportReportPpt";
import { getStoredUser } from "@/lib/client/auth";
import api from "@/lib/client/apiClient";
import { platformsService } from "@/lib/services/platformsService";
import { useCompany } from "@/lib/client/CompanyContext";

const inr = (n) => `₹${(Number(n) || 0).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;

function formatCsvNumber(val) {
  const num = Number(val);
  return isNaN(num) ? 0 : Math.round(num * 100) / 100;
}

const VIEWS_KEY = "ims_report_views";

// Date range for the chosen preset, and the equally long range right before it (for "vs previous period").
function getRange(range, applied) {
  const now = new Date();
  if (range === "today") return { start: startOfDay(now), end: endOfDay(now) };
  if (range === "week") return { start: startOfWeek(now, { weekStartsOn: 1 }), end: endOfWeek(now, { weekStartsOn: 1 }) };
  if (range === "year") return { start: startOfYear(now), end: endOfYear(now) };
  if (range === "custom" && applied) return { start: new Date(applied.start), end: new Date(applied.end) };
  return { start: new Date("2000-01-01"), end: new Date("2100-12-31") };
}
function getPrevRange(range, applied) {
  const cur = getRange(range, applied);
  if (range === "today") return { start: subDays(cur.start, 1), end: subDays(cur.end, 1) };
  if (range === "week") return { start: subWeeks(cur.start, 1), end: subWeeks(cur.end, 1) };
  if (range === "year") return { start: subYears(cur.start, 1), end: subYears(cur.end, 1) };
  if (range === "custom" && applied) {
    const days = differenceInCalendarDays(cur.end, cur.start) + 1;
    return { start: subDays(cur.start, days), end: subDays(cur.end, days) };
  }
  return null;
}
const ymd = (d) => format(d, "yyyy-MM-dd");

const pctChange = (cur, old) => (old ? ((cur - old) / Math.abs(old)) * 100 : null);
// costIsBad: for freight / commission / loss a rise is the bad direction.
function ChangeBadge({ cur, old, costIsBad = false }) {
  const pc = pctChange(cur, old);
  if (pc === null) return <span className="text-slate-400">-</span>;
  const up = pc >= 0;
  const good = costIsBad ? !up : up;
  return <span className={`font-bold ${good ? "text-emerald-600" : "text-red-600"}`}>{up ? "▲" : "▼"} {Math.abs(pc).toFixed(1)}%</span>;
}

// Rows of the "vs previous period" table (numbers kept raw in curN/oldN for charts and the PPT).
function makeCompare(summary, prevSummary, label) {
  const money = (n) => `₹${Math.round(n).toLocaleString("en-IN")}`;
  const m = (name, cur, old, fmt, costIsBad) => ({ name, cur: fmt(cur), old: fmt(old), curN: cur, oldN: old, chg: <ChangeBadge cur={cur} old={old} costIsBad={costIsBad} /> });
  return {
    label: `Previous: ${label}`,
    rows: [
      m("Revenue", summary.revenue, prevSummary.revenue, money, false),
      m("Net profit", summary.netProfit, prevSummary.netProfit, money, false),
      m("Items sold", summary.deliveredCount, prevSummary.deliveredCount, (n) => String(n), false),
      m("Freight", summary.freight, prevSummary.freight, money, true),
      m("Commission", summary.commission, prevSummary.commission, money, true),
      m("Loss (damage & RTO)", summary.damageLoss, prevSummary.damageLoss, money, true),
    ],
  };
}

// "PPT" button: this view only, or (Admin, several companies) one deck with all companies together + each company alone.
function PptMenu({ onExport, canAll, busy }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);
  const go = (mode) => { setOpen(false); onExport(mode); };
  return (
    <div className="relative" ref={ref}>
      <button type="button" disabled={busy} onClick={() => setOpen((v) => !v)} className="flex items-center gap-2 bg-white border border-orange-200 text-orange-700 px-3.5 h-9 rounded-lg text-xs font-bold hover:bg-orange-50 transition disabled:opacity-60">
        <Presentation size={14} className={busy ? "animate-pulse" : ""} /> {busy ? "Preparing..." : "PPT"}
      </button>
      {open && (
        <div className="absolute right-0 top-full mt-1.5 z-50 w-72 bg-white border border-slate-200 rounded-xl shadow-xl p-1.5">
          <button type="button" onClick={() => go("view")} className="w-full text-left px-3 py-2 rounded-lg hover:bg-slate-50">
            <p className="text-xs font-bold text-slate-700">This view</p>
            <p className="text-[11px] text-slate-400">The company and filters you are looking at now</p>
          </button>
          {canAll && (
            <button type="button" onClick={() => go("full")} className="w-full text-left px-3 py-2 rounded-lg hover:bg-slate-50">
              <p className="text-xs font-bold text-slate-700">All companies + each company</p>
              <p className="text-[11px] text-slate-400">One file: combined first, then every company on its own slides</p>
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function sumTotals(rows) {
  return rows.reduce((a, r) => {
    if (r.isStockIn) { a.landing += r.landing; return a; }
    a.landing += r.landing; a.selling += r.selling; a.refund += r.refundAmount || 0; a.commission += r.commission;
    a.packing += r.packing; a.freight += r.freight; a.repair += r.repairCost || 0; a.net += r.netProfit; return a;
  }, { landing: 0, selling: 0, refund: 0, commission: 0, packing: 0, freight: 0, repair: 0, net: 0 });
}

// Saved filter sets ("views") live in this browser only.
function ViewsMenu({ views, onSave, onApply, onDelete }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);
  return (
    <div className="relative" ref={ref}>
      <button type="button" onClick={() => setOpen((v) => !v)} className="flex items-center gap-2 bg-white border border-slate-200 text-slate-700 px-3.5 h-9 rounded-lg text-xs font-bold hover:bg-slate-50 transition">
        <Bookmark size={14} /> Views
      </button>
      {open && (
        <div className="absolute right-0 top-full mt-1.5 z-50 w-64 bg-white border border-slate-200 rounded-xl shadow-xl p-2">
          <div className="flex gap-1.5 mb-2">
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Name this view..." className="flex-1 min-w-0 px-2 py-1.5 text-xs border border-slate-200 rounded-lg outline-none focus:ring-2 focus:ring-indigo-500/20" />
            <button type="button" disabled={!name.trim()} onClick={() => { onSave(name.trim()); setName(""); }} className="px-2.5 rounded-lg bg-indigo-600 text-white text-xs font-bold disabled:opacity-40">Save</button>
          </div>
          <p className="px-1 pb-1 text-[10px] text-slate-400">Saves the current filters, range and view.</p>
          <div className="max-h-56 overflow-y-auto">
            {views.length === 0 && <p className="text-xs text-slate-400 text-center py-3">No saved views yet</p>}
            {views.map((v) => (
              <div key={v.name} className="flex items-center gap-1 rounded-md hover:bg-slate-50">
                <button type="button" onClick={() => { onApply(v); setOpen(false); }} className="flex-1 text-left px-2 py-1.5 text-xs font-semibold text-slate-700 truncate">{v.name}</button>
                <button type="button" onClick={() => onDelete(v.name)} className="p-1.5 text-slate-300 hover:text-red-500" title="Delete"><Trash2 size={12} /></button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

const DATE_OPTIONS = [
  { id: "all", label: "All time" },
  { id: "today", label: "Today" },
  { id: "week", label: "This week" },
  { id: "year", label: "This year" },
  { id: "custom", label: "Custom range" },
];

// ---------------------------------------------------------------------------------------------------------------------
// Compact multi-select: one small button that opens a searchable checklist (keeps the filter bar to a single row).
// ---------------------------------------------------------------------------------------------------------------------
function MultiSelect({ label, icon: Icon, options, selected, onChange, emptyText = "Nothing to pick yet" }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const ref = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  const shown = query ? options.filter((o) => o.toLowerCase().includes(query.toLowerCase())) : options;
  const toggle = (o) => onChange(selected.includes(o) ? selected.filter((x) => x !== o) : [...selected, o]);
  const active = selected.length > 0;

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={`flex items-center gap-1.5 h-9 px-3 rounded-lg border text-xs font-bold transition ${active ? "bg-indigo-50 border-indigo-300 text-indigo-700" : "bg-white border-slate-200 text-slate-600 hover:bg-slate-50"}`}
      >
        {Icon && <Icon size={14} />}
        {label}
        {active && <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-indigo-600 text-white text-[10px] flex items-center justify-center">{selected.length}</span>}
        <ChevronDown size={13} className={`transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <div className="absolute left-0 top-full mt-1.5 z-50 w-64 bg-white border border-slate-200 rounded-xl shadow-xl p-2">
          {options.length > 7 && (
            <div className="relative mb-2">
              <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={`Search ${label.toLowerCase()}...`}
                className="w-full pl-8 pr-2 py-1.5 text-xs border border-slate-200 rounded-lg outline-none focus:ring-2 focus:ring-indigo-500/20"
              />
            </div>
          )}
          <div className="flex items-center justify-between px-1 pb-1.5 text-[11px] font-bold">
            <button type="button" className="text-indigo-600 hover:underline" onClick={() => onChange(Array.from(new Set([...selected, ...shown])))}>Select all</button>
            <button type="button" className="text-slate-400 hover:text-red-500" onClick={() => onChange([])}>Clear</button>
          </div>
          <div className="max-h-60 overflow-y-auto space-y-0.5">
            {shown.length === 0 && <p className="text-xs text-slate-400 text-center py-3">{emptyText}</p>}
            {shown.map((o) => {
              const on = selected.includes(o);
              return (
                <button key={o} type="button" onClick={() => toggle(o)} className="w-full flex items-center gap-2 px-2 py-1.5 rounded-md text-xs text-left text-slate-700 hover:bg-slate-50">
                  <span className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${on ? "bg-indigo-600 border-indigo-600 text-white" : "border-slate-300"}`}>
                    {on && <Check size={11} />}
                  </span>
                  <span className="truncate">{o}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

function SelectBox({ value, onChange, children, active }) {
  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className={`h-9 px-2.5 rounded-lg border text-xs font-bold outline-none cursor-pointer transition ${active ? "bg-indigo-50 border-indigo-300 text-indigo-700" : "bg-white border-slate-200 text-slate-600 hover:bg-slate-50"}`}
    >
      {children}
    </select>
  );
}

function StatCard({ icon: Icon, tone, title, value, valueClass = "text-slate-800", lines }) {
  const tones = {
    blue: "bg-blue-50 text-blue-600", amber: "bg-amber-50 text-amber-600", emerald: "bg-emerald-50 text-emerald-600",
    indigo: "bg-indigo-50 text-indigo-600", red: "bg-red-50 text-red-600", slate: "bg-slate-100 text-slate-600",
  };
  return (
    <div className="bg-white rounded-xl border border-slate-200 shadow-sm px-3 py-2 flex flex-col">
      <div className="flex items-center gap-2">
        <span className={`w-6 h-6 rounded-md flex items-center justify-center ${tones[tone]}`}><Icon size={13} /></span>
        <p className="text-[10px] font-bold text-slate-500 uppercase tracking-wide leading-tight">{title}</p>
      </div>
      <p className={`text-base font-extrabold mt-1 tabular-nums ${valueClass}`}>{value}</p>
      {lines.length > 0 && <div className="mt-1 pt-1 border-t border-slate-100 grid text-[10px] text-slate-500">
        {lines.map(([k, v]) => (
          <div key={k} className="flex justify-between gap-2"><span>{k}</span><span className="font-bold text-slate-700 tabular-nums">{v}</span></div>
        ))}
      </div>}
    </div>
  );
}

const statusBadge = (isStockIn, s) => {
  if (isStockIn) return "bg-blue-50 text-blue-700";
  if (s === "delivered" || s === "completed") return "bg-emerald-50 text-emerald-700";
  if (s === "in transit" || s === "dispatched" || s === "out for delivery") return "bg-indigo-50 text-indigo-700";
  if (s === "cancelled" || s === "rto" || s === "order cancelled" || s === "returned") return "bg-red-50 text-red-700";
  return "bg-amber-50 text-amber-700";
};

// Display status of a raw row (logistics status wins; "Billed" family is shown as Packing in Process).
const displayStatusOf = (t) => {
  const log = String(t.logisticsStatus || t.LogisticsStatus || "").trim();
  const ord = String(t.status || t.Status || t.orderStatus || "Pending").trim();
  const d = log !== "" ? log : ord;
  const l = d.toLowerCase();
  return l === "billed" || l === "send for billing" || l === "billing" ? "Packing in Process" : d;
};

const orderKeyOf = (t) => t.orderGuid || t.guid || t._id || t.id;

function buildReport(reportData, { returns, view, categoryFilter, platformFilter, statusFilter, itemFilter, brandFilter, stockTypeFilter }) {
  const empty = { rows: [], summary: { stockValue: 0, bookingValue: 0, bookingCount: 0, revenue: 0, damageLoss: 0, netProfit: 0, deliveredCount: 0, freight: 0, packing: 0, commission: 0 }, totals: {} };
  if (!reportData?.transactions) return empty;

  let stockValue = 0;
  let bookingValue = 0, bookingCount = 0, revenue = 0, damageLoss = 0, netProfitTotal = 0, deliveredCount = 0;
  let freightTotal = 0, packingTotal = 0, commissionTotal = 0;

  const deliveredStatuses = ["delivered", "completed", "payment pending", "stock out"];
  const activeBookingStatuses = ["packing in process", "ready for pickup", "pickup scheduled", "in transit", "out for delivery"];
  const damageStatuses = ["damage", "damaged"];
  const hiddenStatuses = ["order confirmed", "pending", "order on hold", "order not confirmed"];

  const groups = {};
  const itemMode = view === "items";

  reportData.transactions.forEach((t) => {
    const rawLogisticsStatus = String(t.logisticsStatus || t.LogisticsStatus || "").trim();
    const rawOrderStatus = String(t.status || t.Status || t.orderStatus || "Pending").trim();
    const liveStatus = displayStatusOf(t);

    const status = rawOrderStatus.toLowerCase();
    const logStatus = rawLogisticsStatus.toLowerCase();

    const landing = Number(t.landingPrice || t.landing || t.LandingPrice || t.purchasePrice || t.costPrice || 0);
    const selling = Number(t.sellingPrice || t.selling || t.SellingPrice || t.price || 0);
    const commission = Number(t.commission || t.Commission || 0);
    // freightCharges is stored once per order; the API already splits it across the order's items so the sum is the true total.
    const freight = Number(t.freight || t.freightCharges || t.FreightCharges || 0);
    const packing = Number(t.packing || t.packagingCost || t.PackagingCost || 0);
    const qty = Number(t.qty) || 1;

    const resolvedInvoiceFile = t.invoiceFile || t.invoiceFilename || t.billFile || t.InvoiceFile || t.InvoiceFilename || null;
    const resolvedEwayBillFile = t.ewayBillFile || t.ewayBillFilename || t.EwayBillFile || t.EwayBillFilename || null;

    const platform = String(t.firmName || t.FirmName || "Other").trim();

    const isStockInFlow = status === "available" || status === "stock in";
    if (stockTypeFilter === "in" && !isStockInFlow) return;
    if (stockTypeFilter === "out" && isStockInFlow) return;

    if (categoryFilter.length && !categoryFilter.includes(t.category)) return;

    if (platformFilter.length && !platformFilter.includes(platform)) return;
    if (statusFilter.length && !statusFilter.includes(liveStatus)) return;
    if (itemFilter.length && !itemFilter.includes(t.itemName)) return;
    if (brandFilter.length && !brandFilter.includes(t.brandName)) return;

    if (isStockInFlow) {
      stockValue += landing;
    }

    const tId = t.guid || t._id || t.id;
    const orderReturns = returns.filter((r) => r.dispatchGuid && tId && String(r.dispatchGuid) === String(tId));
    let refundAmount = 0, repairCost = 0, damagedReturnCount = 0;
    orderReturns.forEach((r) => {
      refundAmount += Number(r.refundAmount) || 0;
      repairCost += Number(r.repairCost) || 0;
      if (r.condition === "Damaged") damagedReturnCount += 1;
    });

    const isCancelled = status === "order cancelled" || status === "cancelled" || logStatus === "cancelled";
    const isReturned = status === "returned" || status === "partially returned" || status === "rto" || logStatus === "rto" || logStatus === "returned";
    const hasLogistics = rawLogisticsStatus !== "";
    const isMarketplace = platform.toLowerCase() === "amazon" || platform.toLowerCase() === "flipkart";
    if (!isCancelled && !isReturned && hiddenStatuses.includes(status) && !hasLogistics && !isMarketplace) return;

    const customerIdentifier = t.customerName || t.customer;
    const dateStr = t.dispatchDate ? String(t.dispatchDate).split("T")[0] : "nodate";
    const baseKey = customerIdentifier ? `${platform}_${customerIdentifier}_${dateStr}` : tId;
    const key = itemMode ? `${baseKey}|${t.modelName || ""}` : baseKey;
    const oKey = orderKeyOf(t);
    const oCount = Number(t.orderItemCount) || 1;

    if (!groups[key]) {
      groups[key] = {
        ...t,
        rowKey: key, isBulk: false, itemCount: 1, qty, batchIds: [tId],
        selling, landing, commission, freight, packing, refundAmount,
        damagedLanding: damagedReturnCount * landing, repairCost, hasReturn: orderReturns.length > 0,
        status, liveDisplayStatus: liveStatus, logisticsStatus: logStatus,
        invoiceFile: resolvedInvoiceFile, ewayBillFile: resolvedEwayBillFile, platform,
        orderRefs: { [oKey]: { key: oKey, id: tId, itemCount: oCount, rowsShown: 1 } },
      };
    } else {
      const g = groups[key];
      g.isBulk = true;
      g.itemCount += 1;
      g.qty += qty;
      g.batchIds.push(tId);
      g.freight += freight;
      g.packing += packing;
      g.landing += landing;
      g.selling += selling;
      g.commission += commission;
      g.refundAmount += refundAmount;
      g.damagedLanding += damagedReturnCount * landing;
      g.repairCost += repairCost;
      if (orderReturns.length > 0) g.hasReturn = true;
      if (g.orderRefs[oKey]) g.orderRefs[oKey].rowsShown += 1;
      else g.orderRefs[oKey] = { key: oKey, id: tId, itemCount: oCount, rowsShown: 1 };
      if (rawLogisticsStatus !== "") g.liveDisplayStatus = liveStatus;
      if (resolvedInvoiceFile) g.invoiceFile = resolvedInvoiceFile;
      if (resolvedEwayBillFile) g.ewayBillFile = resolvedEwayBillFile;
    }
  });

  const batches = [];
  Object.values(groups).forEach((batch) => {
    const platform = batch.platform || "Other";
    const isRto = batch.status === "rto" || batch.logisticsStatus === "rto";
    const isStockInBatch = batch.status === "stock in" || batch.status === "available";
    batch.isStockIn = isStockInBatch;
    batch.flow = "none";
    batch.isPaymentPending = false;
    batch.actualSelling = 0;

    if (isRto) {
      batch.selling = 0;
      batch.landing = 0;
      batch.netProfit = -(batch.commission + batch.freight + batch.packing);
      damageLoss += Math.abs(batch.netProfit);
      netProfitTotal += batch.netProfit;
    } else if (isStockInBatch) {
      batch.netProfit = 0;
    } else {
      const actualSelling = batch.selling - (batch.refundAmount || 0);
    batch.actualSelling = actualSelling;
      batch.netProfit = actualSelling - batch.landing - batch.commission - batch.freight - batch.packing - (batch.repairCost || 0);

      if (damageStatuses.includes(batch.status) || damageStatuses.includes(batch.logisticsStatus) || batch.damagedLanding > 0 || (batch.repairCost || 0) > 0) {
        damageLoss += (batch.damagedLanding > 0 ? batch.damagedLanding : batch.landing) + (batch.repairCost || 0);
      }

      const isBypass = (platform.toLowerCase() === "amazon" || platform.toLowerCase() === "flipkart") && batch.status === "ready for pickup";
      const b = batch.status || "";
      const l = (batch.logisticsStatus || "").toLowerCase().trim();
      const d = (batch.liveDisplayStatus || "").toLowerCase().trim();
      const isDeliveredFlow = deliveredStatuses.includes(b) || deliveredStatuses.includes(l) || deliveredStatuses.includes(d);
      const isActiveFlow = activeBookingStatuses.includes(b) || activeBookingStatuses.includes(l) || activeBookingStatuses.includes(d);

      batch.isPaymentPending = [b, l, d].some((x) => x.includes("payment pending"));
      if (isActiveFlow) {
        batch.flow = "active";
        bookingValue += actualSelling;
        bookingCount += 1;
      } else if (isDeliveredFlow || batch.hasReturn || isBypass) {
        batch.flow = "delivered";
        revenue += actualSelling;
        netProfitTotal += batch.netProfit;
        deliveredCount += batch.qty;
      }
    }
    // Charges actually incurred: everything that is not stock-in and not a cancelled order.
    const cancelled = batch.status === "order cancelled" || batch.status === "cancelled" || batch.logisticsStatus === "cancelled";
    if (!isStockInBatch && !cancelled) {
      freightTotal += batch.freight;
      packingTotal += batch.packing;
      commissionTotal += batch.commission;
    }
    batches.push(batch);
  });

  let rows = batches;
  if (itemMode) {
    // Roll the per-(order, item) batches up into one line per item/model.
    const byItem = {};
    batches.forEach((b) => {
      const k = b.modelName || b.itemName || "—";
      if (!byItem[k]) {
        byItem[k] = { rowKey: `item_${k}`, isItemRow: true, modelName: k, itemName: b.itemName, brandName: b.brandName, category: b.category, orders: 0, qty: 0, sQty: 0, sRev: 0, sProfit: 0, landing: 0, selling: 0, refundAmount: 0, commission: 0, packing: 0, freight: 0, repairCost: 0, netProfit: 0, isStockIn: b.isStockIn, dispatchDate: b.dispatchDate };
      }
      const r = byItem[k];
      r.orders += 1; r.qty += b.qty; r.landing += b.landing; r.selling += b.selling; r.refundAmount += b.refundAmount || 0;
      r.commission += b.commission; r.packing += b.packing; r.freight += b.freight; r.repairCost += b.repairCost || 0; r.netProfit += b.netProfit;
      if (!b.isStockIn) r.isStockIn = false;
    if (b.flow === "delivered") { r.sQty += b.qty; r.sRev += b.actualSelling; r.sProfit += b.netProfit; }
      if (new Date(b.dispatchDate || 0) > new Date(r.dispatchDate || 0)) r.dispatchDate = b.dispatchDate;
    });
    rows = Object.values(byItem).sort((a, c) => c.selling - a.selling || c.qty - a.qty);
  } else {
    rows = [...batches].sort((a, c) => new Date(c.dispatchDate || 0) - new Date(a.dispatchDate || 0));
  }

  const ss = reportData.stockSummary;
  return {
    rows,
    summary: {
      stockValue: ss ? (categoryFilter.length ? categoryFilter.reduce((n, c) => n + (ss.byCategory?.[c] || 0), 0) : ss.total) : stockValue,
      bookingValue, bookingCount, revenue, damageLoss, netProfit: netProfitTotal, deliveredCount,
      freight: freightTotal, packing: packingTotal, commission: commissionTotal,
    },
  };
}

export default function Reports({ isAdmin, isAccountant, returns = [] }) {
  const toast = useToast();
  const { activeCompany, availableCompanies } = useCompany();
  // Always opens on the company you are working in. Admins can pick "All companies" or any other company right here
  // (null = follow the active company, so the top switcher still works as before).
  const [pickedScope, setPickedScope] = useState(null); // null | 'all' | company guid
  const canPickScope = !!isAdmin && (availableCompanies?.length || 0) > 1;
  const scopeValue = canPickScope && pickedScope ? pickedScope : (activeCompany?.guid || "");
  const allCompaniesView = scopeValue === "all";
  // What the API is asked for: undefined = the session's own company.
  const scopeParam = scopeValue === "all" ? "all" : (scopeValue && scopeValue !== activeCompany?.guid ? scopeValue : undefined);
  const otherCompanyView = scopeParam !== undefined;
  const scopeCompany = (availableCompanies || []).find((c) => c.guid === scopeValue);

  const [dateRange, setDateRange] = useState("all");
  const [customStart, setCustomStart] = useState("");
  const [customEnd, setCustomEnd] = useState("");
  const [appliedCustom, setAppliedCustom] = useState(null);
  const [reportData, setReportData] = useState({ transactions: [], stockSummary: null });
  const [loading, setLoading] = useState(true);
  const [refreshTick, setRefreshTick] = useState(0);

  const [view, setView] = useState("orders"); // 'orders' | 'items'
  const [tab, setTab] = useState("table"); // 'table' | 'analysis'
  const [onlyLoss, setOnlyLoss] = useState(false);
  const [prevData, setPrevData] = useState(null);
  const [aging, setAging] = useState(null);
  const [savedViews, setSavedViews] = useState(() => {
    try { return typeof window === "undefined" ? [] : JSON.parse(window.localStorage.getItem(VIEWS_KEY) || "[]"); } catch { return []; }
  });
  const prevRequestId = useRef(0);
  const [categoryFilter, setCategoryFilter] = useState([]);
  const [stockTypeFilter, setStockTypeFilter] = useState("all"); // 'all' | 'in' | 'out'
  const [platformFilter, setPlatformFilter] = useState([]);
  const [statusFilter, setStatusFilter] = useState([]);
  const [itemFilter, setItemFilter] = useState([]);
  const [brandFilter, setBrandFilter] = useState([]);
  const [masterPlatforms, setMasterPlatforms] = useState([]);

  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(20);

  
  // Commission is saved through the session's own company, so it is only editable there.
  const canEditCommission = (isAdmin || isAccountant) && !otherCompanyView;
  const [editingId, setEditingId] = useState(null);
  const [tempCommission, setTempCommission] = useState("");
  const requestId = useRef(0);

  // Platform Master (Settings > Selling Platforms) is the source of truth: exactly the active platforms, no hard-coded list.
  useEffect(() => {
    let alive = true;
    platformsService.getPlatforms().then((rows) => { if (alive) setMasterPlatforms(Array.isArray(rows) ? rows : []); });
    return () => { alive = false; };
  }, [activeCompany?.guid]);
  const platformOptions = useMemo(() => masterPlatforms.map((p) => p.name).filter(Boolean), [masterPlatforms]);

  // Load / reload. Runs when the range, the active company, the "All Companies" lens or the Refresh button changes.
  useEffect(() => {
    if (dateRange === "custom" && !appliedCustom) return undefined;
    const { start, end } = getRange(dateRange, appliedCustom);

    const id = ++requestId.current;
    // Plain local calendar dates (YYYY-MM-DD) — the backend treats them as IST calendar dates; a UTC ISO string shifts a day.
    printerService
      .getReports(ymd(start), ymd(end), scopeParam)
      .then((data) => {
        if (id !== requestId.current) return;
        const list = Array.isArray(data) ? data : (data?.transactions || []);
        setReportData({ transactions: list, stockSummary: data?.stockSummary || null });
      })
      .catch((error) => {
        if (id !== requestId.current) return;
        console.error("Failed to fetch reports", error);
        setReportData({ transactions: [], stockSummary: null });
      })
      .finally(() => { if (id === requestId.current) setLoading(false); });
    return undefined;
  }, [dateRange, appliedCustom, activeCompany?.guid, scopeParam, refreshTick]);

  // Previous period (for the comparison) and stock aging load beside the main report.
  useEffect(() => {
    const pr = getPrevRange(dateRange, appliedCustom);
    if (!pr) return undefined;
    const id = ++prevRequestId.current;
    printerService
      .getReports(ymd(pr.start), ymd(pr.end), scopeParam)
      .then((data) => {
        if (id !== prevRequestId.current) return;
        const list = Array.isArray(data) ? data : (data?.transactions || []);
        setPrevData({ transactions: list, stockSummary: null, forRange: dateRange, label: `${format(pr.start, "dd MMM yy")} – ${format(pr.end, "dd MMM yy")}` });
      })
      .catch(() => { if (id === prevRequestId.current) setPrevData(null); });
    return undefined;
  }, [dateRange, appliedCustom, activeCompany?.guid, scopeParam, refreshTick]);

  useEffect(() => {
    let alive = true;
    printerService.getStockAging(scopeParam)
      .then((d) => { if (alive) setAging(d); })
      .catch(() => { if (alive) setAging(null); });
    return () => { alive = false; };
  }, [activeCompany?.guid, scopeParam, refreshTick]);

  const reload = () => { setLoading(true); setRefreshTick((n) => n + 1); };
  const changeDateRange = (v) => { setDateRange(v); setLoading(v !== "custom" || !!appliedCustom); setCurrentPage(1); };
  const handleCustomSearch = (e) => {
    e.preventDefault();
    if (customStart && customEnd) { setLoading(true); setAppliedCustom({ start: customStart, end: customEnd }); setCurrentPage(1); }
  };
  // Every filter change goes through this so the table jumps back to page 1.
  const f = (setter) => (v) => { setter(v); setCurrentPage(1); };

  const filterCount = [platformFilter, statusFilter, itemFilter, brandFilter].reduce((n, a) => n + a.length, 0)
    + categoryFilter.length + (stockTypeFilter !== "all" ? 1 : 0) + (onlyLoss ? 1 : 0);
  const clearFilters = () => {
    setPlatformFilter([]); setStatusFilter([]); setItemFilter([]); setBrandFilter([]);
    setCategoryFilter([]); setStockTypeFilter("all"); setOnlyLoss(false); setCurrentPage(1);
  };

  // Option lists come from the loaded data so the pickers only offer values that exist in this report.
  const filterOptions = useMemo(() => {
    const ca = new Set(); const st = new Set(); const it = new Set(); const br = new Set();
    (reportData.transactions || []).forEach((t) => {
      st.add(displayStatusOf(t));
      if (t.category && (t.categoryGroup || t.itemName)) ca.add(t.category);
      if (t.itemName) it.add(t.itemName);
      if (t.brandName) br.add(t.brandName);
    });
    const sorted = (s) => Array.from(s).sort((a, b) => a.localeCompare(b));
    return { categories: sorted(ca), statuses: sorted(st), items: sorted(it), brands: sorted(br) };
  }, [reportData]);

  // ---- Commission: optimistic. Only the affected rows change in memory; nothing reloads, scroll + filters stay put. ----
  const startEditing = (b) => { setEditingId(b.rowKey); setTempCommission(Math.round(b.commission || 0)); };
  const cancelEditing = () => { setEditingId(null); setTempCommission(""); };

  const saveCommission = async (batch) => {
    const value = Number(tempCommission);
    if (tempCommission === "" || isNaN(value) || value < 0) { toast.error("Commission must be a valid positive number"); return; }
    const refs = Object.values(batch.orderRefs || {});
    if (!refs.length) { toast.error("Cannot update commission for this row"); return; }

    // commission is stored once per order. The row shows the sum of that order's per-item shares that are in view.
    const perOrder = value / refs.length;
    const newOrderCommission = {};
    refs.forEach((r) => { newOrderCommission[r.key] = perOrder * (r.itemCount / (r.rowsShown || 1)); });

    const previous = reportData;
    setReportData((prev) => ({
      ...prev,
      transactions: prev.transactions.map((t) => {
        const k = orderKeyOf(t);
        return newOrderCommission[k] !== undefined ? { ...t, commission: newOrderCommission[k] / (Number(t.orderItemCount) || 1) } : t;
      }),
    }));
    setEditingId(null);
    setTempCommission("");

    const outcomes = await Promise.allSettled(refs.map((r) => printerService.updateDispatch(r.id, { commission: newOrderCommission[r.key] })));
    const failed = outcomes.filter((o) => o.status === "rejected").length;
    if (failed === outcomes.length) {
      setReportData(previous);
      toast.error("Failed to update commission");
    } else if (failed > 0) {
      toast.warning(`Commission updated for ${outcomes.length - failed} of ${outcomes.length} orders. ${failed} failed.`);
      reload();
    } else {
      toast.success("Commission updated");
    }
  };

  // ---- Report maths ----
  const filterCfg = { returns, categoryFilter, platformFilter, statusFilter, itemFilter, brandFilter, stockTypeFilter };
  const ordersBuild = useMemo(
    () => buildReport(reportData, { ...filterCfg, view: "orders" }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [reportData, returns, categoryFilter, platformFilter, statusFilter, itemFilter, brandFilter, stockTypeFilter]
  );
  const itemsBuild = useMemo(
    () => buildReport(reportData, { ...filterCfg, view: "items" }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [reportData, returns, categoryFilter, platformFilter, statusFilter, itemFilter, brandFilter, stockTypeFilter]
  );
  const build = view === "items" ? itemsBuild : ordersBuild;
  const summary = build.summary;
  const rows = useMemo(
    () => (onlyLoss ? build.rows.filter((r) => !r.isStockIn && r.netProfit < 0 && (r.isItemRow || r.flow === "delivered")) : build.rows),
    [build, onlyLoss]
  );
  const totals = useMemo(() => sumTotals(rows), [rows]);

  // Same filters, previous period: only the headline numbers are needed.
  const prevSummary = useMemo(() => {
    if (dateRange === "all" || !prevData || prevData.forRange !== dateRange) return null;
    return buildReport(prevData, { ...filterCfg, view: "orders" }).summary;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prevData, dateRange, returns, categoryFilter, platformFilter, statusFilter, itemFilter, brandFilter, stockTypeFilter]);

  const analytics = useMemo(() => {
    const an = buildAnalytics(ordersBuild.rows, itemsBuild.rows);
    if (prevSummary) an.compare = makeCompare(summary, prevSummary, prevData.label);
    return an;
  }, [ordersBuild, itemsBuild, prevSummary, prevData, summary]);

  const itemMode = view === "items";
  const totalPages = Math.max(1, Math.ceil(rows.length / itemsPerPage));
  const page = Math.min(currentPage, totalPages);
  const indexOfFirst = (page - 1) * itemsPerPage;
  const indexOfLast = page * itemsPerPage;
  const pageRows = rows.slice(indexOfFirst, indexOfLast);
  const hideCommerce = stockTypeFilter === "in";
  const scopeLabel = allCompaniesView ? "All companies" : (scopeCompany?.name || activeCompany?.name || "Active company");

  const dateLabel = (d) => { try { return d ? format(new Date(d), "dd MMM yy") : "-"; } catch { return "-"; } };

  const buildExport = () => {
    if (!rows.length) { toast.warning("No data available to download"); return null; }
    const rangeLabel = dateRange === "custom" ? `${appliedCustom?.start || customStart} to ${appliedCustom?.end || customEnd}` : DATE_OPTIONS.find((o) => o.id === dateRange)?.label.toUpperCase();
    const head = [
      ["BUSINESS REPORT SUMMARY"],
      ["Company", scopeLabel],
      ["Generated Date", new Date().toLocaleString()],
      ["Report Range", rangeLabel],
      [],
      ["METRIC", "AMOUNT (INR)"],
      ["Available Stock", Math.round(summary.stockValue || 0)],
      ["Order Booking Count (Active)", summary.bookingCount],
      ["Total Revenue (Delivered)", Math.round(summary.revenue)],
      ["Freight Charges", Math.round(summary.freight)],
      ["Packing Charges", Math.round(summary.packing)],
      ["Commission", Math.round(summary.commission)],
      ["Net Profit (After RTO)", Math.round(summary.netProfit)],
      ["Total Loss (Damage & RTO)", Math.round(summary.damageLoss)],
      [],
    ];
    let header; let body;
    if (itemMode) {
      header = ["#", "Model", "Item", "Brand", "Orders", "Qty", "Landing", "Selling", "Refund", "Commission", "Packing", "Freight", "Repair Cost", "Net Profit"];
      body = rows.map((r, i) => [i + 1, r.modelName, r.itemName || "", r.brandName || "", r.orders, r.qty, formatCsvNumber(r.landing), formatCsvNumber(r.selling), formatCsvNumber(r.refundAmount), formatCsvNumber(r.commission), formatCsvNumber(r.packing), formatCsvNumber(r.freight), formatCsvNumber(r.repairCost), formatCsvNumber(r.netProfit)]);
    } else {
      header = ["#", "Date", "Order ID", "Platform", ...(allCompaniesView ? ["Company"] : []), "Category", "Status", "Model", "Invoice", "Landing", "Selling", "Refund", "Commission", "Packing", "Freight", "Repair Cost", "Net Profit"];
      body = rows.map((t, i) => {
        let d = "N/A";
        try { if (t.dispatchDate) d = format(new Date(t.dispatchDate), "yyyy-MM-dd"); } catch { d = "N/A"; }
        const model = t.isBulk ? `Multiple (${t.itemCount} items)` : `${t.modelName || "N/A"} (${t.serialValue || "N/A"})`;
        return [i + 1, d, t.customerName || t.customer || t.orderId || "N/A", t.platform, ...(allCompaniesView ? [t.companyLabel || ""] : []), t.category || "N/A", t.liveDisplayStatus || "N/A", model, t.invoiceFile ? "Available" : "-", formatCsvNumber(t.landing), formatCsvNumber(t.selling), formatCsvNumber(t.refundAmount), formatCsvNumber(t.commission), formatCsvNumber(t.packing), formatCsvNumber(t.freight), formatCsvNumber(t.repairCost), formatCsvNumber(t.netProfit)];
      });
    }
    return { head, header, body };
  };

  const saveFile = (blob, name) => {
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.setAttribute("download", name);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const downloadCSV = () => {
    const exp = buildExport();
    if (!exp) return;
    const esc = (val) => {
      if (val === null || val === undefined) return "";
      const str = String(val);
      return /[",\n]/.test(str) ? '"' + str.replace(/"/g, '""') + '"' : str;
    };
    const csv = [...exp.head, exp.header, ...exp.body].map((row) => row.map(esc).join(",")).join("\n");
    saveFile(new Blob([csv], { type: "text/csv;charset=utf-8;" }), `business_report_${view}_${dateRange}.csv`);
  };

  // Excel: one workbook with the table plus every analysis block, so it can be shared as a full report.
  const downloadXLSX = async () => {
    const exp = buildExport();
    if (!exp) return;
    const XLSX = await import("xlsx");
    const wb = XLSX.utils.book_new();
    const add = (name, aoa) => XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), name);
    add("Summary", exp.head);
    add(itemMode ? "Item-wise" : "Orders", [exp.header, ...exp.body, [], ["TOTAL", "", "", "", "", "", "", ...Object.values(totals).map((v) => Math.round(v))]]);
    add("Platform-wise", [["Platform", "Orders", "Revenue", "Commission", "Freight", "Profit"], ...analytics.platforms.map((p) => [p.name, p.orders, Math.round(p.revenue), Math.round(p.commission), Math.round(p.freight), Math.round(p.profit)])]);
    add("Month-wise", [["Month", "Orders", "Revenue", "Profit"], ...analytics.months.map((m) => [m.label, m.orders, Math.round(m.revenue), Math.round(m.profit)])]);
    add("Item profit", [["Item / model", "Brand", "Qty", "Revenue", "Profit"], ...itemsBuild.rows.filter((r) => r.sQty > 0).map((r) => [r.modelName, r.brandName || "", r.sQty, Math.round(r.sRev), Math.round(r.sProfit)])]);
    add("Courier freight", [["Courier", "Orders", "Freight", "Avg per order"], ...analytics.couriers.map((c) => [c.name, c.orders, Math.round(c.freight), Math.round(c.avg)])]);
    add("Payment pending", [["Bucket", "Orders", "Amount"], ...analytics.pending.buckets.map((b) => [b.label, b.count, Math.round(b.amount)])]);
    if (aging) add("Stock aging", [["Age", "Qty", "Value"], ...aging.buckets.map((b) => [b.label, b.qty, Math.round(b.value)])]);
    XLSX.writeFile(wb, `business_report_${view}_${dateRange}.xlsx`);
  };

  // ---- PowerPoint
  const [pptBusy, setPptBusy] = useState(false);
  const downloadPPT = async (mode) => {
    setPptBusy(true);
    try {
      const range = dateRange === "custom" ? `${appliedCustom?.start || customStart} to ${appliedCustom?.end || customEnd}` : DATE_OPTIONS.find((o) => o.id === dateRange)?.label;
      const filtersText = [
        platformFilter.length && `Platform: ${platformFilter.join(", ")}`, statusFilter.length && `Status: ${statusFilter.join(", ")}`,
        categoryFilter.length && `Category: ${categoryFilter.join(", ")}`, itemFilter.length && `Item: ${itemFilter.join(", ")}`,
        brandFilter.length && `Brand: ${brandFilter.join(", ")}`, stockTypeFilter !== "all" && `Stock ${stockTypeFilter}`, onlyLoss && "Loss only",
      ].filter(Boolean).join("  |  ");

      // fresh company list: the logo file names are read from the server, not from the copy kept in the browser session
      let comps = availableCompanies || [];
      try { const r = await api.get("/companies"); if (Array.isArray(r.data) && r.data.length) comps = r.data; } catch { /* keep the session copy */ }
      const byGuid = Object.fromEntries(comps.map((co) => [co.guid, co]));
      const activeFresh = byGuid[activeCompany?.guid] || activeCompany;

      let sections;
      if (mode === "full") {
        const toTx = (d) => ({ transactions: Array.isArray(d) ? d : (d?.transactions || []), stockSummary: d?.stockSummary || null });
        const { start, end } = getRange(dateRange, appliedCustom);
        const pr = getPrevRange(dateRange, appliedCustom);
        const buildSection = async (title, guid, company, isCombined) => {
          const [cur, prev, ag] = await Promise.all([
            printerService.getReports(ymd(start), ymd(end), guid),
            pr ? printerService.getReports(ymd(pr.start), ymd(pr.end), guid) : Promise.resolve(null),
            printerService.getStockAging(guid).catch(() => null),
          ]);
          const data = toTx(cur);
          const ob = buildReport(data, { ...filterCfg, view: "orders" });
          const ib = buildReport(data, { ...filterCfg, view: "items" });
          const prevSum = prev ? buildReport(toTx(prev), { ...filterCfg, view: "orders" }).summary : null;
          const an = buildAnalytics(ob.rows, ib.rows);
          if (prevSum) an.compare = makeCompare(ob.summary, prevSum, `${format(pr.start, "dd MMM yy")} – ${format(pr.end, "dd MMM yy")}`);
          return { title, company, isCombined, useLogo: true, summary: ob.summary, prevSummary: prevSum, analytics: an, aging: ag };
        };
        sections = await Promise.all([
          buildSection("All companies", "all", activeFresh, true),
          ...comps.filter((co) => (availableCompanies || []).some((a) => a.guid === co.guid)).map((co) => buildSection(co.name, co.guid, co, false)),
        ]);
      } else {
        sections = [{ title: scopeLabel, company: allCompaniesView ? activeFresh : (byGuid[scopeValue] || scopeCompany || activeFresh), isCombined: allCompaniesView, useLogo: true, summary, prevSummary, analytics, aging }];
      }
      const me = getStoredUser();
      await exportReportPpt({ preparedBy: me?.fullName || me?.username || "", sections, rangeLabel: range, filtersText, fileName: `business_report_${mode === "full" ? "all_companies_" : ""}${dateRange}.pptx` });
      toast.success("PPT downloaded");
    } catch (err) {
      console.error("PPT export failed", err);
      toast.error("Could not create the PPT: " + (err?.message || "unknown error"));
    } finally {
      setPptBusy(false);
    }
  };

  // ---- Saved views
  const persistViews = (list) => {
    setSavedViews(list);
    try { window.localStorage.setItem(VIEWS_KEY, JSON.stringify(list)); } catch { /* private mode: keep in memory only */ }
  };
  const saveView = (name) => persistViews([...savedViews.filter((v) => v.name !== name), { name, dateRange: dateRange === "custom" ? "all" : dateRange, view, platformFilter, statusFilter, categoryFilter, itemFilter, brandFilter, stockTypeFilter, onlyLoss }]);
  const applyView = (v) => {
    if (v.dateRange !== dateRange) changeDateRange(v.dateRange);
    setView(v.view); setPlatformFilter(v.platformFilter || []); setStatusFilter(v.statusFilter || []); setCategoryFilter(v.categoryFilter || []);
    setItemFilter(v.itemFilter || []); setBrandFilter(v.brandFilter || []); setStockTypeFilter(v.stockTypeFilter || "all"); setOnlyLoss(!!v.onlyLoss);
    setCurrentPage(1);
  };
  const deleteView = (name) => persistViews(savedViews.filter((v) => v.name !== name));

  const openFile = (name) => window.open(`${process.env.NEXT_PUBLIC_API_URL || ""}/uploads/${name}`, "_blank", "noopener,noreferrer");

  // Sticky header cell / sticky first columns. Header cells need an opaque background so rows scroll *under* them cleanly.
  const th = "sticky top-0 z-20 bg-slate-100 px-3 py-2.5 text-[11px] font-bold uppercase tracking-wide text-slate-500 whitespace-nowrap border-b border-slate-200";
  const num = "px-3 py-2.5 text-right tabular-nums whitespace-nowrap";
  const colSpan = itemMode ? 14 : (hideCommerce ? 9 : 16) + (allCompaniesView ? 1 : 0);

  return (
    <div className="space-y-4 pb-2 print:p-0 print:m-0">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 print:hidden">
        <div className="flex items-center gap-3">
          <span className="w-10 h-10 rounded-xl bg-indigo-600 text-white flex items-center justify-center shadow-sm"><BarChart3 size={20} /></span>
          <div>
            <h2 className="text-xl font-bold text-slate-800 leading-tight">Business Reports</h2>
            <p className="text-xs text-slate-500">
              Sales, stock, commission and profit &middot; <span className="font-bold text-indigo-600">{scopeLabel}</span>
            </p>
          </div>
        </div>
        <div className="flex gap-2">
          <button onClick={reload} disabled={loading} className="flex items-center gap-2 bg-white border border-slate-200 text-slate-700 px-3.5 h-9 rounded-lg text-xs font-bold hover:bg-slate-50 transition disabled:opacity-50">
            <RefreshCw size={14} className={loading ? "animate-spin" : ""} /> Refresh
          </button>
          <ViewsMenu views={savedViews} onSave={saveView} onApply={applyView} onDelete={deleteView} />
          <button onClick={downloadCSV} disabled={!rows.length} className="flex items-center gap-2 bg-white border border-slate-200 text-slate-700 px-3.5 h-9 rounded-lg text-xs font-bold hover:bg-slate-50 transition disabled:opacity-50">
            <Download size={14} /> CSV
          </button>
          <button onClick={downloadXLSX} disabled={!rows.length} className="flex items-center gap-2 bg-white border border-emerald-200 text-emerald-700 px-3.5 h-9 rounded-lg text-xs font-bold hover:bg-emerald-50 transition disabled:opacity-50">
            <FileSpreadsheet size={14} /> Excel
          </button>
          <PptMenu onExport={downloadPPT} canAll={canPickScope} busy={pptBusy} />
          <button onClick={() => window.print()} className="flex items-center gap-2 bg-indigo-600 text-white px-3.5 h-9 rounded-lg text-xs font-bold hover:bg-indigo-700 transition shadow-sm">
            <Printer size={14} /> Print
          </button>
        </div>
      </div>

      {/* Compact filter bar */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-3 print:hidden">
        <div className="flex flex-wrap items-center gap-2">
          <span className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-400 pr-1"><SlidersHorizontal size={13} /> Filters</span>
          {canPickScope && (
            <SelectBox value={scopeValue} onChange={(v) => { setLoading(true); setPickedScope(v === activeCompany?.guid ? null : v); setCurrentPage(1); }} active={scopeValue !== activeCompany?.guid}>
              {(availableCompanies || []).map((co) => <option key={co.guid} value={co.guid}>{co.name}</option>)}
              <option value="all">All companies (compare)</option>
            </SelectBox>
          )}
          <SelectBox value={dateRange} onChange={changeDateRange} active={dateRange !== "all"}>
            {DATE_OPTIONS.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
          </SelectBox>
          <MultiSelect label="Platform" options={platformOptions} selected={platformFilter} onChange={f(setPlatformFilter)} emptyText="No active platforms" />
          <MultiSelect label="Status" options={filterOptions.statuses} selected={statusFilter} onChange={f(setStatusFilter)} />
          <MultiSelect label="Category" options={filterOptions.categories} selected={categoryFilter} onChange={f(setCategoryFilter)} />
          <SelectBox value={stockTypeFilter} onChange={f(setStockTypeFilter)} active={stockTypeFilter !== "all"}>
            <option value="all">Stock in + out</option>
            <option value="in">Stock in only</option>
            <option value="out">Stock out only</option>
          </SelectBox>
          <MultiSelect label="Item" options={filterOptions.items} selected={itemFilter} onChange={f(setItemFilter)} />
          <MultiSelect label="Brand" options={filterOptions.brands} selected={brandFilter} onChange={f(setBrandFilter)} />
          <button
            type="button"
            onClick={() => { setOnlyLoss((v) => !v); setCurrentPage(1); }}
            className={`flex items-center gap-1.5 h-9 px-3 rounded-lg border text-xs font-bold transition ${onlyLoss ? "bg-red-50 border-red-300 text-red-700" : "bg-white border-slate-200 text-slate-600 hover:bg-slate-50"}`}
            title="Show only orders / items that made a loss"
          >
            <TrendingDown size={14} /> Loss only
          </button>
          {filterCount > 0 && (
            <button onClick={clearFilters} className="flex items-center gap-1 h-9 px-2.5 rounded-lg text-xs font-bold text-red-500 hover:bg-red-50 transition">
              <X size={13} /> Clear ({filterCount})
            </button>
          )}
          <div className="ml-auto flex bg-slate-100 p-0.5 rounded-lg">
            {[{ id: "orders", label: "Order-wise" }, { id: "items", label: "Item-wise" }].map((v) => (
              <button key={v.id} onClick={() => { setView(v.id); setCurrentPage(1); }} className={`px-3 h-8 rounded-md text-xs font-bold transition ${view === v.id ? "bg-white text-indigo-700 shadow-sm" : "text-slate-500 hover:text-slate-800"}`}>
                {v.label}
              </button>
            ))}
          </div>
        </div>
        {dateRange === "custom" && (
          <form onSubmit={handleCustomSearch} className="flex flex-wrap items-end gap-2 mt-3 pt-3 border-t border-slate-100">
            <label className="text-[11px] font-bold text-slate-500">From
              <input type="date" className="block mt-1 h-9 border border-slate-200 px-2 rounded-lg text-xs font-normal" value={customStart} onChange={(e) => setCustomStart(e.target.value)} required />
            </label>
            <label className="text-[11px] font-bold text-slate-500">To
              <input type="date" className="block mt-1 h-9 border border-slate-200 px-2 rounded-lg text-xs font-normal" value={customEnd} onChange={(e) => setCustomEnd(e.target.value)} required />
            </label>
            <button type="submit" className="bg-indigo-600 text-white px-4 h-9 rounded-lg text-xs font-bold hover:bg-indigo-700">Generate</button>
          </form>
        )}
      </div>

      {/* Summary cards */}
      <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-2 print:grid-cols-3">
        <StatCard icon={Layers} tone="blue" title="Available stock" value={inr(summary.stockValue)} lines={[]} />
        <StatCard icon={Truck} tone="amber" title="Order booking (active)" value={inr(summary.bookingValue)} lines={[["Pending fulfilment", `${summary.bookingCount} orders`]]} />
        <StatCard icon={CheckCircle} tone="emerald" title="Total revenue" value={inr(summary.revenue)} lines={[["Items sold", `${summary.deliveredCount}`], ...(prevSummary ? [["vs previous", <ChangeBadge key="r" cur={summary.revenue} old={prevSummary.revenue} />]] : [])]} />
        <StatCard icon={Wallet} tone="slate" title="Freight & charges" value={inr(summary.freight + summary.packing + summary.commission)} lines={[["Freight", inr(summary.freight)], ["Packing", inr(summary.packing)], ["Commission", inr(summary.commission)]]} />
        <StatCard icon={TrendingUp} tone="indigo" title="Net profit" value={inr(summary.netProfit)} valueClass={summary.netProfit >= 0 ? "text-indigo-700" : "text-red-600"} lines={[["Margin", `${summary.revenue > 0 ? ((summary.netProfit / summary.revenue) * 100).toFixed(1) : 0}%`], ...(prevSummary ? [["vs previous", <ChangeBadge key="p" cur={summary.netProfit} old={prevSummary.netProfit} />]] : [])]} />
        <StatCard icon={AlertTriangle} tone="red" title="Loss (damage & RTO)" value={inr(summary.damageLoss)} valueClass="text-red-700" lines={[["Loss ratio", `${summary.revenue > 0 ? ((summary.damageLoss / summary.revenue) * 100).toFixed(1) : 0}%`]]} />
      </div>

      {/* Tabs */}
      <div className="flex gap-1 border-b border-slate-200 print:hidden">
        {[{ id: "table", label: "Report table", icon: FileText }, { id: "analysis", label: "Analysis", icon: BarChart3 }, { id: "shopify", label: "Shopify", icon: FileText }, { id: "courier", label: "Courier report", icon: Truck }].map((t) => (
          <button key={t.id} onClick={() => setTab(t.id)} className={`flex items-center gap-1.5 px-4 py-2 text-xs font-bold border-b-2 -mb-px transition ${tab === t.id ? "border-indigo-600 text-indigo-700" : "border-transparent text-slate-500 hover:text-slate-800"}`}>
            <t.icon size={14} /> {t.label}
          </button>
        ))}
      </div>

      {/* Table */}
      {tab === "table" ? (
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden print:border-slate-800">
        <div className="px-5 py-3 border-b border-slate-100 flex flex-wrap justify-between items-center gap-2">
          <h3 className="font-bold text-slate-700 text-sm">
            {itemMode ? "Item-wise breakdown" : "Order breakdown"}
            {stockTypeFilter === "in" && " · stock inward"}{stockTypeFilter === "out" && " · stock outward"}
          </h3>
          <span className="text-xs text-slate-500 font-medium">
            {rows.length > 0 ? `${indexOfFirst + 1}–${Math.min(indexOfLast, rows.length)}` : 0} of {rows.length} {itemMode ? "items" : "orders"}
          </span>
        </div>

        <div className={`overflow-auto max-h-[calc(100vh-120px)] min-h-[480px] print:max-h-none print:overflow-visible transition-opacity ${loading ? "opacity-50" : ""}`}>
          <table className="w-max min-w-full text-xs text-left border-separate border-spacing-0">
            <thead>
              {itemMode ? (
                <tr>
                  <th className={`${th} left-0 z-30 w-12`}>#</th>
                  <th className={`${th} left-12 z-30 min-w-[200px] border-r`}>Model</th>
                  <th className={th}>Item</th>
                  <th className={th}>Brand</th>
                  <th className={`${th} text-right`}>Orders</th>
                  <th className={`${th} text-right`}>Qty</th>
                  <th className={`${th} text-right`}>Landing</th>
                  {!hideCommerce && (<>
                    <th className={`${th} text-right text-indigo-600`}>Selling</th>
                    <th className={`${th} text-right text-orange-600`}>Refund</th>
                    <th className={`${th} text-right text-amber-700`}>Commission</th>
                    <th className={`${th} text-right`}>Packing</th>
                    <th className={`${th} text-right`}>Freight</th>
                    <th className={`${th} text-right text-red-600`}>Repair</th>
                    <th className={`${th} text-right text-emerald-700`}>Net profit</th>
                  </>)}
                </tr>
              ) : (
                <tr>
                  <th className={`${th} left-0 z-30 w-12`}>#</th>
                  <th className={`${th} left-12 z-30 min-w-[160px] border-r`}>Order ID</th>
                  <th className={th}>Date</th>
                  <th className={th}>Platform</th>
                  {allCompaniesView && <th className={th}>Company</th>}
                  <th className={th}>Category</th>
                  <th className={th}>Status</th>
                  <th className={th}>Model</th>
                  <th className={`${th} text-center`}>Invoice</th>
                  <th className={`${th} text-right`}>Landing</th>
                  {!hideCommerce && (<>
                    <th className={`${th} text-right text-indigo-600`}>Selling</th>
                    <th className={`${th} text-right text-orange-600`}>Refund</th>
                    <th className={`${th} text-center text-amber-700 min-w-[120px]`}>Commission</th>
                    <th className={`${th} text-right`}>Packing</th>
                    <th className={`${th} text-right`}>Freight</th>
                    <th className={`${th} text-right text-red-600`}>Repair</th>
                    <th className={`${th} text-right text-emerald-700`}>Net profit</th>
                  </>)}
                </tr>
              )}
            </thead>
            <tbody className="text-slate-600">
              {pageRows.map((t, index) => {
                const rowStockIn = !!t.isStockIn;
                const ls = (t.liveDisplayStatus || "").toLowerCase();
                const lossRow = !rowStockIn && t.netProfit < 0 && (t.isItemRow || t.flow === "delivered");
                const lowMargin = !rowStockIn && t.netProfit >= 0 && t.selling > 0 && t.netProfit / t.selling < 0.05 && (t.isItemRow || t.flow === "delivered");
                const cellBase = `px-3 py-2.5 border-b border-slate-100 ${lossRow ? "bg-red-50/60" : ""}`;
                const stickyBase = `sticky z-10 ${lossRow ? "bg-red-50 group-hover:bg-red-100" : "bg-white group-hover:bg-slate-50"} border-b border-slate-100`;
                const dash = <span className="text-slate-300">-</span>;
                const commissionCell = () => {
                  if (rowStockIn) return dash;
                  const amount = (
                    <span className={`text-xs font-bold ${t.commission > 0 ? "text-amber-700" : "text-slate-300"}`}>{inr(t.commission)}</span>
                  );
                  if (itemMode || !canEditCommission) return amount;
                  if (editingId === t.rowKey) {
                    return (
                      <div className="flex items-center gap-1 justify-center">
                        <input
                          type="number" min="0" autoFocus value={tempCommission}
                          onChange={(e) => setTempCommission(e.target.value)}
                          onKeyDown={(e) => { if (e.key === "Enter") saveCommission(t); if (e.key === "Escape") cancelEditing(); }}
                          className="w-20 p-1 border border-amber-300 rounded text-xs text-center outline-none focus:ring-2 focus:ring-amber-300/40"
                        />
                        <button onClick={() => saveCommission(t)} className="text-emerald-600 hover:bg-emerald-50 p-1 rounded" title="Save"><Save size={14} /></button>
                        <button onClick={cancelEditing} className="text-red-500 hover:bg-red-50 p-1 rounded" title="Cancel"><X size={14} /></button>
                      </div>
                    );
                  }
                  return (
                    <button onClick={() => startEditing(t)} title="Click to edit commission" className="group/c inline-flex items-center justify-center gap-1.5 px-2 py-1 rounded hover:bg-amber-50 transition">
                      {amount}
                      <Edit2 size={11} className="text-slate-300 group-hover/c:text-amber-600 transition-colors" />
                    </button>
                  );
                };

                return (
                  <tr key={t.rowKey || index} className="group">
                    <td className={`${stickyBase} left-0 w-12 px-3 py-2.5 font-bold text-slate-400 tabular-nums`}>{indexOfFirst + index + 1}</td>
                    {itemMode ? (
                      <>
                        <td className={`${stickyBase} left-12 px-3 py-2.5 border-r border-r-slate-100 font-bold text-slate-700 w-[240px] max-w-[240px] truncate`} title={t.modelName}>{t.modelName}</td>
                        <td className={`${cellBase} max-w-[220px] truncate`} title={t.itemName}>{t.itemName || dash}</td>
                        <td className={cellBase}>{t.brandName || dash}</td>
                        <td className={`${cellBase} ${num}`}>{t.orders}</td>
                        <td className={`${cellBase} ${num} font-bold text-slate-700`}>{t.qty}</td>
                        <td className={`${cellBase} ${num} font-bold`}>{inr(t.landing)}</td>
                        {!hideCommerce && (<>
                          <td className={`${cellBase} ${num} font-bold text-indigo-700`}>{!rowStockIn && t.selling > 0 ? inr(t.selling) : dash}</td>
                          <td className={`${cellBase} ${num} font-bold text-orange-700`}>{t.refundAmount > 0 ? `-${inr(t.refundAmount)}` : dash}</td>
                          <td className={`${cellBase} ${num} font-bold text-amber-700`}>{rowStockIn ? dash : inr(t.commission)}</td>
                          <td className={`${cellBase} ${num}`}>{rowStockIn ? dash : inr(t.packing)}</td>
                          <td className={`${cellBase} ${num}`}>{rowStockIn ? dash : inr(t.freight)}</td>
                          <td className={`${cellBase} ${num} text-red-500 font-semibold`}>{t.repairCost > 0 ? inr(t.repairCost) : dash}</td>
                          <td className={`${cellBase} ${num} font-bold ${rowStockIn ? "text-slate-400" : t.netProfit >= 0 ? (lowMargin ? "text-amber-600" : "text-emerald-600") : "text-red-600"}`}>{rowStockIn ? "₹0" : inr(t.netProfit)}</td>
                        </>)}
                      </>
                    ) : (
                      <>
                        <td className={`${stickyBase} left-12 px-3 py-2.5 border-r border-r-slate-100 font-mono font-bold text-slate-700 min-w-[160px] whitespace-nowrap`}>
                          {t.customerName || t.customer || t.orderId || "-"}
                          {t.isBulk && <span className="ml-1.5 text-[10px] bg-indigo-100 text-indigo-700 px-1.5 py-0.5 rounded-full font-bold">×{t.itemCount}</span>}
                        </td>
                        <td className={`${cellBase} whitespace-nowrap text-slate-500`}>{dateLabel(t.dispatchDate)}</td>
                        <td className={`${cellBase} max-w-[140px] truncate font-semibold text-slate-600`} title={t.platform}>{t.platform}</td>
                        {allCompaniesView && <td className={`${cellBase} max-w-[160px] truncate`} title={t.companyLabel}>{t.companyLabel || dash}</td>}
                        <td className={`${cellBase} max-w-[170px] truncate text-[10px] font-bold uppercase text-slate-500`} title={t.category}>{t.category || "Printer"}</td>
                        <td className={cellBase}>
                          <span className={`px-2 py-1 text-[10px] font-bold uppercase rounded-md inline-flex items-center gap-1 whitespace-nowrap ${statusBadge(rowStockIn, ls)}`}>
                            {rowStockIn ? <ArrowDownRight size={10} /> : <ArrowUpRight size={10} />}
                            {t.liveDisplayStatus || "N/A"}
                          </span>
                        </td>
                        <td className={`${cellBase} w-[230px] max-w-[230px]`}>
                          <div className="font-bold text-slate-700 truncate" title={t.isBulk ? "" : t.modelName}>{t.isBulk ? "Multiple models" : t.modelName || "-"}</div>
                          <div className="text-[10px] text-slate-400 font-mono truncate">{t.isBulk ? `${t.itemCount} items` : t.serialValue || "-"}</div>
                        </td>
                        <td className={`${cellBase} text-center whitespace-nowrap`}>
                          <div className="inline-flex gap-1">
                            {t.invoiceFile && <button onClick={() => openFile(t.invoiceFile)} title="View primary invoice" className="p-1.5 bg-indigo-50 text-indigo-600 rounded hover:bg-indigo-100"><FileText size={12} /></button>}
                            {t.ewayBillFile && <button onClick={() => openFile(t.ewayBillFile)} title="View e-way bill / secondary invoice" className="p-1.5 bg-emerald-50 text-emerald-600 rounded hover:bg-emerald-100"><FileText size={12} /></button>}
                            {!t.invoiceFile && !t.ewayBillFile && dash}
                          </div>
                        </td>
                        <td className={`${cellBase} ${num} font-bold`}>{inr(t.landing)}</td>
                        {!hideCommerce && (<>
                          <td className={`${cellBase} ${num} font-bold text-indigo-700`}>{rowStockIn || !(t.selling > 0) ? dash : inr(t.selling)}</td>
                          <td className={`${cellBase} ${num} font-bold text-orange-700`}>{rowStockIn || !(t.refundAmount > 0) ? dash : `-${inr(t.refundAmount)}`}</td>
                          <td className={`${cellBase} text-center`}>{commissionCell()}</td>
                          <td className={`${cellBase} ${num}`}>{rowStockIn ? dash : inr(t.packing)}</td>
                          <td className={`${cellBase} ${num}`}>{rowStockIn ? dash : inr(t.freight)}</td>
                          <td className={`${cellBase} ${num} text-red-500 font-semibold`}>{rowStockIn || !(t.repairCost > 0) ? dash : inr(t.repairCost)}</td>
                          <td className={`${cellBase} ${num} font-bold ${rowStockIn ? "text-slate-400" : t.netProfit >= 0 ? (lowMargin ? "text-amber-600" : "text-emerald-600") : "text-red-600"}`}>{rowStockIn ? "₹0" : inr(t.netProfit)}</td>
                        </>)}
                      </>
                    )}
                  </tr>
                );
              })}
              {rows.length === 0 && (
                <tr><td colSpan={colSpan} className="p-10 text-center text-slate-400">{loading ? "Loading report..." : "No records found for these filters or this period."}</td></tr>
              )}
            </tbody>
            {rows.length > 0 && !hideCommerce && (
              <tfoot>
                <tr className="font-bold text-slate-700">
                  <td className="sticky bottom-0 left-0 z-30 bg-slate-100 border-t border-slate-200 px-3 py-2.5" />
                  <td className="sticky bottom-0 left-12 z-30 bg-slate-100 border-t border-slate-200 border-r px-3 py-2.5 whitespace-nowrap">Total ({rows.length})</td>
                  {/* Spacer cells so the money totals line up under their columns. */}
                  {Array.from({ length: itemMode ? 4 : (allCompaniesView ? 7 : 6) }).map((_, i) => <td key={i} className="sticky bottom-0 z-20 bg-slate-100 border-t border-slate-200" />)}
                  <td className={`sticky bottom-0 z-20 bg-slate-100 border-t border-slate-200 ${num}`}>{inr(totals.landing)}</td>
                  <td className={`sticky bottom-0 z-20 bg-slate-100 border-t border-slate-200 ${num} text-indigo-700`}>{inr(totals.selling)}</td>
                  <td className={`sticky bottom-0 z-20 bg-slate-100 border-t border-slate-200 ${num} text-orange-700`}>{totals.refund > 0 ? `-${inr(totals.refund)}` : "-"}</td>
                  <td className={`sticky bottom-0 z-20 bg-slate-100 border-t border-slate-200 ${itemMode ? num : "px-3 py-2.5 text-center"} text-amber-700`}>{inr(totals.commission)}</td>
                  <td className={`sticky bottom-0 z-20 bg-slate-100 border-t border-slate-200 ${num}`}>{inr(totals.packing)}</td>
                  <td className={`sticky bottom-0 z-20 bg-slate-100 border-t border-slate-200 ${num}`}>{inr(totals.freight)}</td>
                  <td className={`sticky bottom-0 z-20 bg-slate-100 border-t border-slate-200 ${num} text-red-500`}>{totals.repair > 0 ? inr(totals.repair) : "-"}</td>
                  <td className={`sticky bottom-0 z-20 bg-slate-100 border-t border-slate-200 ${num} ${totals.net >= 0 ? "text-emerald-600" : "text-red-600"}`}>{inr(totals.net)}</td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>

        {/* Pagination */}
        {rows.length > 0 && (
          <div className="flex flex-col md:flex-row items-center justify-between px-5 py-3 border-t border-slate-100 bg-slate-50/60 print:hidden gap-3">
            <div className="flex items-center gap-3 text-xs text-slate-500">
              <span>Page <b className="text-slate-800">{page}</b> of <b className="text-slate-800">{totalPages}</b></span>
              <select
                value={itemsPerPage}
                onChange={(e) => { setItemsPerPage(Number(e.target.value)); setCurrentPage(1); }}
                className="text-xs font-bold text-indigo-700 bg-white border border-indigo-200 rounded-lg px-2 py-1 outline-none cursor-pointer"
              >
                {[10, 20, 50, 100].map((val) => <option key={val} value={val}>{val} per page</option>)}
              </select>
            </div>
            <div className="flex items-center gap-1">
              <button onClick={() => setCurrentPage(Math.max(1, page - 1))} disabled={page === 1} className="p-2 text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 rounded-lg disabled:opacity-30 disabled:cursor-not-allowed"><ChevronLeft size={16} /></button>
              {(() => {
                const out = [];
                let start = Math.max(1, page - 2);
                const end = Math.min(totalPages, start + 4);
                start = Math.max(1, end - 4);
                if (start > 1) { out.push(<button key={1} onClick={() => setCurrentPage(1)} className="w-8 h-8 rounded-lg text-xs font-bold text-slate-500 hover:bg-indigo-50">1</button>); if (start > 2) out.push(<span key="s" className="text-slate-300 px-1">…</span>); }
                for (let i = start; i <= end; i++) out.push(<button key={i} onClick={() => setCurrentPage(i)} className={`w-8 h-8 rounded-lg text-xs font-bold ${page === i ? "bg-indigo-600 text-white" : "text-slate-600 hover:bg-indigo-50"}`}>{i}</button>);
                if (end < totalPages) { if (end < totalPages - 1) out.push(<span key="e" className="text-slate-300 px-1">…</span>); out.push(<button key={totalPages} onClick={() => setCurrentPage(totalPages)} className="w-8 h-8 rounded-lg text-xs font-bold text-slate-500 hover:bg-indigo-50">{totalPages}</button>); }
                return out;
              })()}
              <button onClick={() => setCurrentPage(Math.min(totalPages, page + 1))} disabled={page === totalPages} className="p-2 text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 rounded-lg disabled:opacity-30 disabled:cursor-not-allowed"><ChevronRight size={16} /></button>
            </div>
          </div>
        )}
      </div>
      ) : tab === "shopify" ? (
        <ShopifyReport />
      ) : tab === "courier" ? (
        <CourierReport />
      ) : (
        <AnalysisTab a={analytics} aging={aging} allCompaniesView={allCompaniesView} />
      )}
    </div>
  );
}
