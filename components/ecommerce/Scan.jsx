"use client";
import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Barcode, Loader2, Receipt, Package, X, Trash2 } from "lucide-react";
import { ecomOrderService } from "@/lib/services/ecomOrderService";
import OrderTimeline from "./OrderTimeline";
import { canDeleteOrders, deleteEcomOrder } from "./softDelete";

const errMsg = (err, fallback) => err?.response?.data?.message || err?.message || fallback;

// Scan an outbound AWB or an Amazon Order ID (a barcode scanner types the code and presses Enter) and
// see that order at once: summary, what was sent, and everything that happened to it.
export default function Scan() {
  const input = useRef(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null); // { data } | { matches } | { error }
  const [recent, setRecent] = useState([]);

  useEffect(() => { input.current?.focus(); }, []);

  // No need to press Enter: once the number looks complete (a full Amazon Order ID right away, any other code of at
  // least 6 characters after a short pause in typing) it is looked up by itself. Enter still works at once.
  const runRef = useRef(null);
  useEffect(() => {
    const c = code.trim();
    if (busy || c.length < 6) return undefined;
    const delay = /^\d{3}-\d{7}-\d{7}$/.test(c) ? 0 : 700;
    const t = setTimeout(() => runRef.current?.(c), delay);
    return () => clearTimeout(t);
  }, [code, busy]);

  const run = async (value) => {
    const c = value.trim();
    if (!c) return;
    setBusy(true);
    try {
      const res = await ecomOrderService.scan(c);
      if (res.matches) setResult({ matches: res.matches, code: c });
      else {
        setResult({ data: res, code: c });
        setRecent((r) => [{ code: c, orderId: res.summary.orderId, state: res.summary.state }, ...r.filter((x) => x.code !== c)].slice(0, 8));
      }
    } catch (err) {
      setResult({ error: errMsg(err, "Could not look this up"), code: c });
    } finally {
      setBusy(false);
      setCode("");
      input.current?.focus();
    }
  };

  useEffect(() => { runRef.current = run; });

  const open = async (guid) => {
    setBusy(true);
    try { setResult({ data: await ecomOrderService.timeline(guid) }); } catch (err) { setResult({ error: errMsg(err, "Could not load the order") }); } finally { setBusy(false); }
  };

  const s = result?.data?.summary;
  return (
    <div className="p-4 md:p-6 space-y-4">
      <div className="flex items-center gap-3">
        <div className="w-10 h-10 rounded-xl bg-indigo-100 flex items-center justify-center"><Barcode size={20} className="text-indigo-600" /></div>
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-slate-800">E-commerce Scan</h1>
          <p className="text-xs text-slate-500">Scan or type an AWB, a return AWB or an Amazon Order ID and press Enter.</p>
        </div>
      </div>

      <form onSubmit={(e) => { e.preventDefault(); run(code); }} className="relative">
        <Barcode size={18} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
        <input ref={input} value={code} onChange={(e) => setCode(e.target.value)} placeholder="Scan AWB or Order ID…" autoComplete="off"
          className="w-full pl-10 pr-10 py-3 text-base font-mono border-2 border-indigo-200 rounded-xl outline-none focus:border-indigo-500" />
        {busy && <Loader2 size={18} className="absolute right-3 top-1/2 -translate-y-1/2 animate-spin text-indigo-500" />}
      </form>

      {recent.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {recent.map((r) => (
            <button key={r.code} onClick={() => run(r.code)} className="text-[11px] font-mono px-2 py-0.5 rounded-full border border-slate-200 bg-white text-slate-600 hover:bg-indigo-50">{r.code}</button>
          ))}
        </div>
      )}

      {result?.error && (
        <div className="flex items-center justify-between gap-2 text-sm text-red-700 bg-red-50 border border-red-200 rounded-xl px-4 py-3">
          <span>{result.error}</span>
          <button onClick={() => setResult(null)} className="text-red-400 hover:text-red-600"><X size={16} /></button>
        </div>
      )}

      {result?.matches && (
        <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
          <div className="px-4 py-2 text-xs text-slate-500">Several orders match “{result.code}”. Choose one:</div>
          {result.matches.map((m) => (
            <button key={m.guid} onClick={() => open(m.guid)} className="w-full text-left px-4 py-2.5 hover:bg-indigo-50 font-mono text-xs">
              {m.orderId || "no Order ID"} <span className="text-slate-400">· {m.awb || "no AWB"}</span>
            </button>
          ))}
        </div>
      )}

      {result?.data && (
        <div className="space-y-3">
          {result.data.returnMatch && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-sky-800 bg-sky-50 border border-sky-200 rounded-xl px-4 py-3">
              <span><b>{result.data.returnMatch.returnAwb}</b> is a <b>return AWB</b> of this order.</span>
              <Link href={`/ecomReturns?q=${encodeURIComponent(result.data.returnMatch.returnAwb)}`} className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-sky-600 rounded-lg hover:bg-sky-700">Open in Returns</Link>
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            {s.state === "ready" && (
              <Link href={`/ecomStockOut?q=${encodeURIComponent(s.orderId || s.awb || "")}`} className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700"><Receipt size={15} /> Go to Stock Out</Link>
            )}
            {s.state === "stocked" && s.windowOpen && (
              <Link href={`/ecomStockOut?q=${encodeURIComponent(s.orderId || s.awb || "")}`} className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-lg hover:bg-amber-100"><Receipt size={15} /> Correct what was sent</Link>
            )}
            {(s.state === "review" || s.state === "sku") && (
              <Link href={`/ecomShipments?q=${encodeURIComponent(s.orderId || s.awb || "")}`} className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-orange-800 bg-orange-50 border border-orange-200 rounded-lg hover:bg-orange-100"><Package size={15} /> Fix in Shipments</Link>
            )}
            {canDeleteOrders() && (
              <button onClick={async () => { if (await deleteEcomOrder({ guid: s.guid, orderId: s.orderId, isStocked: s.state === "stocked" })) setResult(null); }}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-red-700 bg-white border border-red-200 rounded-lg hover:bg-red-50"><Trash2 size={15} /> Delete order</button>
            )}
          </div>
          <OrderTimeline data={result.data} />
        </div>
      )}
    </div>
  );
}
