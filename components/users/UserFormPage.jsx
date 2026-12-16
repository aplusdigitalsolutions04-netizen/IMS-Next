"use client";
import React, { useState, useEffect, useRef, useMemo } from "react";
import Swal from "sweetalert2";
import {
  Shield, UserPlus, Save, Loader2, User, Mail, Phone, Lock, XCircle, Building2,
  X, Eye, EyeOff, Globe, SlidersHorizontal,
} from "lucide-react";
import { printerService } from "@/lib/services/api";
import { INITIAL_FORM } from "./constants";
import { ADMIN_ROLE_ID } from "@/lib/client/rbac";
import CustomAccess, { EMPTY_OVERRIDES } from "./CustomAccess";
import { Toggle } from "./parts";

const inputCls = "w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-sm font-medium text-slate-800 outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 transition-all placeholder:text-slate-300";
const inputIconCls = `${inputCls} pl-9`;
const labelCls = "text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1 block";

const Section = ({ icon: Icon, title, hint, children }) => (
  <section className="rounded-2xl border border-slate-200 bg-white">
    <div className="flex items-start gap-3 px-5 pt-4 pb-3 border-b border-slate-100">
      <span className="w-8 h-8 rounded-lg bg-indigo-50 border border-indigo-100 flex items-center justify-center shrink-0">
        <Icon size={15} className="text-indigo-600" />
      </span>
      <div className="min-w-0">
        <h3 className="text-sm font-black text-slate-800">{title}</h3>
        {hint && <p className="text-xs text-slate-500 mt-0.5">{hint}</p>}
      </div>
    </div>
    <div className="px-5 py-4">{children}</div>
  </section>
);

