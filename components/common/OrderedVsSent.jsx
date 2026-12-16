"use client";
import React, { useEffect, useState } from "react";
import { ClipboardList, CheckCircle2, AlertTriangle } from "lucide-react";
import api from "@/lib/client/apiClient";

const norm = (v) => String(v || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const sameName = (a, b) => { const x = norm(a), y = norm(b); return !!x && !!y && (x === y || x.includes(y) || y.includes(x)); };

/**
 * "What was ordered" (the products in the order's GeM contract) next to "what is being sent" (the items on this order).
 * orderid: the order's id (the contract number for GeM); bid: optional bid number; items: the order's lines
 * (modelName / itemName, quantity, itemVariantId / modelGuid). Shows nothing when the order has no contract.
 */
export default function OrderedVsSent({ orderid, bid, items = [] }) {
  const [data, setData] = useState(null);

  useEffect(() => {
    let alive = true;
    if (!orderid && !bid) return undefined;
    api.get("/orders/ordered-items", { params: { orderid, bid } })
      .then((r) => { if (alive) setData(r.data); })
      .catch(() => { if (alive) setData({ found: false, products: [] }); });
    return () => { alive = false; };
  }, [orderid, bid]);

  if (!data?.found) return null;

  const lines = items.map((it) => ({
    key: it.itemVariantId || it.modelGuid || "",
    name: it.modelName || it.itemName || "",
    qty: Number(it.quantity) || 1,
  }));
  const used = new Set();
  const rows = data.products.map((p) => {
    let sent = 0;
    lines.forEach((l, i) => {
      if ((l.key && p.itemVariantId && l.key === p.itemVariantId) || sameName(l.name, p.model) || sameName(l.name, p.productName)) { sent += l.qty; used.add(i); }
    });
    return { ...p, sent };
  });
  const extra = lines.filter((_, i) => !used.has(i));
  const totalOrdered = rows.reduce((n, r) => n + r.quantity, 0);
  const totalSent = lines.reduce((n, l) => n + l.qty, 0);
  const allMatch = rows.every((r) => r.sent === r.quantity) && extra.length === 0;

  return (
    <section>
      <h3 className="text-sm font-black text-slate-800 uppercase tracking-widest mb-3 flex items-center gap-2 border-l-4 border-amber-500 pl-3">
        <ClipboardList size={16} /> Ordered vs Sending
        <span className={`ml-auto inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold normal-case tracking-normal ${allMatch ? "bg-emerald-100 text-emerald-700" : "bg-amber-100 text-amber-800"}`}>
          {allMatch ? <CheckCircle2 size={12} /> : <AlertTriangle size={12} />}
          {allMatch ? "Everything ordered is being sent" : `Ordered ${totalOrdered} · Sending ${totalSent}`}
        </span>
      </h3>
      <div className="border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
        <table className="w-full text-sm text-left">
          <thead className="bg-slate-50 text-slate-500 text-[10px] font-bold uppercase tracking-wider border-b border-slate-200">
            <tr>
              <th className="px-4 py-3">Ordered (as per contract {data.contractNumber ? `${data.contractNumber}` : ""})</th>
              <th className="px-4 py-3 text-center">Ordered qty</th>
              <th className="px-4 py-3 text-center">Sending</th>
              <th className="px-4 py-3 text-right">Unit price</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((r, i) => {
              const state = r.sent === r.quantity ? "ok" : r.sent === 0 ? "none" : r.sent < r.quantity ? "part" : "more";
              return (
                <tr key={i}>
                  <td className="px-4 py-3">
                    <p className="font-bold text-slate-700 text-xs leading-snug">{r.productName || r.model || "-"}</p>
                    {(r.brand || r.model) && <p className="text-[11px] text-slate-400">{[r.brand, r.model].filter((x) => x && x !== "NA").join(" · ")}</p>}
                  </td>
                  <td className="px-4 py-3 text-center font-black text-slate-700">{r.quantity}</td>
                  <td className="px-4 py-3 text-center">
                    <span className={`inline-block min-w-[2.5rem] rounded-full px-2.5 py-1 text-xs font-black ${state === "ok" ? "bg-emerald-100 text-emerald-700" : state === "none" ? "bg-red-100 text-red-700" : "bg-amber-100 text-amber-800"}`}>{r.sent}</span>
                    {state === "none" && <span className="block text-[10px] font-bold text-red-600">not sent</span>}
                    {state === "part" && <span className="block text-[10px] font-bold text-amber-700">{r.quantity - r.sent} short</span>}
                    {state === "more" && <span className="block text-[10px] font-bold text-amber-700">{r.sent - r.quantity} extra</span>}
                  </td>
                  <td className="px-4 py-3 text-right text-xs font-semibold text-slate-600">₹{r.unitPrice.toLocaleString("en-IN")}</td>
                </tr>
              );
            })}
            {extra.map((l, i) => (
              <tr key={`x${i}`} className="bg-amber-50/50">
                <td className="px-4 py-3 text-xs font-bold text-slate-700">{l.name || "-"} <span className="ml-1 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800">not in the contract</span></td>
                <td className="px-4 py-3 text-center text-slate-300">-</td>
                <td className="px-4 py-3 text-center"><span className="inline-block min-w-[2.5rem] rounded-full bg-amber-100 px-2.5 py-1 text-xs font-black text-amber-800">{l.qty}</span></td>
                <td className="px-4 py-3" />
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
