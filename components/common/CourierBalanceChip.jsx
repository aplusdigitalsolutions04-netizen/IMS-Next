"use client";
import React, { useEffect, useState } from "react";
import api from "@/lib/client/apiClient";

// Courier account balance for the booking forms. `url` is the balance route of the courier; `refreshKey` re-reads it (e.g. after a
// shipment is created). Shows nothing until a Balance API path is set in Courier Settings.
export default function CourierBalanceChip({ url, refreshKey, className = "" }) {
  const [b, setB] = useState(null);
  useEffect(() => {
    let alive = true;
    api.get(url)
      .then((r) => { if (alive) setB(r.data?.configured ? r.data : null); })
      .catch(() => { if (alive) setB(null); });
    return () => { alive = false; };
  }, [url, refreshKey]);
  if (!b) return null;
  if (b.balance == null) return <span className={`text-[11px] text-amber-700 ${className}`}>Balance: {b.error || "not available"}</span>;
  const low = b.minBalance > 0 && b.balance < b.minBalance;
  return (
    <span className={`inline-flex flex-wrap items-center gap-2 ${className}`}>
      <span className={`rounded-full px-3 py-1 text-xs font-bold ring-1 ${low ? "bg-rose-50 text-rose-700 ring-rose-200" : "bg-emerald-50 text-emerald-700 ring-emerald-200"}`}>
        Balance: ₹{Number(b.balance).toLocaleString("en-IN")}
      </span>
      {low && <span className="text-[11px] font-semibold text-rose-600">Below the minimum ₹{Number(b.minBalance).toLocaleString("en-IN")} - shipments are blocked until you recharge.</span>}
    </span>
  );
}
