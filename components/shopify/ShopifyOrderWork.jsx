"use client";
import React, { useEffect, useRef, useState } from "react";
import { Loader2, PackageCheck, Truck, X, FileText, RefreshCw, Ban } from "lucide-react";
import Swal from "sweetalert2";
import { shopifyService } from "@/lib/services/shopifyService";

const errMsg = (err, fb) => err?.response?.data?.message || err?.message || fb;
const parse = (v) => { if (!v) return null; if (typeof v === "object") return v; try { return JSON.parse(v); } catch { return null; } };
const inp = "w-full px-2 py-1.5 text-sm border border-slate-300 rounded-lg bg-white";

// Picks the serial numbers of one serialized line from the available stock.
function SerialPicker({ orderGuid, line, picked, setPicked }) {
  const [q, setQ] = useState("");
  const [list, setList] = useState([]);
  const [busy, setBusy] = useState(false);
  const timer = useRef(null);
  const search = (v) => {
    setQ(v); clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      setBusy(true);
      try { setList(await shopifyService.serials(orderGuid, line.itemVariantId, v.trim())); } catch { setList([]); } finally { setBusy(false); }
    }, 250);
  };
  useEffect(() => { const t = setTimeout(() => search(""), 0); return () => clearTimeout(t); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const left = Number(line.quantity) - picked.length;
  return (
    <div className="mt-1.5 space-y-1.5">
      <div className="flex flex-wrap gap-1">
        {picked.map((s) => <span key={s.serialId} className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[11px] font-bold">{s.serialNumber}<button type="button" onClick={() => setPicked(picked.filter((x) => x.serialId !== s.serialId))} aria-label={`Remove ${s.serialNumber}`}><X size={11} /></button></span>)}
        {left > 0 && <span className="text-[11px] font-semibold text-amber-700">{left} more to pick</span>}
      </div>
      {left > 0 && (
        <>
          <input value={q} onChange={(e) => search(e.target.value)} placeholder="Search a serial number..." className={inp} aria-label={`Search serial for ${line.itemName}`} />
          <div className="max-h-36 overflow-y-auto border border-slate-200 rounded-lg bg-white">
            {busy ? <div className="p-2 text-xs text-slate-400">Searching...</div>
              : list.filter((s) => !picked.some((p) => p.serialId === s.serialId)).length === 0 ? <div className="p-2 text-xs text-slate-500">No available serial number{q ? ` for "${q}"` : ""}.</div>
              : list.filter((s) => !picked.some((p) => p.serialId === s.serialId)).map((s) => (
                <button key={s.serialId} type="button" onClick={() => setPicked([...picked, s])} className="w-full text-left px-3 py-1.5 text-xs hover:bg-emerald-50 border-b border-slate-50 last:border-0 font-mono">{s.serialNumber}</button>
              ))}
          </div>
        </>
      )}
    </div>
  );
}

// Stock Out + Shipment of an accepted Shopify order (the order stays here; no IMS Draft order is made).
export default function ShopifyOrderWork({ order, onChanged }) {
  const lines = parse(order.imsLines) || [];
  const sent = parse(order.stockSerials) || [];
  const [picks, setPicks] = useState({});
  const [busy, setBusy] = useState("");
  const [ship, setShip] = useState({ weightGrams: "", l: "", b: "", h: "", courier: "", trackingId: "", freight: "" });
  const [manual, setManual] = useState(false);
  const [quote, setQuote] = useState(null);   // freight of every courier for this parcel
  const [opts, setOpts] = useState(null);     // the courier accounts and pickup locations (warehouses) to choose from
  const [delAcc, setDelAcc] = useState("");
  const [ipAcc, setIpAcc] = useState("");
  const [pickup, setPickup] = useState("");
  const [fromPin, setFromPin] = useState("");  // the pincode the parcel leaves from (the warehouse's)
  const [service, setService] = useState(""); // the courier chosen from it
  const BOOKABLE = ["delhivery_b2c", "indiapost_sp", "indiapost_bp"];
  const dims = { l: ship.l, b: ship.b, h: ship.h };

  const run = async (key, fn, okTitle) => {
    setBusy(key);
    try { const res = await fn(); if (okTitle) Swal.fire({ toast: true, position: "top-end", icon: "success", title: res?.message || okTitle, showConfirmButton: false, timer: 2200 }); await onChanged(); }
    catch (err) { Swal.fire("Could not do it", errMsg(err, "Failed."), "error"); } finally { setBusy(""); }
  };
  const stockOut = () => run("so", () => shopifyService.actOnOrder(order.guid, { action: "stockOut", picks: lines.filter((l) => l.isSerialized).map((l) => ({ idx: l.idx, serialIds: (picks[l.idx] || []).map((s) => s.serialId) })) }), "Stock is out");
  const needsShipment = order.status === "Accepted" && !order.trackingId;
  // The order's payment (COD or Prepaid) is read from the order itself; a COD order is quoted as COD and also shows the Prepaid freight and the COD charge.
  const checkFreight = async (silent = false) => {
    setBusy("quote");
    try {
      const r = await shopifyService.actOnOrder(order.guid, { action: "quoteShipment", weightGrams: ship.weightGrams, dimensions: dims, ...choice });
      setQuote(r);
      const ok = (x) => BOOKABLE.includes(x.id) && x.ok && x.serviceable !== false && x.freight != null;
      const best = (r.results || []).filter(ok).sort((x, y) => x.freight - y.freight)[0];
      setService((cur) => ((r.results || []).some((x) => x.id === cur && ok(x)) ? cur : best?.id || ""));
    } catch (err) { setQuote(null); setService(""); if (!silent) Swal.fire("Could not check the freight", errMsg(err, "Failed."), "error"); } finally { setBusy(""); }
  };
  // the freight is checked by itself once the weight is typed (and again when the box size, account, warehouse or pincode changes)
  const quoteKey = `${ship.weightGrams}|${ship.l}|${ship.b}|${ship.h}|${delAcc}|${ipAcc}|${pickup}|${fromPin}`;
  useEffect(() => {
    if (!needsShipment || manual || !(Number(ship.weightGrams) >= 50)) return undefined;
    const t = setTimeout(() => checkFreight(true), 900);
    return () => clearTimeout(t);
  }, [quoteKey, needsShipment, manual]); // eslint-disable-line react-hooks/exhaustive-deps
  const book = () => run("ship", () => shopifyService.actOnOrder(order.guid, { action: "bookShipment", service, weightGrams: ship.weightGrams, dimensions: dims, ...choice }), "Shipment booked");
  const saveTracking = () => run("track", () => shopifyService.actOnOrder(order.guid, { action: "setTracking", courier: ship.courier, trackingId: ship.trackingId, freightCharges: ship.freight }), "Tracking saved");
  const refresh = () => run("refresh", () => shopifyService.actOnOrder(order.guid, { action: "refreshTracking" }), "Tracking checked");
  const editFreight = async () => {
    const r = await Swal.fire({ title: "Freight of this shipment", input: "number", inputValue: order.freightCharges ?? "", inputLabel: "Rs. (the real amount, for example from the courier's invoice). Leave empty to clear it.", inputAttributes: { min: 0, step: "0.01" }, showCancelButton: true, confirmButtonText: "Save" });
    if (r.isConfirmed) run("freight", () => shopifyService.actOnOrder(order.guid, { action: "setFreight", freightCharges: r.value }), "Freight saved");
  };
  const cancelShip = async () => {
    const r = await Swal.fire({ title: "Cancel this shipment?", text: "It is cancelled at Delhivery too (possible only before pick-up). The order can then be booked again.", icon: "warning", showCancelButton: true, confirmButtonText: "Cancel shipment", confirmButtonColor: "#dc2626" });
    if (r.isConfirmed) run("cancelShip", () => shopifyService.actOnOrder(order.guid, { action: "cancelShipment" }), "Shipment cancelled");
  };
  const markDelivered = async () => {
    const r = await Swal.fire({ title: "Mark this order as delivered?", text: "Use it when the parcel reached the customer but the courier status did not move. Shopify is told too.", icon: "question", showCancelButton: true, confirmButtonText: "Yes, delivered" });
    if (r.isConfirmed) run("deliver", () => shopifyService.actOnOrder(order.guid, { action: "markDelivered" }), "Marked as delivered");
  };
  const openLabel = async () => {
    setBusy("label");
    try { const blob = await shopifyService.label(order.guid); const url = window.URL.createObjectURL(blob); window.open(url, "_blank"); setTimeout(() => window.URL.revokeObjectURL(url), 60000); }
    catch (err) { let msg = errMsg(err, "Could not get the label."); try { const t = await err?.response?.data?.text?.(); if (t) msg = JSON.parse(t).message || msg; } catch { /* keep */ } Swal.fire("Label", msg, "error"); } finally { setBusy(""); }
  };

  // what can be chosen for the shipment: accounts (only when the company has some) and the pickup locations of the chosen Delhivery account
  useEffect(() => {
    if (!needsShipment) return undefined;
    let live = true;
    shopifyService.courierOptions(delAcc || undefined).then((o) => {
      if (!live) return;
      setOpts(o);
      if (!delAcc && o.delhivery.accounts.length) setDelAcc((o.delhivery.accounts.find((a) => a.isDefault) || o.delhivery.accounts[0]).guid);
      if (!ipAcc && o.indiapost.accounts.length) setIpAcc((o.indiapost.accounts.find((a) => a.isDefault) || o.indiapost.accounts[0]).guid);
      setPickup((p) => (p && o.delhivery.locations.includes(p) ? p : o.delhivery.defaultLocation || o.delhivery.locations[0] || ""));
    }).catch(() => { if (live) setOpts(null); });
    return () => { live = false; };
  }, [needsShipment, delAcc]); // eslint-disable-line react-hooks/exhaustive-deps
  // the pincode of the chosen warehouse: the one remembered for it, else the shipper pincode of the account
  useEffect(() => {
    if (!opts) return;
    setFromPin(opts.pincodes?.[pickup] || (pickup === opts.delhivery.defaultLocation ? opts.delhivery.defaultPincode : "") || "");
  }, [pickup, opts]);
  const choice = { accounts: { delhivery: delAcc || null, indiapost: ipAcc || null }, pickupLocation: pickup || undefined, fromPincode: fromPin || undefined };

  const stockDone = !!order.stockOutId;
  const needAll = lines.filter((l) => l.isSerialized).every((l) => (picks[l.idx] || []).length === Number(l.quantity));
  const open = order.status === "Accepted";
  const btn = "inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-bold rounded-lg disabled:opacity-50";

  return (
    <div className="space-y-4">
      <section className="border border-slate-200 rounded-xl p-3.5 space-y-2.5">
        <h3 className="flex items-center gap-2 text-sm font-black text-slate-800"><PackageCheck size={16} className={stockDone ? "text-emerald-600" : "text-slate-400"} /> 1. Stock out {stockDone && <span className="text-[11px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full">Done {order.stockOutId}</span>}</h3>
        {lines.map((l) => {
          const done = sent.find((s) => Number(s.idx) === Number(l.idx));
          return (
            <div key={l.idx} className="text-sm border-b border-slate-100 last:border-0 pb-2 last:pb-0">
              <div className="font-semibold text-slate-800">{l.itemName} - {l.variantName} <span className="text-slate-500 font-normal">x {l.quantity}</span></div>
              {l.title && l.title !== l.itemName && <div className="text-[11px] text-slate-400">Shopify product: {l.title}{Number(l.shopifyQuantity) !== Number(l.quantity) ? ` (Shopify qty ${l.shopifyQuantity})` : ""}</div>}
              {stockDone
                ? (done?.serials?.length ? <div className="mt-1 flex flex-wrap gap-1">{done.serials.map((s) => <span key={s} className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 text-[11px] font-mono">{s}</span>)}</div> : null)
                : l.isSerialized ? <SerialPicker orderGuid={order.guid} line={l} picked={picks[l.idx] || []} setPicked={(v) => setPicks((p) => ({ ...p, [l.idx]: v }))} />
                : <div className="text-[11px] text-slate-400 mt-0.5">No serial number needed: only the quantity goes out of stock.</div>}
            </div>
          );
        })}
        {!stockDone && open && <button onClick={stockOut} disabled={!needAll || busy === "so"} className={`${btn} text-white bg-emerald-600 hover:bg-emerald-700`}>{busy === "so" ? <Loader2 size={14} className="animate-spin" /> : <PackageCheck size={14} />} Stock out</button>}
      </section>

      <section className="border border-slate-200 rounded-xl p-3.5 space-y-2.5">
        <h3 className="flex items-center gap-2 text-sm font-black text-slate-800"><Truck size={16} className={order.trackingId ? "text-emerald-600" : "text-slate-400"} /> 2. Shipment {order.trackingId && <span className="text-[11px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full">{order.shipmentStatus || "Booked"}</span>}</h3>
        {order.trackingId ? (
          <div className="space-y-2 text-sm">
            <div><b>{order.courierPartner || "Courier"}</b> - tracking <span className="font-mono">{order.trackingId}</span>{order.shipmentBookedBy === "Shopify" && <span className="ml-1.5 text-[11px] font-bold text-sky-700">(made on Shopify)</span>}</div>
            {(order.shipAccount || order.shipPickup) && <div className="text-xs text-slate-500">Booked from {[order.shipAccount && `account ${order.shipAccount}`, order.shipPickup && `warehouse ${order.shipPickup}`].filter(Boolean).join(", ")}</div>}
            <div className="flex flex-wrap items-center gap-2">
              <span><b>Freight:</b> {order.freightCharges != null ? `Rs. ${Number(order.freightCharges).toLocaleString("en-IN")}` : <span className="text-amber-700">not saved</span>}</span>
              {order.freightCharges != null && <span className="text-[11px] text-slate-400">({order.freightSource === "manual" ? "typed" : order.freightSource === "actual" ? "India Post tariff" : "courier quote at booking"})</span>}
              <button onClick={editFreight} className="text-xs font-bold text-indigo-600 hover:underline">{order.freightCharges != null ? "Change" : "Enter"}</button>
            </div>
            {(order.trackNote || order.shipmentStatus) && <div className="text-xs text-slate-600"><b>Courier:</b> {order.shipmentStatus || "-"}{order.trackNote ? <span className="text-slate-500"> · {order.trackNote}</span> : null}{order.trackCheckedAt ? <span className="text-slate-400"> (checked {new Date(order.trackCheckedAt).toLocaleString()})</span> : null}</div>}
            {order.fulfilledTracking ? <div className="text-xs text-emerald-700">Tracking sent to Shopify.</div> : <div className="text-xs text-slate-500">Tracking goes to Shopify by itself once the stock is out.</div>}
            <div className="flex flex-wrap gap-2">
              {/delhivery|india\s*post/i.test(order.courierPartner || "") && <button onClick={openLabel} disabled={busy === "label"} className={`${btn} border border-slate-300 text-slate-700 hover:bg-slate-50`}><FileText size={14} /> Label</button>}
              {/delhivery|india\s*post/i.test(order.courierPartner || "") && <button onClick={refresh} disabled={busy === "refresh"} className={`${btn} border border-slate-300 text-slate-700 hover:bg-slate-50`}>{busy === "refresh" ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />} Refresh tracking</button>}
              {order.status === "Dispatched" && <button onClick={markDelivered} disabled={busy === "deliver"} className={`${btn} border border-emerald-300 text-emerald-700 hover:bg-emerald-50`}>{busy === "deliver" ? <Loader2 size={14} className="animate-spin" /> : <PackageCheck size={14} />} Mark as delivered</button>}
              {order.status !== "Delivered" && !order.fulfilledTracking && <button onClick={cancelShip} disabled={busy === "cancelShip"} className={`${btn} border border-red-200 text-red-600 hover:bg-red-50`}><Ban size={14} /> Cancel shipment</button>}
            </div>
          </div>
        ) : open ? (
          <div className="space-y-2.5">
            {!manual ? (
              <>
                {opts && (opts.delhivery.accounts.length > 1 || opts.indiapost.accounts.length > 1 || opts.delhivery.locations.length > 0) && (
                  <div className="grid grid-cols-2 gap-2 rounded-lg border border-amber-200 bg-amber-50 p-2.5">
                    {opts.delhivery.accounts.length > 1 && <div><label htmlFor="sw-da" className="block text-[10px] font-bold text-amber-800 mb-0.5">Delhivery account</label><select id="sw-da" value={delAcc} onChange={(e) => setDelAcc(e.target.value)} className={inp}>{opts.delhivery.accounts.map((a) => <option key={a.guid} value={a.guid}>{a.name}{a.isDefault ? " (default)" : ""}</option>)}</select></div>}
                    {opts.indiapost.accounts.length > 1 && <div><label htmlFor="sw-ia" className="block text-[10px] font-bold text-amber-800 mb-0.5">India Post account</label><select id="sw-ia" value={ipAcc} onChange={(e) => setIpAcc(e.target.value)} className={inp}>{opts.indiapost.accounts.map((a) => <option key={a.guid} value={a.guid}>{a.name}{a.isDefault ? " (default)" : ""}</option>)}</select></div>}
                    {opts.delhivery.locations.length > 0 && <div><label htmlFor="sw-pl" className="block text-[10px] font-bold text-amber-800 mb-0.5">Pickup location (warehouse, Delhivery)</label><select id="sw-pl" value={pickup} onChange={(e) => setPickup(e.target.value)} className={inp}>{opts.delhivery.locations.map((l) => <option key={l} value={l}>{l}{l === opts.delhivery.defaultLocation ? " (default)" : ""}</option>)}</select></div>}
                    {opts.delhivery.locations.length > 0 && <div><label htmlFor="sw-fp" className="block text-[10px] font-bold text-amber-800 mb-0.5">From pincode (of this warehouse)</label><input id="sw-fp" value={fromPin} onChange={(e) => setFromPin(e.target.value.replace(/\D/g, "").slice(0, 6))} placeholder="6 digits" className={inp} /></div>}
                    <p className="col-span-2 text-[10px] text-amber-800/80">The freight and the booking use the account and warehouse chosen here. The pincode of a warehouse is remembered after the first booking. India Post uses the sender details of its account.</p>
                  </div>
                )}
                <div className="grid grid-cols-4 gap-2">
                  <div className="col-span-4 sm:col-span-1"><label htmlFor="sw-w" className="block text-[10px] font-bold text-slate-500 mb-0.5">Weight (grams)</label><input id="sw-w" type="number" min={50} value={ship.weightGrams} onChange={(e) => setShip({ ...ship, weightGrams: e.target.value })} className={inp} placeholder="e.g. 800" /></div>
                  {[["l", "Length (cm)"], ["b", "Width (cm)"], ["h", "Height (cm)"]].map(([k, label]) => (
                    <div key={k} className="col-span-4 sm:col-span-1"><label htmlFor={`sw-${k}`} className="block text-[10px] font-bold text-slate-500 mb-0.5">{label}</label><input id={`sw-${k}`} type="number" min={1} value={ship[k]} onChange={(e) => setShip({ ...ship, [k]: e.target.value })} className={inp} placeholder="optional" /></div>
                  ))}
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <button onClick={() => checkFreight(false)} disabled={!ship.weightGrams || busy === "quote"} className={`${btn} border border-indigo-300 text-indigo-700 bg-indigo-50 hover:bg-indigo-100`}>{busy === "quote" ? <Loader2 size={14} className="animate-spin" /> : <Truck size={14} />} Check freight again</button>
                  <button onClick={() => setManual(true)} className="text-xs font-bold text-slate-600 hover:underline">Shipped some other way? Enter tracking</button>
                </div>
                {quote && (
                  <div className="border border-slate-200 rounded-lg overflow-hidden">
                    <div className="px-3 py-1.5 bg-slate-50 text-[11px] font-bold text-slate-500">To pincode {quote.pincode} · {quote.paymentMode === "COD" ? "Cash on Delivery" : "Prepaid"} · {ship.weightGrams} g</div>
                    {(quote.results || []).map((x) => {
                      const can = BOOKABLE.includes(x.id) && x.ok && x.serviceable !== false;
                      return (
                        <label key={x.id} className={`flex items-start gap-2.5 px-3 py-2 border-t border-slate-100 text-sm ${can ? "cursor-pointer hover:bg-indigo-50/50" : "opacity-60"}`}>
                          <input type="radio" name="sw-service" disabled={!can} checked={service === x.id} onChange={() => setService(x.id)} className="mt-1" />
                          <span className="flex-1">
                            <span className="font-semibold text-slate-800">{x.label}</span>
                            {!BOOKABLE.includes(x.id) && <span className="ml-1.5 text-[10px] font-bold text-slate-400">estimate only</span>}
                            {quote.paymentMode === "COD" && x.ok && x.serviceable !== false && (x.freightPrepaid != null || x.codNote) && <span className="block text-[11px] font-semibold text-amber-700">{x.freightPrepaid != null && x.freightCod != null ? `Prepaid Rs. ${Number(x.freightPrepaid).toLocaleString("en-IN")} · COD Rs. ${Number(x.freightCod).toLocaleString("en-IN")} · COD charge Rs. ${Number(x.codCharge).toLocaleString("en-IN")}` : ""}{x.codNote ? ` ${x.codNote}` : ""}</span>}
                            <span className="block text-[11px] text-slate-500">{x.ok ? (x.serviceable === false ? "Does not deliver to this pincode" : [x.detail, x.eta ? `Delivery ${x.eta}` : ""].filter(Boolean).join(" · ")) : <span className="text-rose-600">{x.error}</span>}</span>
                          </span>
                          <span className="font-mono font-black text-slate-800 whitespace-nowrap">{x.ok && x.freight != null ? `Rs. ${Number(x.freight).toLocaleString("en-IN")}` : "-"}</span>
                        </label>
                      );
                    })}
                  </div>
                )}
                {quote && <button onClick={book} disabled={!service || busy === "ship"} className={`${btn} text-white bg-indigo-600 hover:bg-indigo-700`}>{busy === "ship" ? <Loader2 size={14} className="animate-spin" /> : <Truck size={14} />} Book {(quote.results || []).find((x) => x.id === service)?.label || "shipment"}</button>}
                {quote && /indiapost/.test(service) && !(Number(ship.l) > 0 && Number(ship.b) > 0 && Number(ship.h) > 0) && Number(ship.weightGrams) >= 500 && <p className="text-[11px] text-amber-700 font-semibold">India Post parcels need the length, width and height (cm).</p>}
                <p className="text-[11px] text-slate-400">Enter the weight (and the box size), the charge of Delhivery and India Post for this pincode appears by itself (a COD order also shows the Prepaid freight and the COD charge) and delivery time of Delhivery and India Post for this pincode, then book the one you choose. The delivery name, address, pincode and mobile are taken from this order (change them with Edit address / mobile above, before booking). COD orders are booked as Cash on Delivery for the order total.</p>
              </>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-2">
                  <div><label htmlFor="sw-c" className="block text-[10px] font-bold text-slate-500 mb-0.5">Courier</label><input id="sw-c" value={ship.courier} onChange={(e) => setShip({ ...ship, courier: e.target.value })} className={inp} placeholder="e.g. India Post" /></div>
                  <div><label htmlFor="sw-t" className="block text-[10px] font-bold text-slate-500 mb-0.5">Tracking number</label><input id="sw-t" value={ship.trackingId} onChange={(e) => setShip({ ...ship, trackingId: e.target.value })} className={inp} /></div>
                  <div><label htmlFor="sw-f" className="block text-[10px] font-bold text-slate-500 mb-0.5">Freight Rs. (optional)</label><input id="sw-f" type="number" min={0} step="0.01" value={ship.freight} onChange={(e) => setShip({ ...ship, freight: e.target.value })} className={inp} /></div>
                </div>
                <div className="flex items-center gap-3">
                  <button onClick={saveTracking} disabled={!ship.courier.trim() || !ship.trackingId.trim() || busy === "track"} className={`${btn} text-white bg-indigo-600 hover:bg-indigo-700`}>Save tracking</button>
                  <button onClick={() => setManual(false)} className="text-xs font-bold text-slate-600 hover:underline">Back to Delhivery booking</button>
                </div>
              </>
            )}
          </div>
        ) : <div className="text-xs text-slate-500">No shipment was made.</div>}
      </section>
    </div>
  );
}
