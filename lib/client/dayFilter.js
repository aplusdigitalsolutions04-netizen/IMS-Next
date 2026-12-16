"use client";
import { useEffect, useState } from "react";
import api from "@/lib/client/apiClient";

// Shared "time filter" (Today / Last 7 Days / ... / Custom) used on the Dashboard and every list page it links to (Order Processing,
// Billing, Dispatch, Stock In, Damaged), so a period picked on one screen means the same thing everywhere.
//
// The list of options is NOT written here: it is saved in the database and edited in Settings > Time Filter (same for every company).
// Only "Custom" (two dates picked on the screen) is fixed, and is always the last choice.
export const CUSTOM_OPTION = { key: "custom", label: "Custom", kind: "custom", days: null };

// What each kind of option means (used by the Settings page to explain them).
export const KIND_LABELS = {
  all: "All time (no filter)",
  today: "Today",
  yesterday: "Yesterday",
  days: "Last N days (including today)",
  this_month: "This month",
  last_month: "Last month",
  this_year: "This calendar year",
  this_fy: "This financial year (Apr - Mar)",
  last_fy: "Last financial year",
};

// ---- the saved list, loaded once and shared by every screen
let saved = null; // [{ key, label, kind, days }] once loaded
let inflight = null;
const listeners = new Set();
const notify = () => listeners.forEach((fn) => fn());

export function loadDayFilterOptions(force = false) {
  if (saved && !force) return Promise.resolve(saved);
  if (!inflight || force) {
    inflight = api.get("/day-filter-options")
      .then((r) => { saved = Array.isArray(r.data?.options) ? r.data.options : []; notify(); return saved; })
      .catch(() => saved || [])
      .finally(() => { inflight = null; });
  }
  return inflight;
}

/** Call after the Settings page saved a new list, so every screen shows it at once. */
export function setDayFilterOptions(list) { saved = list; notify(); }

/** The options for a dropdown: the saved ones, then Custom. */
export function useDayFilterOptions() {
  const [, tick] = useState(0);
  useEffect(() => {
    const fn = () => tick((n) => n + 1);
    listeners.add(fn);
    loadDayFilterOptions();
    return () => { listeners.delete(fn); };
  }, []);
  return [...(saved || []), CUSTOM_OPTION];
}

// ---- turning an option into dates
function atStart(d) { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; }
function atEnd(d) { const x = new Date(d); x.setHours(23, 59, 59, 999); return x; }

/** { start, end } for a saved option, or null for "all time". */
export function rangeOfOption(opt) {
  const now = new Date();
  const today = atStart(now);
  switch (opt?.kind) {
    case "today": return { start: today, end: atEnd(now) };
    case "yesterday": { const y = new Date(today); y.setDate(y.getDate() - 1); return { start: y, end: atEnd(y) }; }
    case "days": { const s = new Date(today); s.setDate(s.getDate() - (Math.max(1, Number(opt.days) || 1) - 1)); return { start: s, end: atEnd(now) }; }
    case "this_month": return { start: new Date(now.getFullYear(), now.getMonth(), 1), end: atEnd(now) };
    case "last_month": return { start: new Date(now.getFullYear(), now.getMonth() - 1, 1), end: atEnd(new Date(now.getFullYear(), now.getMonth(), 0)) };
    case "this_year": return { start: new Date(now.getFullYear(), 0, 1), end: atEnd(now) };
    case "this_fy": { const y = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1; return { start: new Date(y, 3, 1), end: atEnd(now) }; }
    case "last_fy": { const y = (now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1) - 1; return { start: new Date(y, 3, 1), end: atEnd(new Date(y + 1, 2, 31)) }; }
    default: return null; // "all"
  }
}

// Until the saved list has arrived, the options the app always had before this was editable are understood by their old keys, so a
// page opened with ?day=last7 (a Dashboard link) or a default of "today" still works on the very first render.
const OLD_KEYS = {
  all: { kind: "all" }, today: { kind: "today" }, yesterday: { kind: "yesterday" },
  last7: { kind: "days", days: 7 }, last30: { kind: "days", days: 30 }, last60: { kind: "days", days: 60 }, last365: { kind: "days", days: 365 },
};

// Returns {start, end} for the chosen key, or null for "all" (meaning: don't filter).
export function getDayFilterRange(key, customStart, customEnd) {
  if (!key) return null;
  if (key === "custom") {
    const start = new Date(); start.setHours(0, 0, 0, 0);
    const end = new Date(); end.setHours(23, 59, 59, 999);
    if (customStart) { const s = new Date(customStart); if (!Number.isNaN(s.getTime())) start.setTime(atStart(s).getTime()); }
    if (customEnd) { const e = new Date(customEnd); if (!Number.isNaN(e.getTime())) end.setTime(atEnd(e).getTime()); }
    return { start, end };
  }
  const opt = (saved || []).find((o) => o.key === key) || OLD_KEYS[key];
  return opt ? rangeOfOption(opt) : null;
}

// Convenience predicate — pass any date-ish value (string/Date), get back whether it falls inside the resolved range.
// `range` is the object returned by getDayFilterRange (or null, meaning "no filter, always true").
export function isWithinDayFilter(dateVal, range) {
  if (!range) return true;
  if (!dateVal) return false;
  const d = new Date(dateVal);
  if (Number.isNaN(d.getTime())) return false;
  return d >= range.start && d <= range.end;
}

// Builds the query-string fragment a dashboard card click should append so the destination page opens pre-filtered to the same period,
// e.g. buildDayFilterQuery("last7") -> "day=last7", or "" for "all"/unset.
export function buildDayFilterQuery(dayFilter, customStart, customEnd) {
  if (!dayFilter || dayFilter === "all") return "";
  const params = new URLSearchParams({ day: dayFilter });
  if (dayFilter === "custom") {
    if (customStart) params.set("start", customStart);
    if (customEnd) params.set("end", customEnd);
  }
  return params.toString();
}
