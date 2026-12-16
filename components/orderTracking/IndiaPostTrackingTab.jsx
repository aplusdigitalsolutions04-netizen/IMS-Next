"use client";
import React, { useCallback, useEffect, useState } from "react";
import { Loader2, RefreshCw, Truck, CheckCircle, AlertCircle, Printer } from "lucide-react";
import api from "@/lib/client/apiClient";

const fmt = (iso) =>
  iso ? new Date(iso).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" }) : "";

// India Post for one order, read-only: tracking events (newest first), label, and a Refresh button that pulls fresh data from India Post.
export default function IndiaPostTrackingTab({ orderGuid, trackingId: orderTrackingId }) {
  const [shipment, setShipment] = useState(null);
  const [shipmentLoaded, setShipmentLoaded] = useState(false);
  const [tracking, setTracking] = useState(null);
  const [configured, setConfigured] = useState(true);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [labelBusy, setLabelBusy] = useState(false);
  const [error, setError] = useState("");

  const trackingId = shipment?.barcode || orderTrackingId;

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [s, t] = await Promise.all([
        api.get(`/tracking/india-post/shipments?orderGuid=${encodeURIComponent(orderGuid)}`),
        api.get(`/tracking/india-post?orderGuid=${encodeURIComponent(orderGuid)}`),
      ]);
      setShipment(s.data?.shipment || null);
      setTracking(t.data?.tracking || null);
      setConfigured(t.data?.configured !== false);
    } catch (err) {
      setError(err?.response?.data?.message || err.message);
    } finally {
      setLoading(false);
      setShipmentLoaded(true);
    }
  }, [orderGuid]);

  useEffect(() => { if (orderGuid) load(); }, [orderGuid, load]);

  const refresh = async () => {
    setRefreshing(true);
    setError("");
    try {
      const res = await api.post("/tracking/india-post", { orderGuid });
      setTracking(res.data?.tracking || null);
    } catch (err) {
      setError(err?.response?.data?.message || err.message);
    } finally {
      setRefreshing(false);
    }
  };

  const openLabel = async () => {
    setLabelBusy(true);
    setError("");
    try {
      const res = await api.get(`/tracking/india-post/label?orderGuid=${encodeURIComponent(orderGuid)}`, { responseType: "blob" });
      window.open(URL.createObjectURL(new Blob([res.data], { type: "application/pdf" })), "_blank", "noopener");
    } catch (err) {
      // With responseType blob the JSON error body arrives as a Blob.
      let msg = err?.response?.data?.message || err.message;
      if (err?.response?.data instanceof Blob) {
        try { msg = JSON.parse(await err.response.data.text()).message || msg; } catch { /* keep msg */ }
      }
      setError(msg);
    } finally {
      setLabelBusy(false);
    }
  };

  if (!shipmentLoaded) return <p className="text-xs text-slate-400">Loading…</p>;

  // Shipments are created from Dispatch > Update Logistics; this tab only shows what exists.
  if (!trackingId) return <p className="text-xs text-slate-500">No India Post tracking ID on this order yet. Create the shipment from the Dispatch tab.</p>;

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="min-w-0">
          <p className="text-xs font-bold text-slate-700 flex items-center gap-1.5"><Truck size={13} /> India Post tracking</p>
          <p className="text-[11px] text-slate-500 font-mono truncate">
            {trackingId}{shipment?.tariff != null ? ` · ₹${shipment.tariff}` : ""}{shipment?.weight ? ` · ${shipment.weight} g` : ""}
          </p>
        </div>
        <div className="flex gap-2">
          {shipment && (
            <button
              onClick={openLabel}
              disabled={labelBusy}
              className="px-3 py-1.5 rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50 text-xs font-bold flex items-center gap-1.5 disabled:opacity-50"
            >
              {labelBusy ? <Loader2 size={13} className="animate-spin" /> : <Printer size={13} />} Print label
            </button>
          )}
          <button
            onClick={refresh}
            disabled={refreshing || !configured}
            className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center gap-1.5 disabled:opacity-50"
          >
            {refreshing ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />} Refresh tracking
          </button>
        </div>
      </div>

      {!configured && <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg p-2">India Post is not configured on this server (INDIAPOST_USERNAME / INDIAPOST_PASSWORD).</p>}
      {error && <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg p-2 flex items-center gap-1.5"><AlertCircle size={13} /> {error}</p>}
      {loading && <p className="text-xs text-slate-400">Loading…</p>}

      {!loading && tracking && !tracking.found && (
        <p className="text-xs text-slate-500">
          India Post has no record of this article yet{tracking.error ? ` (${tracking.error})` : ""}.
          {shipment ? " Tracking starts once the parcel is received at the booking office." : " It must be booked under our India Post customer ID."}
        </p>
      )}
      {!loading && !tracking && configured && <p className="text-xs text-slate-500">Not fetched yet. Press Refresh tracking.</p>}

      {tracking?.found && (
        <>
          {tracking.delivered && <p className="text-xs font-bold text-emerald-700 flex items-center gap-1.5"><CheckCircle size={13} /> Delivered</p>}
          {tracking.returned && <p className="text-xs font-bold text-red-700 flex items-center gap-1.5"><AlertCircle size={13} /> Returned to sender</p>}
          <ol className="relative border-l border-slate-200 ml-1.5 space-y-3">
            {tracking.events.map((e, i) => (
              <li key={`${e.at}-${i}`} className="ml-4">
                <span className={`absolute -left-[5px] w-2.5 h-2.5 rounded-full ${i === 0 ? "bg-indigo-600" : "bg-slate-300"}`} />
                <p className="text-xs font-semibold text-slate-800">{e.event}{e.rts ? " (RTS)" : ""}</p>
                <p className="text-[11px] text-slate-500">{[e.office, fmt(e.at)].filter(Boolean).join(" · ")}</p>
                {e.remarks && <p className="text-[11px] text-slate-400">{e.remarks}</p>}
              </li>
            ))}
          </ol>
          <p className="text-[10px] text-slate-400">Last checked {fmt(tracking.syncedAt)}</p>
        </>
      )}
    </div>
  );
}
