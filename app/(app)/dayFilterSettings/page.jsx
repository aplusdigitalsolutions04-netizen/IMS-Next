"use client";
import React from "react";
import DayFilterSettings from "@/components/settings/DayFilterSettings";
import { getStoredUser } from "@/lib/client/auth";

export default function DayFilterSettingsPage() {
  const user = typeof window !== "undefined" ? getStoredUser() : null;
  if (!user) return null;
  if (user.role !== "Admin") return <p className="p-6 text-sm text-slate-500">Only an Admin can change the time filter.</p>;
  return (
    <div className="p-6">
      <h1 className="text-2xl font-extrabold tracking-tight text-slate-800 mb-1">Time Filter</h1>
      <p className="text-sm text-slate-400 mb-4">The options of the time-filter dropdown shown on Dashboard, Order Processing, Billing, Dispatch, Stock In and Damaged.</p>
      <DayFilterSettings />
    </div>
  );
}
