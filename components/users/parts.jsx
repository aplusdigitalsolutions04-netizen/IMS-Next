"use client";
import React from "react";
import { roleConfigFor } from "./constants";

export const RoleBadge = ({ role, label, size = "sm" }) => {
  const cfg = roleConfigFor(role);
  return (
    <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full font-bold border whitespace-nowrap ${cfg.bg} ${cfg.text} ${cfg.border} ${size === "sm" ? "text-[10px] uppercase tracking-wider" : "text-xs"}`}>
      <span className={`w-1.5 h-1.5 rounded-full ${cfg.dot}`} />
      {label || role}
    </span>
  );
};

export const Avatar = ({ name, role, size = "md" }) => {
  const cfg = roleConfigFor(role);
  const initials = name ? name.substring(0, 2).toUpperCase() : "?";
  const sz = size === "lg" ? "w-14 h-14 text-xl" : size === "sm" ? "w-8 h-8 text-xs" : "w-11 h-11 text-sm";
  return (
    <div aria-hidden="true" className={`${sz} rounded-full flex items-center justify-center font-extrabold border-2 shrink-0 ${cfg.avatar}`}>
      {initials}
    </div>
  );
};

// Accessible on/off switch. Pass `label` so screen readers announce what it controls.
export const Toggle = ({ checked, onChange, label, disabled }) => (
  <button
    type="button"
    role="switch"
    aria-checked={!!checked}
    aria-label={label}
    disabled={disabled}
    onClick={() => onChange(!checked)}
    className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 transition-colors duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed ${checked ? "bg-indigo-600 border-indigo-600" : "bg-slate-200 border-slate-200"}`}
  >
    <span className={`inline-block h-5 w-5 rounded-full bg-white shadow-md transition-transform duration-200 ${checked ? "translate-x-5" : "translate-x-0"}`} />
  </button>
);

export const DrawerTab = ({ id, label, icon: Icon, active, onClick, badge }) => (
  <button
    type="button"
    onClick={() => onClick(id)}
    className={`flex items-center gap-2 px-4 py-2.5 text-sm font-semibold rounded-lg transition-all whitespace-nowrap ${
      active ? "bg-white text-indigo-700 shadow-sm border border-indigo-100" : "text-slate-500 hover:text-slate-700 hover:bg-white/50"
    }`}
  >
    <Icon size={15} />
    {label}
    {badge != null && (
      <span className={`ml-1 px-1.5 py-0.5 rounded-full text-[10px] font-black ${active ? "bg-indigo-100 text-indigo-700" : "bg-slate-200 text-slate-500"}`}>
        {badge}
      </span>
    )}
  </button>
);

// What state is this account in? There is no separate "disabled" flag in the
// system — an account is either usable, waiting for a role, or has no company.
export const userStatus = (user) => {
  if (user.role === "Admin") return "active";
  if (!user.roleId) return "pending";
  if (!user.allCompaniesAccess && (user.companyIds || []).length === 0) return "nocompany";
  return "active";
};

export const STATUS_META = {
  active:    { label: "Active",            cls: "bg-emerald-50 text-emerald-700 border-emerald-200", dot: "bg-emerald-500" },
  pending:   { label: "Pending approval",  cls: "bg-amber-50 text-amber-700 border-amber-200",       dot: "bg-amber-500" },
  nocompany: { label: "No company access", cls: "bg-rose-50 text-rose-700 border-rose-200",          dot: "bg-rose-500" },
};

export const StatusChip = ({ status }) => {
  const m = STATUS_META[status] || STATUS_META.active;
  return (
    <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border text-[11px] font-bold whitespace-nowrap ${m.cls}`}>
      <span className={`w-1.5 h-1.5 rounded-full ${m.dot}`} />
      {m.label}
    </span>
  );
};

export const formatDate = (value) => {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
};
