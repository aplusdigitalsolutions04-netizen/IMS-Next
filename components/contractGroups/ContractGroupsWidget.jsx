"use client";
import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Layers, ChevronRight, BellRing } from "lucide-react";
import { contractGroupsService } from "@/lib/services/contractGroupsService";
import WidgetShell, { WidgetSkeleton, WidgetRow, Chip } from "@/components/dashboard/WidgetShell";

const fmtINR = (n) => `₹${Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;

// Dashboard card for Contract Groups: totals + the groups that have new
// matching contracts/orders waiting. Read-only — adding happens on the group
// page. Renders nothing until at least one group exists.
export default function ContractGroupsWidget() {
  const router = useRouter();
  const [data, setData] = useState(null);

  useEffect(() => {
    contractGroupsService.summary().then(setData).catch(() => {});
  }, []);

  if (!data || data.totals.groups === 0) return null;
  const { totals, groups } = data;
  const withNew = groups.filter((g) => g.newMatches > 0).slice(0, 5);

  return (
    <WidgetShell
      icon={Layers}
      tone="teal"
      title="Contract Groups"
      actionLabel="View all"
      onAction={() => router.push("/contracts/groups")}
    >
      <div className="mb-3 grid grid-cols-4 gap-2">
        {[
          { label: "Groups", value: totals.groups, cls: "bg-indigo-50 text-indigo-700 hover:bg-indigo-100", sub: "text-indigo-500" },
          { label: "Order value", value: fmtINR(totals.totalOrderValue), cls: "bg-emerald-50 text-emerald-700 hover:bg-emerald-100", sub: "text-emerald-500" },
          { label: "Pending dispatch", value: totals.pendingDispatch, cls: "bg-amber-50 text-amber-700 hover:bg-amber-100", sub: "text-amber-500" },
          { label: "New matches", value: totals.newMatches, cls: totals.newMatches > 0 ? "bg-sky-50 text-sky-700 hover:bg-sky-100" : "bg-slate-50 text-slate-600 hover:bg-slate-100", sub: totals.newMatches > 0 ? "text-sky-500" : "text-slate-400" },
        ].map((t) => (
          <button
            key={t.label}
            type="button"
            onClick={() => router.push("/contracts/groups")}
            className={`flex flex-col items-center justify-center min-w-0 gap-1 rounded-xl px-1.5 py-4 text-center transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md active:translate-y-0 ${t.cls}`}
          >
            <span className="max-w-full truncate text-lg font-black tabular-nums leading-none">{t.value}</span>
            <span className={`max-w-full truncate text-[11px] font-bold ${t.sub}`}>{t.label}</span>
          </button>
        ))}
      </div>

      {withNew.length > 0 && (
        <div className="space-y-2">
          <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wide text-slate-400"><BellRing size={12} /> Waiting to be added</div>
          {withNew.map((g) => (
            <WidgetRow key={g.guid} state="new" onClick={() => router.push(`/contracts/groups/${g.guid}`)}>
              <span className="truncate">{g.name}</span>
              <span className="shrink-0 rounded-full border border-indigo-100 bg-white px-2.5 py-0.5 text-[11px] font-bold text-indigo-700">
                {g.newMatches} new{g.newOrders > 0 ? ` (${g.newContracts} contract${g.newContracts !== 1 ? "s" : ""}, ${g.newOrders} order${g.newOrders !== 1 ? "s" : ""})` : ""}
              </span>
            </WidgetRow>
          ))}
        </div>
      )}
    </WidgetShell>
  );

}
