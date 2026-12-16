"use client";
import React, { useCallback, useEffect, useState } from "react";
import { ClipboardList, Loader2, Printer, FileDown, Tag, ChevronDown, ChevronRight, AlertTriangle, Link2, RefreshCw, Search, X } from "lucide-react";
import Swal from "sweetalert2";
import * as XLSX from "xlsx";
import { ecomOrderService } from "@/lib/services/ecomOrderService";
import { canDeleteOrders, deleteEcomOrder, DeleteButton } from "./softDelete";

const errMsg = (err, fallback) => err?.response?.data?.message || err?.message || fallback;

const SCOPES = [
  { key: "pending", label: "Not stocked out" },
  { key: "today", label: "Read today" },
  { key: "all", label: "All orders" },
];

export default function PickList() {
  const [scope, setScope] = useState("pending");
  const [q, setQ] = useState("");
  const [data, setData] = useState({ rows: [], totals: { skus: 0, units: 0, short: 0, unlinked: 0 } });
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState({});
  const [labelPages, setLabelPages] = useState("label");
  const canDelete = canDeleteOrders();
  const [makingLabels, setMakingLabels] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await ecomOrderService.pickList(scope, q.trim()));
    } catch (err) {
      Swal.fire("Error", errMsg(err, "Failed to load the pick list"), "error");
    } finally {
      setLoading(false);
    }
  }, [scope, q]);

  useEffect(() => {
    const t = setTimeout(load, q ? 300 : 0); // typing waits a moment so every keystroke is not a request
    return () => clearTimeout(t);
  }, [load]);

  const exportExcel = () => {
    const summary = data.rows.map((r) => ({
      SKU: r.sku || "(no SKU)", Product: r.productName, "Item Master": r.itemName ? `${r.itemName} · ${r.variantName}` : "(not linked)", Note: r.pickNote || "",
      "Qty to pick": r.qtyToPick, Orders: r.orderCount, "In stock": r.inStock ?? "", Short: r.shortage || "",
    }));
    const details = data.rows.flatMap((r) => r.orders.map((o) => ({ SKU: r.sku || "(no SKU)", Product: r.productName, "Order ID": o.orderId, AWB: o.awb, Qty: o.quantity })));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summary), "Pick List");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(details), "Orders");
    XLSX.writeFile(wb, `ecommerce-pick-list-${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  // The labels as one PDF in the order of this list, so they can be printed and picked in one go.
  const openLabels = async () => {
    setMakingLabels(true);
    try {
      const r = await ecomOrderService.pickListLabels(scope, labelPages, q.trim());
      window.open(r.url, "_blank");
      if (r.missing > 0) Swal.fire("Some labels are missing", `${r.count} label(s) are in the PDF. ${r.missing} order(s) have no saved label PDF (their uploaded file is older than 48 hours, or was an image).`, "info");
    } catch (err) {
      let msg = errMsg(err, "Could not make the labels PDF");
      try { const j = JSON.parse(await err?.response?.data?.text?.()); msg = j.message || msg; } catch { /* keep the message above */ }
      Swal.fire("Labels PDF", msg, "info");
    } finally {
      setMakingLabels(false);
    }
  };

  const t = data.totals;
  return (
    <div className="p-4 md:p-6 space-y-4">
      <style>{`@media print { aside, header, .no-print { display: none !important; } body { background: #fff; } }`}</style>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-indigo-100 flex items-center justify-center"><ClipboardList size={20} className="text-indigo-600" /></div>
          <div>
            <h1 className="text-2xl font-extrabold tracking-tight text-slate-800">E-commerce Pick List</h1>
            <p className="text-xs text-slate-500">How many units of each SKU to pick for the orders that have not been stocked out yet, with the stock available.</p>
          </div>
        </div>
        <div className="flex items-center gap-2 no-print">
          <button onClick={load} title="Refresh" className="p-2 rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50"><RefreshCw size={16} /></button>
          <select value={labelPages} onChange={(e) => setLabelPages(e.target.value)} className="px-2 py-2 text-xs border border-slate-200 rounded-lg bg-white text-slate-600">
            <option value="label">Label only</option>
            <option value="all">Label + invoice</option>
          </select>
          <button onClick={openLabels} disabled={!data.rows.length || makingLabels} className="flex items-center gap-1.5 px-3 py-2 text-sm font-semibold text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 disabled:opacity-40">{makingLabels ? <Loader2 size={15} className="animate-spin" /> : <Tag size={15} />} Labels PDF</button>
          <button onClick={exportExcel} disabled={!data.rows.length} className="flex items-center gap-1.5 px-3 py-2 text-sm font-semibold text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 disabled:opacity-40"><FileDown size={15} /> Excel</button>
          <button onClick={() => window.print()} disabled={!data.rows.length} className="flex items-center gap-1.5 px-3 py-2 text-sm font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-40"><Printer size={15} /> Print</button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3 no-print">
        <div className="relative w-full sm:w-80">
          <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search Order ID, AWB, SKU or product"
            className="w-full pl-8 pr-8 py-2 text-sm border border-slate-300 rounded-lg outline-none focus:ring-2 focus:ring-indigo-500" />
          {q && <button onClick={() => setQ("")} title="Clear" className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"><X size={14} /></button>}
        </div>
        <div className="flex gap-1.5">
          {SCOPES.map((s) => (
            <button key={s.key} onClick={() => setScope(s.key)}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors ${scope === s.key ? "bg-indigo-600 text-white border-indigo-600" : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50"}`}>
              {s.label}
            </button>
          ))}
        </div>
        <div className="ml-auto flex flex-wrap gap-3 text-xs text-slate-600">
          <span><b>{t.skus}</b> SKUs</span>
          <span><b>{t.units}</b> units</span>
          {t.short > 0 && <span className="text-red-600 font-semibold">{t.short} short of stock</span>}
          {t.unlinked > 0 && <span className="text-orange-600 font-semibold">{t.unlinked} SKU(s) not linked</span>}
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-xs text-slate-500 uppercase">
            <tr>
              <th className="py-2.5 px-3 text-xs font-bold text-slate-500 uppercase tracking-wider text-center w-14">#</th>
              <th className="w-8" />
              <th className="text-left px-3 py-2.5">SKU</th>
              <th className="text-left px-3 py-2.5">Product</th>
              <th className="text-right px-3 py-2.5">Qty to pick</th>
              <th className="text-right px-3 py-2.5">Orders</th>
              <th className="text-right px-3 py-2.5">In stock</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={7} className="px-3 py-10 text-center text-slate-400"><Loader2 className="inline animate-spin" size={18} /></td></tr>
            ) : data.rows.length === 0 ? (
              <tr><td colSpan={7} className="px-3 py-10 text-center text-slate-400">{q.trim() ? "No order matches this search." : "Nothing to pick. Orders appear here after their label PDFs are read."}</td></tr>
            ) : data.rows.map((r, idx) => (
              <React.Fragment key={r.key}>
                <tr onClick={() => setOpen((o) => ({ ...o, [r.key]: !o[r.key] }))} className="border-t border-slate-100 hover:bg-slate-50/60 cursor-pointer align-top">
                  <td className="px-3 py-2.5 text-xs font-semibold text-slate-400 text-center">{idx + 1}</td>
                  <td className="pl-3 py-2.5 text-slate-400">{open[r.key] || q.trim() ? <ChevronDown size={15} /> : <ChevronRight size={15} />}</td>
                  <td className="px-3 py-2.5 font-mono text-xs font-semibold text-slate-700">{r.sku || <span className="text-orange-600">(no SKU)</span>}</td>
                  <td className="px-3 py-2.5 max-w-md">
                    <div className="text-slate-700 truncate" title={r.productName}>{r.productName}</div>
                    {r.pickNote && <div className="inline-block mt-0.5 text-[11px] font-semibold text-indigo-700 bg-indigo-50 border border-indigo-100 rounded px-1.5 py-0.5">{r.pickNote}</div>}
                    {r.linked ? <div className="text-[11px] text-slate-400 truncate">{r.itemName} · {r.variantName}{r.isSerialized ? " · serialized" : ""}</div>
                      : <div className="inline-flex items-center gap-1 text-[11px] text-orange-600"><Link2 size={11} /> Not linked to an item</div>}
                  </td>
                  <td className="px-3 py-2.5 text-right text-base font-bold text-slate-800">{r.qtyToPick}</td>
                  <td className="px-3 py-2.5 text-right text-slate-600">{r.orderCount}</td>
                  <td className="px-3 py-2.5 text-right whitespace-nowrap">
                    {r.linked ? (
                      <span className={r.shortage > 0 ? "text-red-600 font-semibold" : "text-slate-600"}>
                        {r.inStock}{r.shortage > 0 && <span className="inline-flex items-center gap-1 ml-1.5 text-xs"><AlertTriangle size={12} /> short {r.shortage}</span>}
                      </span>
                    ) : <span className="text-slate-300">-</span>}
                  </td>
                </tr>
                {(open[r.key] || q.trim()) && r.orders.map((o, i) => (
                  <tr key={`${r.key}-${i}`} className="bg-slate-50/70 text-xs text-slate-600">
                    <td />
                    <td />
                    <td className="px-3 py-1.5 font-mono" colSpan={2}>{o.orderId || "no Order ID"} <span className="text-slate-400">· {o.awb || "no AWB"}</span>{o.stocked && <span className="ml-2 text-indigo-600">stocked out</span>}</td>
                    <td className="px-3 py-1.5 text-right">{o.quantity}</td>
                    <td colSpan={2} className="px-3 py-1 text-right">
                      {canDelete && <DeleteButton size={13} title="Delete this order" onClick={async () => { if (await deleteEcomOrder({ guid: o.orderGuid, orderId: o.orderId, isStocked: o.stocked })) load(); }} />}
                    </td>
                  </tr>
                ))}
              </React.Fragment>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
