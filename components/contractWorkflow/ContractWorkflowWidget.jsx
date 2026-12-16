"use client";
import React, { useEffect, useState } from "react";
import { Workflow, AlertTriangle, Clock, ChevronRight, CheckCircle2 } from "lucide-react";
import { contractWorkflowService } from "@/lib/services/contractWorkflowService";
import WidgetShell, { WidgetSkeleton, WidgetRow, Chip } from "@/components/dashboard/WidgetShell";

const fmtDue = (v) => (v ? new Date(v).toLocaleDateString("en-IN", { day: "2-digit", month: "short" }) : null);

// Dashboard card: contracts waiting for me, and (for everyone who can see the board) how many contracts are late.
// Details and every action live on the Contract Workflow page.
export default function ContractWorkflowWidget({ onNavigate }) {
  const [mine, setMine] = useState([]);
  const [lateCount, setLateCount] = useState(0);
  const [stage, setStage] = useState(null); // today's Billing / Dispatch numbers
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    Promise.all([contractWorkflowService.list("mine"), contractWorkflowService.list("late")])
      .then(([m, l]) => { setMine(m.data); setLateCount(l.data.length); })
      .catch(() => setFailed(true))
      .finally(() => setLoading(false));
    contractWorkflowService.orderStages().then((r) => setStage(r.stats?.enabled ? r.stats : null)).catch(() => {});
  }, []);

  if (loading) return <WidgetSkeleton />;
  if (failed) return null;

  const myLate = mine.filter((r) => r.isLate).length;
  const shown = mine.slice(0, 5);

  return (
    <WidgetShell
      icon={Workflow}
      tone="violet"
      title="Contract Workflow"
      chips={<>
        {mine.length > 0 && <Chip>{mine.length} with me</Chip>}
        {myLate > 0 && <Chip tone="rose">{myLate} late</Chip>}
        {lateCount > 0 && <Chip tone="amber">{lateCount} late overall</Chip>}
      </>}
      actionLabel="Open"
      onAction={() => onNavigate("contractWorkflow")}
    >
      {stage && (
        <div className="mb-3 grid grid-cols-2 gap-2.5">
          {[["Billing", stage.billing, "bills sent for packing"], ["Dispatch", stage.dispatch, "orders dispatched"]].map(([name, s, what]) => (
            <div key={name} className={`rounded-xl border px-3.5 py-2.5 ${s.late > 0 ? "border-rose-200 bg-rose-50" : "border-slate-200 bg-slate-50"}`} title={`${s.doneToday} ${what} today`}>
              <div className="text-[10px] font-bold uppercase tracking-wide text-slate-400">{name} today</div>
              <div className="text-lg font-black tabular-nums text-slate-800">{s.doneToday}{s.target > 0 ? <span className="text-sm font-bold text-slate-400"> / {s.target}</span> : null}</div>
              <div className="text-[11px] font-semibold text-slate-500">{s.open} waiting{s.late > 0 ? <span className="text-rose-600"> · {s.late} late</span> : null}</div>
            </div>
          ))}
        </div>
      )}

      {shown.length === 0 ? (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-100 bg-emerald-50 px-3.5 py-3 text-xs font-semibold text-emerald-700">
          <CheckCircle2 size={15} className="shrink-0" /> No contract is waiting for you.
        </div>
      ) : (
        <div className="space-y-2">
          {shown.map((r) => (
            <WidgetRow key={r.guid} state={r.isLate ? "late" : "normal"} onClick={() => onNavigate("contractWorkflow")}>
              <span className="flex min-w-0 items-center gap-2">
                {r.isLate ? <AlertTriangle size={14} className="shrink-0" /> : <Clock size={14} className="shrink-0 text-slate-400" />}
                <span className="truncate">{r.contractNumber} - {r.stageName}</span>
              </span>
              {r.dueAt && <span className="shrink-0 rounded-full bg-white/80 px-2 py-0.5 text-[11px] font-bold">{fmtDue(r.dueAt)}</span>}
            </WidgetRow>
          ))}
          {mine.length > shown.length && <p className="pt-1 text-center text-[11px] font-bold text-slate-400">+{mine.length - shown.length} more</p>}
        </div>
      )}
    </WidgetShell>
  );

}