const Field = ({ id, label, required, hint, icon: Icon, children }) => (
  <div>
    <label htmlFor={id} className={labelCls}>
      {label}{required && <span className="text-rose-500"> *</span>}
      {hint && <span className="normal-case font-medium text-slate-400"> — {hint}</span>}
    </label>
    <div className="relative">
      {Icon && <Icon size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" aria-hidden="true" />}
      {children}
    </div>
  </div>
);

// Add / edit user, shown as a right-side drawer (the shared drawer look comes
// from the "Drawers" block in globals.css + components/common/DrawerTheme.jsx).
export default function UserFormPage({ currentUser, onCurrentUserUpdate, editUser, onClose, onSaved }) {
  const [roles, setRoles] = useState([]);
  const [rolesLoading, setRolesLoading] = useState(true);
  const [companies, setCompanies] = useState([]);
  const [companiesLoading, setCompaniesLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  // an account whose username is its email (everyone who signed up): the username follows the email
  const emailStyle = !!editUser && !!editUser.email && String(editUser.username || "").toLowerCase() === String(editUser.email).toLowerCase();
  const firstFieldRef = useRef(null);

  const initialForm = useMemo(() => (editUser ? {
    username: editUser.username || "",
    password: "",
    roleId: editUser.role === "Admin" ? ADMIN_ROLE_ID : (editUser.roleId || ""),
    fullName: editUser.fullName || "",
    email: editUser.email || "",
    phone: editUser.phone || "",
    companyIds: Array.isArray(editUser.companyIds) ? editUser.companyIds : [],
    allCompaniesAccess: !!editUser.allCompaniesAccess,
    userType: editUser.userType === "visitor" ? "visitor" : "employee",
    accessOverrides: { ...EMPTY_OVERRIDES, ...(editUser.accessOverrides || {}) },
  } : { ...INITIAL_FORM, companyIds: [], allCompaniesAccess: false, accessOverrides: { ...EMPTY_OVERRIDES } }), [editUser]);
  const [form, setForm] = useState(initialForm);
  const dirty = JSON.stringify(form) !== JSON.stringify(initialForm);

  useEffect(() => {
    printerService.getRoles()
      .then((data) => setRoles(Array.isArray(data) ? data : []))
      .catch(() => setRoles([]))
      .finally(() => setRolesLoading(false));
    printerService.getCompanies()
      .then((data) => { if (Array.isArray(data)) setCompanies(data); })
      .catch(() => {})
      .finally(() => setCompaniesLoading(false));
    firstFieldRef.current?.focus();
  }, []);

  // Custom (per-user) access is Admin-only — the API rejects it from anyone else.
  const isAdminEditor = currentUser?.role === "Admin";
  const selectedRole = roles.find((r) => r.guid === form.roleId) || null;
  const isAdminRole = form.roleId === ADMIN_ROLE_ID;

  const set = (patch) => setForm((prev) => ({ ...prev, ...patch }));
  const toggleCompany = (guid) => {
    setForm((prev) => ({
      ...prev,
      companyIds: prev.companyIds.includes(guid) ? prev.companyIds.filter((c) => c !== guid) : [...prev.companyIds, guid],
    }));
  };
  const activeCompanies = companies.filter((c) => c.isActive);
  const allPicked = activeCompanies.length > 0 && activeCompanies.every((c) => form.companyIds.includes(c.guid));

  const requestClose = async () => {
    if (submitting) return;
    if (dirty) {
      const ok = await Swal.fire({ title: "Discard changes?", text: "You have unsaved changes on this user.", icon: "warning", showCancelButton: true, confirmButtonText: "Discard", cancelButtonText: "Keep editing", confirmButtonColor: "#EF4444" });
      if (!ok.isConfirmed) return;
    }
    onClose?.();
  };

  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape" && !Swal.isVisible()) requestClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const handleSave = async (e) => {
    e?.preventDefault();
    if (!form.roleId) {
      setError("Choose a role for this member.");
      return;
    }
    if (!editUser && !form.allCompaniesAccess && form.companyIds.length === 0) {
      setError("Assign at least one company to this user, or they won't be able to log in.");
      return;
    }
    setSubmitting(true);
    setError("");
    try {
      const payload = { ...form };
      if (!isAdminEditor || form.roleId === ADMIN_ROLE_ID) delete payload.accessOverrides;
      let saved = null;
      if (editUser) {
        const result = await printerService.updateUser(editUser.id, payload);
        saved = result?.user || null;
        if (saved && currentUser && String(saved.id) === String(currentUser.id)) {
          onCurrentUserUpdate?.(saved);
        }
      } else {
        const result = await printerService.createUser(payload);
        saved = result?.user || null;
      }
      onSaved?.(saved);
    } catch (err) {
      setError(err.message || "Unable to save. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[200] bg-slate-900/40 backdrop-blur-sm" onMouseDown={(e) => { if (e.target === e.currentTarget) requestClose(); }}>
      <form
        onSubmit={handleSave}
        role="dialog"
        aria-modal="true"
        aria-labelledby="user-drawer-title"
        className="max-w-2xl bg-slate-50 flex flex-col"
      >
        {/* Header (restyled by DrawerTheme) */}
        <div className="flex items-center justify-between gap-3 px-5 py-3 shrink-0">
          <h2 id="user-drawer-title" className="flex items-center gap-2 text-base font-extrabold">
            {editUser ? <Save size={16} /> : <UserPlus size={16} />}
            {editUser ? `Edit user — @${editUser.username}` : "Add team member"}
          </h2>
          <button type="button" onClick={requestClose} aria-label="Close" className="p-1.5 rounded-lg"><X size={16} /></button>
        </div>

        <div className="flex-1 p-5 space-y-4">
          <Section icon={User} title="Profile" hint="Who this person is and how they log in.">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-4">
              <Field id="u-username" label="Username" required hint={emailStyle ? "this is the email; it changes when the email changes" : undefined} icon={User}>
                <input id="u-username" ref={firstFieldRef} type="text" required autoComplete="off" value={form.username} readOnly={emailStyle}
                  onChange={(e) => set({ username: e.target.value })} className={`${inputIconCls} ${emailStyle ? "bg-slate-100 text-slate-500" : ""}`} placeholder="e.g. john_doe" />
              </Field>
              <Field id="u-fullname" label="Full name">
                <input id="u-fullname" type="text" value={form.fullName} onChange={(e) => set({ fullName: e.target.value })} className={inputCls} placeholder="John Doe" />
              </Field>
              <Field id="u-password" label="Password" required={!editUser} hint={editUser ? "leave blank to keep current" : undefined} icon={Lock}>
                <input id="u-password" type={showPassword ? "text" : "password"} autoComplete="new-password" required={!editUser} value={form.password}
                  onChange={(e) => set({ password: e.target.value })} className={`${inputIconCls} pr-10`} placeholder="••••••••" />
                <button type="button" onClick={() => setShowPassword((v) => !v)} aria-label={showPassword ? "Hide password" : "Show password"}
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded-md text-slate-400 hover:text-slate-700">
                  {showPassword ? <EyeOff size={14} /> : <Eye size={14} />}
                </button>
              </Field>
              <Field id="u-email" label="Email" icon={Mail}>
                <input id="u-email" type="email" value={form.email} onChange={(e) => set(emailStyle ? { email: e.target.value, username: e.target.value.trim().toLowerCase() } : { email: e.target.value })} className={inputIconCls} placeholder="john@example.com" />
              </Field>
              <Field id="u-phone" label="Phone" icon={Phone}>
                <input id="u-phone" type="tel" value={form.phone} onChange={(e) => set({ phone: e.target.value })} className={inputIconCls} placeholder="+91 98765…" />
              </Field>
              <Field id="u-type" label="Person type" hint={form.userType === "visitor" ? "logs in with the password only, never an OTP" : "logs in with the OTP too, when the login OTP is on. A role named Visitor is always a visitor."}>
                <select id="u-type" value={form.userType} onChange={(e) => set({ userType: e.target.value })} className={inputCls}>
                  <option value="employee">Employee</option>
                  <option value="visitor">Visitor (came to ask for details)</option>
                </select>
              </Field>
            </div>
          </Section>

          <Section icon={Shield} title="Role & companies" hint="The role decides what this member can see and do. Companies decide where they can log in.">
            <div className="space-y-5">
              <div>
                <label htmlFor="u-role" className={labelCls}>Role <span className="text-rose-500">*</span></label>
                {rolesLoading ? (
                  <div className="flex items-center gap-2 text-sm text-slate-400"><Loader2 size={14} className="animate-spin" /> Loading roles…</div>
                ) : (
                  <>
                    <select id="u-role" value={form.roleId} onChange={(e) => set({ roleId: e.target.value })} className={inputCls}>
                      <option value="">Choose a role…</option>
                      <option value={ADMIN_ROLE_ID}>Administrator (full access)</option>
                      {roles.map((r) => <option key={r.guid} value={r.guid}>{r.name}</option>)}
                    </select>
                    <p className="text-xs text-slate-500 mt-1.5">
                      {isAdminRole
                        ? "Administrators can open every page and perform every action."
                        : selectedRole
                          ? `${(selectedRole.permissions || []).length} pages · ${(selectedRole.editPermissions || []).length} extra actions in this role. Change them in Manage Roles.`
                          : roles.length === 0
                            ? "No roles created yet — create one in Manage Roles before adding non-Admin members."
                            : "Pick the role this member belongs to."}
                    </p>
                  </>
                )}
              </div>

              <div>
                <div className="flex items-center justify-between gap-4 p-3 rounded-xl bg-indigo-50/60 border border-indigo-100">
                  <div className="min-w-0">
                    <p id="u-allco-label" className="text-sm font-bold text-slate-800 flex items-center gap-1.5"><Globe size={14} className="text-indigo-600" /> All companies</p>
                    <p className="text-xs text-slate-500 mt-0.5">Also covers any company created later — no need to re-assign.</p>
                  </div>
                  <Toggle checked={form.allCompaniesAccess} onChange={(v) => set({ allCompaniesAccess: v })} label="Full access to all companies" />
                </div>

                {form.allCompaniesAccess ? (
                  <p className="text-xs text-slate-400 italic mt-3">Individual company selection is skipped — this member can log into every company.</p>
                ) : (
                  <div className="mt-3">
                    <div className="flex items-center justify-between mb-2">
                      <p className={labelCls + " mb-0"}>Companies this member can log into {!editUser && <span className="text-rose-500">*</span>}</p>
                      {activeCompanies.length > 1 && (
                        <button type="button" onClick={() => set({ companyIds: allPicked ? [] : activeCompanies.map((c) => c.guid) })} className="text-[11px] font-bold text-indigo-600 hover:underline">
                          {allPicked ? "Clear all" : "Select all"}
                        </button>
                      )}
                    </div>
                    {companiesLoading ? (
                      <div className="flex items-center gap-2 text-sm text-slate-400"><Loader2 size={14} className="animate-spin" /> Loading companies…</div>
                    ) : companies.length === 0 ? (
                      <p className="text-sm text-slate-400 italic">No companies found — add one in Company Master first.</p>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {companies.map((c) => {
                          const checked = form.companyIds.includes(c.guid);
                          return (
                            <label key={c.guid} className={`flex items-center gap-2.5 px-3 py-2 rounded-xl border text-sm font-semibold cursor-pointer transition-colors focus-within:ring-2 focus-within:ring-indigo-400 ${
                              checked ? "bg-indigo-50 border-indigo-300 text-indigo-700"
                                : !c.isActive ? "border-slate-100 bg-slate-50 text-slate-300 cursor-not-allowed"
                                : "border-slate-200 text-slate-600 hover:bg-slate-50"}`}>
                              <input type="checkbox" className="accent-indigo-600 w-4 h-4" checked={checked} disabled={!c.isActive} onChange={() => toggleCompany(c.guid)} />
                              <Building2 size={14} className="shrink-0" aria-hidden="true" />
                              <span className="truncate">{c.name}</span>
                              {!c.isActive && <span className="ml-auto text-[10px] uppercase font-bold">Inactive</span>}
                            </label>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          </Section>

          {isAdminEditor && !isAdminRole && (
            <Section icon={SlidersHorizontal} title="Access flags (this user only)" hint="The role gives the base access. Add extra access, or block something, for just this user. Changes apply to them within seconds of saving.">
              <CustomAccess
                role={selectedRole}
                overrides={form.accessOverrides}
                onChange={(next) => set({ accessOverrides: next })}
              />
            </Section>
          )}
        </div>

        {/* Sticky footer */}
        <div className="sticky bottom-0 shrink-0 bg-white border-t border-slate-200 px-5 py-3 space-y-2">
          {error && (
            <div role="alert" className="flex items-center gap-2 px-3 py-2 bg-rose-50 border border-rose-200 rounded-xl text-rose-700 text-sm font-medium">
              <XCircle size={16} className="shrink-0" /> {error}
            </div>
          )}
          <div className="flex items-center justify-between gap-3">
            <span className="text-[11px] font-semibold text-amber-700">{dirty ? "Unsaved changes" : ""}</span>
            <div className="flex items-center gap-2">
              <button type="button" onClick={requestClose} className="px-4 py-2 rounded-xl border border-slate-200 text-slate-600 text-sm font-semibold hover:bg-slate-100">Cancel</button>
              <button type="submit" disabled={submitting}
                className="flex items-center gap-2 px-5 py-2 rounded-xl bg-slate-900 text-white text-sm font-bold hover:bg-slate-800 disabled:opacity-70 shadow-lg shadow-slate-900/20">
                {submitting ? <Loader2 size={15} className="animate-spin" /> : editUser ? <Save size={15} /> : <UserPlus size={15} />}
                {editUser ? "Save changes" : "Create account"}
              </button>
            </div>
          </div>
        </div>
      </form>
    </div>
  );
}
