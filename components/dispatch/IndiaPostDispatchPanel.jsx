"use client";
import CourierAccountGate from "@/components/common/CourierAccountGate";
import React, { useEffect, useState } from "react";
import { Loader2, Package, Printer, ChevronDown, ChevronUp } from "lucide-react";
import api from "@/lib/client/apiClient";
import CreateIndiaPostShipment from "@/components/orderTracking/CreateIndiaPostShipment";

// Shown in Dispatch > Update Logistics when the courier is India Post: create the shipment (barcode becomes the tracking ID)
// and print its label. Tracking events are read-only in Order Processing.
export default function IndiaPostDispatchPanel({ orderGuid, item, suggested, trackingId, disabled, onCreated, onReleased }) {
  const [shipment, setShipment] = useState(null);
  const [loaded, setLoaded] = useState(false);
  const [open, setOpen] = useState(false);
  const [labelBusy, setLabelBusy] = useState(false);
  const [error, setError] = useState("");
  const [releasing, setReleasing] = useState(false);

  useEffect(() => {
    if (!orderGuid) return;
    api.get(`/tracking/india-post/shipments?orderGuid=${encodeURIComponent(orderGuid)}`)
      .then((r) => setShipment(r.data?.shipment || null))
      .catch(() => {})
      .finally(() => setLoaded(true));
  }, [orderGuid]);

  const openLabel = async () => {
    setLabelBusy(true);
    setError("");
    try {
      const res = await api.get(`/tracking/india-post/label?orderGuid=${encodeURIComponent(orderGuid)}`, { responseType: "blob" });
      window.open(URL.createObjectURL(new Blob([res.data], { type: "application/pdf" })), "_blank", "noopener");
    } catch (err) {
      let msg = err?.response?.data?.message || err.message;
      if (err?.response?.data instanceof Blob) {
        try { msg = JSON.parse(await err.response.data.text()).message || msg; } catch { /* keep msg */ }
      }
      setError(msg);
    } finally {
      setLabelBusy(false);
    }
  };

  // The parcel was cancelled on the India Post portal: bring IMS in step so the order can be booked again (the old barcode stays used).
  const release = async () => {
    const reason = window.prompt(`Cancel the shipment ${shipment.barcode} here?

Do this ONLY after it is cancelled at the India Post portal. The old barcode is not used again; the order can then be booked with a new one.

Reason (optional):`, "");
    if (reason === null) return;
    setReleasing(true);
    setError("");
    try {
      await api.post("/tracking/india-post/release", { orderGuid, reason });
      setShipment(null);
      onReleased?.();
    } catch (err) {
      setError(err?.response?.data?.message || err.message);
    } finally {
      setReleasing(false);
    }
  };

  if (!loaded) return null;

  if (shipment) {
    return (
      <div className="p-3 bg-indigo-50 border border-indigo-100 rounded-2xl text-xs flex items-center justify-between gap-3 flex-wrap">
        <div className="min-w-0">
          <p className="font-bold text-indigo-700 flex items-center gap-1.5"><Package size={13} /> India Post shipment created</p>
          <p className="text-slate-500 font-mono">{shipment.barcode} · {shipment.weight} g{shipment.tariff != null ? ` · ₹${shipment.tariff}` : ""}</p>
          {error && <p className="text-red-600 mt-1">{error}</p>}
        </div>
        <button type="button" onClick={openLabel} disabled={labelBusy}
          className="px-3 py-2 rounded-xl text-xs font-bold bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50 flex items-center gap-1.5">
          {labelBusy ? <Loader2 size={13} className="animate-spin" /> : <Printer size={13} />} Print label
        </button>
        {!disabled && (
          <button type="button" onClick={release} disabled={releasing}
            title="Use after the shipment is cancelled on the India Post portal"
            className="px-3 py-2 rounded-xl text-xs font-bold bg-white border border-amber-300 text-amber-700 hover:bg-amber-50 disabled:opacity-50 flex items-center gap-1.5">
            {releasing ? <Loader2 size={13} className="animate-spin" /> : null} Cancelled at India Post - book again
          </button>
        )}
      </div>
    );
  }

  // A tracking ID typed in by hand means the parcel was booked elsewhere: nothing to create here.
  if (trackingId) return null;

  return (
    <div className="p-3 bg-indigo-50/50 border border-indigo-100 rounded-2xl">
      <button type="button" onClick={() => setOpen((v) => !v)} disabled={disabled}
        className="w-full flex items-center justify-between text-xs font-bold text-indigo-700 disabled:opacity-50">
        <span className="flex items-center gap-1.5"><Package size={13} /> Create India Post shipment</span>
        {open ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
      </button>
      {open && (
        <div className="mt-3">
          <CourierAccountGate provider="indiapost">
            <CreateIndiaPostShipment
              orderGuid={orderGuid}
              item={item}
              suggested={suggested}
              onCreated={(s) => { setShipment({ barcode: s.barcode, tariff: s.tariff, weight: null }); setOpen(false); onCreated?.(s); }}
            />
          </CourierAccountGate>
        </div>
      )}
    </div>
  );
}
