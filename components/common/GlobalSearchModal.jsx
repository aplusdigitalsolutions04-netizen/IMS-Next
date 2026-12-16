"use client";

import { X, CheckCircle2, AlertOctagon, Truck, XCircle, RotateCcw, ShoppingCart } from "lucide-react";
import { format } from "date-fns";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import api from "@/lib/client/apiClient";
import { useAppData } from "@/lib/client/AppDataContext";
import { useCompany } from "@/lib/client/CompanyContext";

const dmy = (d) => (d ? format(new Date(d), "dd MMM yyyy") : "-");
const money = (n) => (n == null ? null : `₹${Number(n).toLocaleString("en-IN")}`);

// What happened to a serial: orders, returns and C-S transfers, newest first.
function HistoryTable({ history }) {
  if (!history || history.length === 0) return null;
  return (
            <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
              <p className="border-b border-slate-100 bg-slate-50 px-3 py-2 text-[10px] font-black uppercase tracking-wider text-slate-500">What happened to this serial</p>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="text-[10px] uppercase tracking-wide text-slate-400">
                    <tr>
                      <th className="px-3 py-2 font-bold">Date</th>
                      <th className="px-3 py-2 font-bold">Type</th>
                      <th className="px-3 py-2 font-bold">Reference</th>
                      <th className="px-3 py-2 font-bold">From &rarr; To</th>
                      <th className="px-3 py-2 font-bold">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {history.map((h, i) => (
                      <tr key={i} className="align-top">
                        <td className="whitespace-nowrap px-3 py-2 text-slate-600">{h.at ? format(new Date(h.at), "dd MMM yyyy") : "-"}</td>
                        <td className="whitespace-nowrap px-3 py-2">
                          <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${h.kind === "transfer" ? "bg-violet-100 text-violet-700" : h.kind === "return" ? "bg-amber-100 text-amber-700" : "bg-blue-100 text-blue-700"}`}>{h.type}</span>
                        </td>
                        <td className="px-3 py-2 font-mono font-bold text-slate-800">{h.ref || "-"}</td>
                        <td className="px-3 py-2 text-slate-600">
                          {h.from || h.to ? <>{h.from ? <span className="font-semibold text-slate-700">{h.from}</span> : null}{h.from && h.to ? <span className="px-1 text-slate-400">&rarr;</span> : null}{h.to ? <span className={h.from ? "font-semibold text-slate-700" : ""}>{h.to}</span> : null}</> : "-"}
                          {h.note ? <span className="mt-0.5 block text-[11px] text-slate-400">{h.note}</span> : null}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 font-semibold text-slate-700">{h.status || "-"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
  );
}

function Fact({ label, value, wide }) {
  if (value === undefined || value === null || value === "" || value === "-") return null;
  return (
    <div className={`rounded-lg bg-slate-50 px-2.5 py-2 ${wide ? "col-span-2 sm:col-span-3" : ""}`}>
      <p className="text-[9px] font-bold uppercase tracking-wider text-slate-400">{label}</p>
      <p className="break-words text-xs font-semibold text-slate-700">{value}</p>
    </div>
  );
}

// A search hit in another company, with everything about it (the order's facts and items, or the serial's facts and history).
function OtherCompanyHit({ m, onSwitch, busy }) {
  return (
    <div className="space-y-3 rounded-xl border border-slate-200 p-3.5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[10px] font-black uppercase tracking-wide text-indigo-600">{m.companyName || "Company"} &middot; {m.kind === "serial" ? "Serial" : "Order"}</p>
          <p className="truncate font-mono text-sm font-bold text-slate-800">{m.title}</p>
        </div>
        <button disabled={busy} onClick={() => onSwitch(m)} className="shrink-0 rounded-lg bg-indigo-600 px-3 py-2 text-xs font-bold text-white hover:bg-indigo-700 disabled:opacity-50">Switch to this company</button>
      </div>

      {m.kind === "order" ? (
        <>
          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
            <Fact label="Platform" value={m.platform} />
            <Fact label="Status" value={m.status} />
            <Fact label="Order date" value={m.orderDate ? dmy(m.orderDate) : ""} />
            <Fact label="Customer" value={m.customer} />
            <Fact label="Contact" value={m.contact} />
            <Fact label="GST" value={m.gst} />
            <Fact label="Invoice no." value={m.invoiceNumber} />
            <Fact label="Invoice date" value={m.invoiceDate ? dmy(m.invoiceDate) : ""} />
            <Fact label="Dispatched" value={m.dispatchDate ? dmy(m.dispatchDate) : ""} />
            <Fact label="Courier" value={[m.courier, m.trackingId].filter(Boolean).join(" · ")} />
            <Fact label="Logistics" value={m.logisticsStatus} />
            <Fact label="Delivered" value={m.deliveredDate ? dmy(m.deliveredDate) : ""} />
            <Fact label="Delivery address" value={m.address} wide />
          </div>
          {m.lines?.length > 0 && (
            <div className="overflow-hidden rounded-lg border border-slate-200">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-[10px] uppercase tracking-wide text-slate-400">
                  <tr><th className="px-3 py-1.5 font-bold">Item</th><th className="px-3 py-1.5 font-bold">Serial</th><th className="px-3 py-1.5 text-right font-bold">Qty</th><th className="px-3 py-1.5 font-bold">Status</th>{m.lines.some((l) => l.price != null) && <th className="px-3 py-1.5 text-right font-bold">Price</th>}</tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {m.lines.map((l, i) => (
                    <tr key={i}>
                      <td className="px-3 py-1.5 font-semibold text-slate-700">{l.model || "-"}</td>
                      <td className="px-3 py-1.5 font-mono text-slate-600">{l.serial || "-"}</td>
                      <td className="px-3 py-1.5 text-right">{l.quantity}</td>
                      <td className="px-3 py-1.5 text-slate-600">{l.status || "-"}</td>
                      {m.lines.some((x) => x.price != null) && <td className="px-3 py-1.5 text-right font-semibold">{money(l.price) || "-"}</td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
            <Fact label="Model" value={m.model} wide />
            <Fact label="Status" value={m.status} />
            <Fact label="Godown" value={m.godown} />
            <Fact label="Stocked on" value={m.stockedOn ? dmy(m.stockedOn) : ""} />
            <Fact label="Landing price" value={money(m.landingPrice)} />
          </div>
          <HistoryTable history={m.history} />
        </>
      )}
    </div>
  );
}

// Global serial/order lookup result modal — always mounted in app/(app)/layout.jsx
// so the top-bar search works the same on every page, not just the dashboard.
export default function GlobalSearchModal({ showFinancials }) {
  const router = useRouter();
  const { searchResult, showSearchModal, clearGlobalSearch } = useAppData();

  const { switchCompany, isSwitchingCompany } = useCompany();

  // What happened to the serial (orders, returns, C-S transfers): a serial that is "Dispatched" by a company transfer has no order, so
  // without this the card showed nothing about where it went.
  const [history, setHistory] = useState([]);
  const serialShown = searchResult?.serial || "";
  useEffect(() => {
    if (!serialShown) { setHistory([]); return undefined; }
    let alive = true;
    api.get("/search/serial-history", { params: { serial: serialShown } }).then((r) => { if (alive) setHistory(r.data?.history || []); }).catch(() => { if (alive) setHistory([]); });
    return () => { alive = false; };
  }, [serialShown]);

  if (!showSearchModal || !searchResult) return null;

  // Found in another company: the company has to be switched to before its data can be opened. The page the person lands on after the
  // switch (it reloads) is the order / serial, so the address is set first.
  if (searchResult.type === "global") {
    const goTo = async (m) => {
      const path = m.kind === "order" ? `/orderTracking?focus=${encodeURIComponent(m.title)}` : "/";
      window.history.replaceState(null, "", path);
      clearGlobalSearch();
      await switchCompany(m.companyGuid);
    };
    return (
      <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
        <div className="bg-white rounded-2xl shadow-2xl w-full max-w-3xl overflow-hidden max-h-[92vh] overflow-y-auto">
          <div className="bg-gradient-to-r from-indigo-600 via-purple-600 to-indigo-700 p-4 flex items-start justify-between">
            <div>
              <p className="text-[10px] font-semibold text-indigo-200 uppercase tracking-wider mb-0.5">Found in another company</p>
              <h3 className="text-lg font-extrabold text-white">&ldquo;{searchResult.query}&rdquo;</h3>
            </div>
            <button onClick={clearGlobalSearch} className="p-1.5 bg-white/10 hover:bg-white/20 rounded-lg"><X size={16} className="text-white" /></button>
          </div>
          <div className="p-4 space-y-2.5">
            <p className="text-xs text-slate-500">Nothing matched in the company you are in, but it exists in {searchResult.matches.length === 1 ? "this company" : "these companies"}:</p>
            {searchResult.matches.map((m, i) => <OtherCompanyHit key={i} m={m} onSwitch={goTo} busy={isSwitchingCompany} />)}
          </div>
        </div>
      </div>
    );
  }

  const onOpenOrderDetails = (orderId) => {
    if (orderId === null || orderId === undefined || String(orderId).trim() === "") return;
    clearGlobalSearch();
    router.push(`/orderTracking?focus=${encodeURIComponent(String(orderId).trim())}`);
  };

  // A search that matched an order with several items (or a single
  // non-serialized item, which has no physical serial to build the usual
  // single-serial card around) — see AppDataContext.jsx's search effect —
  // gets its own summary view instead of the per-serial layout below.
  if (searchResult.type === "order") {
    return (
      <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
        <div className="bg-white rounded-2xl shadow-2xl w-full max-w-3xl overflow-hidden max-h-[95vh] overflow-y-auto animate-in zoom-in-95 duration-200">
          <div className="bg-gradient-to-r from-indigo-600 via-purple-600 to-indigo-700 p-4 relative overflow-hidden">
            <div className="absolute top-0 right-0 w-24 h-24 bg-white/10 rounded-full -translate-y-1/2 translate-x-1/2" />
            <div className="relative flex justify-between items-start">
              <div>
                <p className="text-[10px] font-semibold text-indigo-200 uppercase tracking-wider mb-0.5">Order ID</p>
                <h3 className="text-lg font-extrabold text-white tracking-wide">#{searchResult.orderId}</h3>
              </div>
              <button onClick={clearGlobalSearch} className="p-1.5 bg-white/10 hover:bg-white/20 rounded-lg transition-colors">
                <X size={16} className="text-white" />
              </button>
            </div>
          </div>

          <div className="p-4 space-y-3">
            <div className="grid grid-cols-2 gap-2">
              <div className="bg-slate-50 p-2.5 rounded-xl border border-slate-100 text-center">
                <p className="text-[9px] text-slate-400 uppercase font-bold tracking-wider mb-0.5">Platform</p>
                <p className="text-xs font-bold text-slate-700 truncate">{searchResult.platform || "Unknown"}</p>
              </div>
              <div className="bg-slate-50 p-2.5 rounded-xl border border-slate-100 text-center">
                <p className="text-[9px] text-slate-400 uppercase font-bold tracking-wider mb-0.5">Date</p>
                <p className="text-xs font-bold text-slate-700 truncate">
                  {searchResult.orderDate ? format(new Date(searchResult.orderDate), "dd MMM yyyy") : "—"}
                </p>
              </div>
            </div>

            <div className="bg-blue-50 rounded-xl border border-blue-200 overflow-hidden">
              <h4 className="text-[10px] font-bold text-blue-600 uppercase px-4 pt-3 pb-1 flex items-center gap-1.5">
                <Truck size={14} /> {searchResult.items.length} Item{searchResult.items.length === 1 ? "" : "s"} In This Order
              </h4>
              <div className="divide-y divide-blue-100">
                {searchResult.items.map((item, idx) => (
                  <div key={idx} className="flex items-center justify-between px-4 py-2 text-xs">
                    <div className="min-w-0">
                      <p className="font-bold text-slate-700 truncate">{item.model}</p>
                      <p className="text-slate-400 truncate">{item.company}</p>
                    </div>
                    <div className="text-right shrink-0 pl-3">
                      <p className="font-mono font-semibold text-slate-600">{item.serial ? `#${item.serial}` : `Qty: ${item.quantity}`}</p>
                      <p className="text-[10px] text-blue-500 font-bold">{item.status}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <button
              onClick={() => onOpenOrderDetails(searchResult.orderId)}
              className="w-full py-3 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white text-sm font-bold rounded-xl shadow-md active:scale-[0.98] transition-all flex items-center justify-center gap-2"
            >
              <Truck size={16} /> View Full Order
            </button>
          </div>

          <div className="p-4 bg-slate-50 border-t">
            <button
              onClick={clearGlobalSearch}
              className="w-full py-2.5 bg-gradient-to-r from-slate-800 to-slate-900 text-white text-sm font-bold rounded-xl hover:from-slate-700 hover:to-slate-800 transition-all shadow-lg active:scale-[0.98]"
            >
              Close Details
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-3xl overflow-hidden max-h-[95vh] overflow-y-auto animate-in zoom-in-95 duration-200">
        <div className="bg-gradient-to-r from-indigo-600 via-purple-600 to-indigo-700 p-4 relative overflow-hidden">
          <div className="absolute top-0 right-0 w-24 h-24 bg-white/10 rounded-full -translate-y-1/2 translate-x-1/2" />

          <div className="relative flex justify-between items-start">
            <div>
              <p className="text-[10px] font-semibold text-indigo-200 uppercase tracking-wider mb-0.5">Serial Number</p>
              <h3 className="text-lg font-extrabold text-white tracking-wide">#{searchResult.serial}</h3>
            </div>
            <button onClick={clearGlobalSearch} className="p-1.5 bg-white/10 hover:bg-white/20 rounded-lg transition-colors">
              <X size={16} className="text-white" />
            </button>
          </div>
        </div>

        <div className="p-4 space-y-3">
          <div className="flex justify-center">
            <span
              className={`px-4 py-1.5 rounded-full text-xs font-bold shadow-sm flex items-center gap-1.5 ${
                searchResult.status === "Available"
                  ? "bg-gradient-to-r from-emerald-100 to-green-100 text-emerald-700 border border-emerald-200"
                  : searchResult.status === "Damaged"
                    ? "bg-gradient-to-r from-red-100 to-rose-100 text-red-700 border border-red-200"
                    : "bg-gradient-to-r from-blue-100 to-indigo-100 text-blue-700 border border-blue-200"
              }`}
            >
              {searchResult.status === "Available" && <CheckCircle2 size={14} />}
              {searchResult.status === "Damaged" && <AlertOctagon size={14} />}
              {searchResult.status === "Dispatched" && <Truck size={14} />}
              {searchResult.status}
            </span>
          </div>

          <div className={`grid gap-2 ${searchResult.vendor ? "grid-cols-3" : "grid-cols-2"}`}>
            <div className="bg-slate-50 p-2.5 rounded-xl border border-slate-100 text-center">
              <p className="text-[9px] text-slate-400 uppercase font-bold tracking-wider mb-0.5">Model</p>
              <p className="text-xs font-bold text-slate-700 truncate" title={searchResult.model}>
                {searchResult.model}
              </p>
            </div>
            <div className="bg-slate-50 p-2.5 rounded-xl border border-slate-100 text-center">
              <p className="text-[9px] text-slate-400 uppercase font-bold tracking-wider mb-0.5">Company</p>
              <p className="text-xs font-bold text-slate-700 truncate">{searchResult.company}</p>
            </div>
            {searchResult.vendor && (
              <div className="bg-slate-50 p-2.5 rounded-xl border border-slate-100 text-center">
                <p className="text-[9px] text-slate-400 uppercase font-bold tracking-wider mb-0.5">Vendor</p>
                <p className="text-xs font-bold text-slate-700 truncate" title={searchResult.vendor}>
                  {searchResult.vendor}
                </p>
              </div>
            )}
          </div>

          {(searchResult.carePack || showFinancials) && (
            <div className={`grid gap-2 ${searchResult.carePack && showFinancials ? "grid-cols-2" : "grid-cols-1"}`}>
              {searchResult.carePack && (
                <div className="bg-violet-50 p-3 rounded-xl border border-violet-200 text-center">
                  <p className="text-[9px] text-violet-500 uppercase font-bold tracking-wider mb-0.5">Care Pack</p>
                  <p className="text-sm font-bold text-violet-700">
                    {searchResult.carePack}
                    {showFinancials && searchResult.carePackPrice ? ` — ₹${Number(searchResult.carePackPrice).toLocaleString("en-IN")}` : ""}
                  </p>
                </div>
              )}
              {showFinancials && (
                <div className="bg-gradient-to-br from-emerald-50 to-green-50 p-3 rounded-xl border border-emerald-200 text-center">
                  <p className="text-[9px] text-emerald-500 uppercase font-bold tracking-wider mb-0.5">Landing Price</p>
                  <p className="text-lg font-extrabold text-emerald-700">₹{searchResult.landingPrice?.toLocaleString("en-IN") || 0}</p>
                </div>
              )}
            </div>
          )}

          <HistoryTable history={history} />

          {searchResult.status === "Dispatched" && searchResult.dispatch && (
            <div className="bg-blue-50 p-4 rounded-xl border border-blue-200 relative">
              <div className="absolute top-0 right-0 bg-blue-500 text-white text-[9px] font-bold px-2 py-1 rounded-bl-lg">DISPATCHED</div>
              <h4 className="text-[10px] font-bold text-blue-600 uppercase mb-3 flex items-center gap-1.5">
                <Truck size={14} /> Shipment Details
              </h4>
              <div className="space-y-2 text-xs">
                <div className="flex justify-between py-1.5 border-b border-blue-100">
                  <span className="text-slate-500">Platform</span>
                  <span className="font-semibold text-slate-700">{searchResult.dispatch.firmName}</span>
                </div>
                <div className="flex justify-between py-1.5 border-b border-blue-100">
                  <span className="text-slate-500">Order ID</span>
                  <span className="font-semibold text-slate-700">{searchResult.dispatch.customerName}</span>
                </div>
                <div className="flex justify-between py-1.5 border-b border-blue-100">
                  <span className="text-slate-500">Date</span>
                  <span className="font-semibold text-slate-700">{format(new Date(searchResult.dispatch.dispatchDate), "dd MMM yyyy")}</span>
                </div>
                {showFinancials && (
                  <div className="flex justify-between py-1.5">
                    <span className="text-slate-500">Selling Price</span>
                    <span className="text-base font-extrabold text-emerald-600">₹{searchResult.dispatch.sellingPrice?.toLocaleString("en-IN") || 0}</span>
                  </div>
                )}
              </div>
              <button
                onClick={() => onOpenOrderDetails(searchResult.dispatch.customerName)}
                className="mt-3 w-full py-3 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white text-sm font-bold rounded-xl shadow-md active:scale-[0.98] transition-all flex items-center justify-center gap-2"
              >
                <Truck size={16} /> View Full Order
              </button>
            </div>
          )}

          {searchResult.cancelledDispatch && (
            <div className="bg-red-50 p-4 rounded-xl border border-red-200 relative">
              <div className="absolute top-0 right-0 bg-red-500 text-white text-[9px] font-bold px-2 py-1 rounded-bl-lg">CANCELLED</div>
              <h4 className="text-[10px] font-bold text-red-600 uppercase mb-3 flex items-center gap-1.5">
                <XCircle size={14} /> Cancelled Dispatch
              </h4>
              <div className="space-y-2 text-xs">
                <div className="flex justify-between py-1.5 border-b border-red-100">
                  <span className="text-slate-500">Platform</span>
                  <span className="font-semibold text-slate-400 line-through">{searchResult.cancelledDispatch.firmName}</span>
                </div>
                <div className="flex justify-between py-1.5 border-b border-red-100">
                  <span className="text-slate-500">Order ID</span>
                  <span className="font-semibold text-slate-400 line-through">{searchResult.cancelledDispatch.customerName}</span>
                </div>
                <div className="py-1.5 border-b border-red-100">
                  <span className="text-slate-500 block mb-0.5">Reason</span>
                  <span className="font-semibold text-red-600">{searchResult.cancelledDispatch.cancellationReason || "N/A"}</span>
                </div>
                <div className="flex justify-between py-1.5">
                  <span className="text-slate-500">Cancelled On</span>
                  <span className="font-semibold text-slate-600">
                    {searchResult.cancelledDispatch.cancelledAt ? format(new Date(searchResult.cancelledDispatch.cancelledAt), "dd MMM yyyy") : "N/A"}
                  </span>
                </div>
              </div>
            </div>
          )}

          {searchResult.status === "Sold" && searchResult.fbfFbaSellOut && (
            <div className="bg-violet-50 p-4 rounded-xl border border-violet-200 relative">
              <div className="absolute top-0 right-0 bg-violet-500 text-white text-[9px] font-bold px-2 py-1 rounded-bl-lg">SOLD VIA {searchResult.fbfFbaSellOut.type}</div>
              <h4 className="text-[10px] font-bold text-violet-600 uppercase mb-3 flex items-center gap-1.5">
                <ShoppingCart size={14} /> Sell Out Details
              </h4>
              <div className="space-y-2 text-xs">
                <div className="flex justify-between py-1.5 border-b border-violet-100">
                  <span className="text-slate-500">Order ID / Reference</span>
                  <span className="font-semibold text-slate-700">{searchResult.fbfFbaSellOut.referenceId || "—"}</span>
                </div>
                <div className="flex justify-between py-1.5 border-b border-violet-100">
                  <span className="text-slate-500">Date</span>
                  <span className="font-semibold text-slate-700">
                    {searchResult.fbfFbaSellOut.transactionDate ? format(new Date(searchResult.fbfFbaSellOut.transactionDate), "dd MMM yyyy") : "—"}
                  </span>
                </div>
                {showFinancials && searchResult.fbfFbaSellOut.amount !== null && searchResult.fbfFbaSellOut.amount !== undefined && (
                  <div className="flex justify-between py-1.5">
                    <span className="text-slate-500">Amount</span>
                    <span className="text-base font-extrabold text-emerald-600">₹{Number(searchResult.fbfFbaSellOut.amount).toLocaleString("en-IN")}</span>
                  </div>
                )}
              </div>
            </div>
          )}

          {(searchResult.status === "Available" || searchResult.status === "Damaged") && searchResult.returnRecord && (
            <div className="bg-orange-50 p-4 rounded-xl border border-orange-200 relative">
              <div className="absolute top-0 right-0 bg-orange-500 text-white text-[9px] font-bold px-2 py-1 rounded-bl-lg">RETURNED</div>
              <h4 className="text-[10px] font-bold text-orange-600 uppercase mb-3 flex items-center gap-1.5">
                <RotateCcw size={14} /> Return History
              </h4>
              <div className="space-y-2 text-xs">
                <div className="flex justify-between py-1.5 border-b border-orange-100">
                  <span className="text-slate-500">From</span>
                  <span className="font-semibold text-slate-700">{searchResult.returnRecord.firmName}</span>
                </div>
                <div className="flex justify-between py-1.5 border-b border-orange-100">
                  <span className="text-slate-500">Date</span>
                  <span className="font-semibold text-slate-700">{format(new Date(searchResult.returnRecord.returnDate), "dd MMM yyyy")}</span>
                </div>
                <div className="flex justify-between py-1.5">
                  <span className="text-slate-500">Condition</span>
                  <span
                    className={`font-bold px-2 py-0.5 rounded ${
                      searchResult.returnRecord.condition === "Damaged" ? "bg-red-100 text-red-600" : "bg-green-100 text-green-600"
                    }`}
                  >
                    {searchResult.returnRecord.condition}
                  </span>
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="p-4 bg-slate-50 border-t">
          <button
            onClick={clearGlobalSearch}
            className="w-full py-2.5 bg-gradient-to-r from-slate-800 to-slate-900 text-white text-sm font-bold rounded-xl hover:from-slate-700 hover:to-slate-800 transition-all shadow-lg active:scale-[0.98]"
          >
            Close Details
          </button>
        </div>
      </div>
    </div>
  );
}
