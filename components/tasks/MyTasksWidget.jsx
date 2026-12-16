"use client";
import React, { useEffect, useState } from "react";
import { ListChecks, AlertTriangle, Clock, ChevronRight, CheckCircle2 } from "lucide-react";
import { tasksService } from "@/lib/services/tasksService";
import WidgetShell, { WidgetSkeleton, WidgetRow, Chip } from "@/components/dashboard/WidgetShell";

// Highlight a task whose deadline is within the next 2 days (and not yet past, not done).
const SOON_MS = 2 * 86400000;
const isDueSoon = (t) => {
  if (!t || t.isDone || t.effectiveStatus === "Overdue" || !t.deadline) return false;
  const d = new Date(String(t.deadline).replace(" ", "T"));
  if (isNaN(d.getTime())) return false;
  const left = d.getTime() - Date.now();
  return left > 0 && left <= SOON_MS;
};

const fmtDeadline = (v) => {
  if (!v) return null;
  const d = new Date(v);
  if (isNaN(d.getTime())) return null;
  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short" });
};

// Small "what's on my plate" card for the dashboard — top upcoming/overdue
// tasks assigned to the current user. Full detail and every action (status
// change, assigning, deleting) lives on the Tasks page; this is read-mostly.
// Always shown once loaded (with an "all caught up" state), so it's clear
// the card exists even when nothing is pending.
export default function MyTasksWidget({ onNavigate }) {
  const [tasks, setTasks] = useState([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    tasksService.getTasks("mine")
      .then((data) => setTasks(data))
      .catch(() => setFailed(true))
      .finally(() => setLoading(false));
  }, []);

  if (loading) {
    return <WidgetSkeleton />;
  }
  if (failed) return null;

  // isDone comes from the Status master's "terminal" flag (not a hardcoded "Done").
  const open = tasks.filter((t) => !t.isDone);
  const overdueCount = open.filter((t) => t.effectiveStatus === "Overdue").length;
  const soonCount = open.filter(isDueSoon).length;
  // most urgent first: overdue, then due within 2 days, then the rest
  const rank = (t) => (t.effectiveStatus === "Overdue" ? 0 : isDueSoon(t) ? 1 : 2);
  const shown = [...open].sort((a, b) => rank(a) - rank(b)).slice(0, 5);

  return (
    <WidgetShell
      icon={ListChecks}
      tone="indigo"
      title="My Tasks"
      chips={<>
        {open.length > 0 && <Chip>{open.length} pending</Chip>}
        {overdueCount > 0 && <Chip tone="rose">{overdueCount} overdue</Chip>}
        {soonCount > 0 && <Chip tone="amber">{soonCount} due soon</Chip>}
      </>}
      actionLabel="View all"
      onAction={() => onNavigate("tasks")}
    >
      {shown.length === 0 ? (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-100 bg-emerald-50 px-3.5 py-3 text-xs font-semibold text-emerald-700">
          <CheckCircle2 size={15} className="shrink-0" /> You&apos;re all caught up — no pending tasks.
        </div>
      ) : (
        <div className="space-y-2">
          {shown.map((t) => {
            const overdue = t.effectiveStatus === "Overdue";
            const soon = isDueSoon(t);
            return (
              <WidgetRow key={t.guid} state={overdue ? "late" : soon ? "soon" : "normal"} onClick={() => onNavigate("tasks")}>
                <span className="flex min-w-0 items-center gap-2">
                  {overdue ? <AlertTriangle size={14} className="shrink-0" /> : <Clock size={14} className={`shrink-0 ${soon ? "text-amber-600" : "text-slate-400"}`} />}
                  <span className="truncate">{t.title}</span>
                </span>
                {t.deadline && <span className="shrink-0 rounded-full bg-white/80 px-2 py-0.5 text-[11px] font-bold">{fmtDeadline(t.deadline)}</span>}
              </WidgetRow>
            );
          })}
          {open.length > shown.length && (
            <button type="button" onClick={() => onNavigate("tasks")} className="w-full pt-1 text-center text-[11px] font-bold text-slate-400 transition-colors hover:text-indigo-600">
              +{open.length - shown.length} more
            </button>
          )}
        </div>
      )}
    </WidgetShell>
  );

}
