"use client";
import React, { useEffect, useState } from "react";
import { Mail, Plus, Pencil, Trash2, X, Loader2, Save, ShieldCheck, Users as UsersIcon } from "lucide-react";
import Swal from "sweetalert2";
import api from "@/lib/client/apiClient";
import RichTextEditor from "./RichTextEditor";
import { getStoredUser } from "@/lib/client/auth";
import { useCanDelete } from "@/lib/client/useCanDelete";

// "20 Nov 2026, 1:15 pm" - when the account was added; "-" for an account with no date.
function formatAdded(value) {
  if (!value) return "-";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "-";
  const date = d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
  const time = d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", hour12: true }).toLowerCase();
  return `${date}, ${time}`;
}

const EMPTY_FORM = {
  guid: null,
  companyGuid: "",
  purpose: "general",
  accountName: "",
  smtpHost: "",
  smtpPort: 587,
  smtpSecure: false,
  smtpUser: "",
  smtpPass: "",
  fromName: "",
  fromEmail: "",
  isActive: true,
  imapEnabled: false,
  imapHost: "",
  imapPort: 993,
  imapSecure: true,
  signature: "",
  sharedWith: [],
  senderRules: [],
  createdBy: null, // who added the account; empty while adding a new one (that will be the current user)
};

export default function EmailAccounts() {
  const canDelete = useCanDelete("emailAccounts");
  const currentUser = getStoredUser();
  const isAdmin = currentUser?.role === "Admin";
  const me = String(currentUser?.id ?? "");
  // Edit: Admin, the person who added the account, and the people it is shared with.
  // Delete and sharing: Admin and the person who added it. (Same rules the API enforces.)
  const isOwnerOf = (acc) => !!acc.createdBy && String(acc.createdBy) === me;
  const canEditAccount = (acc) => isAdmin || isOwnerOf(acc) || (Array.isArray(acc.sharedWith) && acc.sharedWith.map(String).includes(me));
  const canRemoveAccount = (acc) => canDelete && (isAdmin || isOwnerOf(acc));

  const [accounts, setAccounts] = useState([]);
  const [companies, setCompanies] = useState([]);
  const [purposes, setPurposes] = useState([]);
  const [users, setUsers] = useState([]);
  const [shareSearch, setShareSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState(null);

  const load = async () => {
    try {
      // /companies is Admin-only (the "companyMaster" permission, used for
      // the multi-company scope dropdown below) — a role with just
      // "Email Accounts" access legitimately can't call it. That 403 used
      // to reject this whole Promise.all and blank out accounts/purposes
      // too, even though those two calls succeed fine on their own.
      // allSettled + a per-call fallback keeps the rest of the page
      // working; the company dropdown just stays empty for that role.
      // The "Shared With" picker (Admin and the person who added the account can use it) gets its people from
      // /email-accounts/share-users, which needs only the Email Accounts permission, not User Management.
      const calls = [
        api.get("/email-accounts"),
        api.get("/companies"),
        api.get("/email-purposes"),
      ];
      calls.push(api.get("/email-accounts/share-users"));
      const [accRes, compRes, purpRes, usersRes] = await Promise.allSettled(calls);
      if (accRes.status === "fulfilled") setAccounts(accRes.value.data?.data || []);
      else console.error("Failed to load email accounts:", accRes.reason);
      if (compRes.status === "fulfilled") setCompanies(compRes.value.data || []);
      else setCompanies([]);
      if (purpRes.status === "fulfilled") setPurposes(purpRes.value.data?.data || []);
      else console.error("Failed to load email purposes:", purpRes.reason);
      if (usersRes?.status === "fulfilled") setUsers(usersRes.value.data?.data || []);
      else console.error("Failed to load users to share with:", usersRes?.reason);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const openNew = () => {
    const defaultPurpose = purposes.find((p) => p.purposeKey === "general" && p.isActive) || purposes.find((p) => p.isActive);
    setForm({ ...EMPTY_FORM, purpose: defaultPurpose?.purposeKey || "general" });
    setTestResult(null);
    setShareSearch("");
    setShowForm(true);
  };

  const openEdit = (acc) => {
    setForm({
      guid: acc.guid,
      companyGuid: acc.companyGuid || "",
      purpose: acc.purpose,
      accountName: acc.accountName,
      smtpHost: acc.smtpHost,
      smtpPort: acc.smtpPort,
      smtpSecure: !!acc.smtpSecure,
      smtpUser: acc.smtpUser,
      smtpPass: "",
      fromName: acc.fromName || "",
      fromEmail: acc.fromEmail,
      isActive: !!acc.isActive,
      imapEnabled: !!acc.imapEnabled,
      imapHost: acc.imapHost || "",
      imapPort: acc.imapPort || 993,
      imapSecure: acc.imapSecure === undefined ? true : !!acc.imapSecure,
      signature: acc.signature || "",
      sharedWith: Array.isArray(acc.sharedWith) ? acc.sharedWith.map(String) : [],
      senderRules: Array.isArray(acc.senderRules) ? acc.senderRules.map((r) => ({ match: r.match, userIds: (r.userIds || []).map(String) })) : [],
      createdBy: acc.createdBy || null,
    });
    setTestResult(null);
    setShareSearch("");
    setShowForm(true);
  };

  // People this account can be shared with: everyone except me and the person who added it (they already have it).
  const shareable = users.filter((u) => String(u.id) !== me && String(u.id) !== String(form.createdBy || ""));
  const shareNeedle = shareSearch.trim().toLowerCase();
  const shareShown = shareNeedle ? shareable.filter((u) => String(u.name || "").toLowerCase().includes(shareNeedle)) : shareable;
  const selectedShared = shareable.filter((u) => form.sharedWith.includes(String(u.id))).length;

  const SMTP_FIELDS = ["smtpHost", "smtpPort", "smtpSecure", "smtpUser", "smtpPass"];
  const handleField = (key, value) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    // A previous "Connection successful" doesn't mean anything once one of
    // the credentials it was tested with has changed.
    if (SMTP_FIELDS.includes(key)) setTestResult(null);
  };

  const handleTestConnection = async () => {
    if (!form.smtpHost?.trim() || !form.smtpUser?.trim()) {
      setTestResult({ ok: false, message: "Fill in SMTP host and username first." });
      return;
    }
    // Editing an existing account leaves the password blank ("keep
    // current") — there's nothing here to actually test against in that
    // case, so ask for it explicitly rather than silently testing a blank
    // password and reporting a misleading failure.
    if (!form.smtpPass?.trim()) {
      setTestResult({ ok: false, message: form.guid ? "Enter the password to test this connection (it's blank because it's unchanged)." : "Enter the SMTP password first." });
      return;
    }
    setTesting(true);
    setTestResult(null);
    try {
      const res = await api.post("/email-accounts/test-connection", {
        smtpHost: form.smtpHost,
        smtpPort: form.smtpPort,
        smtpSecure: form.smtpSecure,
        smtpUser: form.smtpUser,
        smtpPass: form.smtpPass,
      });
      setTestResult({ ok: true, message: res.data?.message || "Connection successful" });
    } catch (err) {
      setTestResult({ ok: false, message: err?.response?.data?.message || err.message || "Connection failed" });
    } finally {
      setTesting(false);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const payload = { ...form, companyGuid: form.companyGuid || null };
      let notice = "Saved";
      if (form.guid) {
        await api.put(`/email-accounts/${form.guid}`, payload);
      } else {
        const res = await api.post("/email-accounts", payload);
        // The same mailbox already exists: nothing new was created, it was shared with this user instead.
        if (res.data?.merged) notice = res.data.message;
      }
      if (notice === "Saved") {
        Swal.fire({ toast: true, position: "top-end", icon: "success", title: "Saved", timer: 1500, showConfirmButton: false });
      } else {
        Swal.fire("Account already exists", notice, "info");
      }
      setShowForm(false);
      await load();
    } catch (err) {
      Swal.fire("Error", err?.response?.data?.message || "Failed to save email account", "error");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (acc) => {
    const confirm = await Swal.fire({
      title: `Delete "${acc.accountName}"?`,
      text: "This cannot be undone.",
      icon: "warning",
      showCancelButton: true,
      confirmButtonText: "Delete",
    });
    if (!confirm.isConfirmed) return;
    try {
      await api.delete(`/email-accounts/${acc.guid}`);
      await load();
    } catch (err) {
      Swal.fire("Error", err?.response?.data?.message || "Failed to delete", "error");
    }
  };

  return (
    <div className="rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden">
      <style>{`@keyframes accRise{from{opacity:0;transform:translateY(10px)}to{opacity:1;transform:none}}@keyframes accFade{from{opacity:0}to{opacity:1}}@keyframes accPop{from{opacity:0;transform:translateY(24px) scale(.98)}to{opacity:1;transform:none}}`}</style>
      <div className="flex flex-wrap items-center gap-3 px-5 py-4 border-b border-slate-200">
        <div className="flex items-center gap-3 min-w-0">
          <span className="grid h-10 w-10 place-items-center rounded-xl bg-indigo-600 text-white shrink-0"><Mail size={18} /></span>
          <div className="min-w-0">
            <h2 className="text-lg font-bold text-slate-900 leading-tight">Email accounts</h2>
            <p className="text-xs text-slate-500">SMTP accounts per company and purpose. The default account is used when nothing matches.</p>
          </div>
        </div>
        <div className="flex-1" />
        <button
          onClick={openNew}
          className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700 active:scale-[.98]"
        >
          <Plus size={16} /> New account
        </button>
      </div>

      <div className="p-5 bg-slate-50/60">
        {loading ? (
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-40 animate-pulse rounded-xl border border-slate-200 bg-white" />
            ))}
          </div>
        ) : accounts.length === 0 ? (
          <div className="grid place-items-center py-16 text-center">
            <div>
              <Mail size={34} className="mx-auto mb-3 text-slate-300" />
              <p className="text-sm font-semibold text-slate-700">No email accounts yet</p>
              <p className="mt-1 text-xs text-slate-400 max-w-sm">Until you add one, the app sends through the single SMTP account in .env.local.</p>
            </div>
          </div>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {accounts.map((acc, i) => (
              <div
                key={acc.guid}
                style={{ animation: "accRise .4s ease both", animationDelay: `${Math.min(i, 9) * 50}ms` }}
                className="group rounded-xl border border-slate-200 bg-white p-4 shadow-sm transition hover:-translate-y-0.5 hover:border-indigo-300 hover:shadow-md"
              >
                <div className="flex items-start gap-3">
                  <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-indigo-50 text-sm font-bold text-indigo-700">
                    {(String(acc.accountName || "?").trim()[0] || "?").toUpperCase()}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-slate-900">{acc.accountName}</p>
                    <p className="truncate text-xs text-slate-500">{acc.fromEmail}</p>
                  </div>
                  <span className={"inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium " + (acc.isActive ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500")}>
                    <span className={"h-1.5 w-1.5 rounded-full " + (acc.isActive ? "bg-emerald-500" : "bg-slate-400")} />
                    {acc.isActive ? "Active" : "Inactive"}
                  </span>
                </div>
                <dl className="mt-4 grid grid-cols-[72px_1fr] gap-y-1.5 text-xs">
                  <dt className="text-slate-400">Company</dt><dd className="truncate text-slate-700">{acc.companyName || "All companies"}</dd>
                  <dt className="text-slate-400">SMTP</dt><dd className="truncate text-slate-700">{acc.smtpHost}:{acc.smtpPort}</dd>
                  <dt className="text-slate-400">Purpose</dt><dd className="truncate text-slate-700">{acc.purpose || "general"}</dd>
                  <dt className="text-slate-400">Added</dt><dd className="truncate text-slate-700" title={acc.createdAt ? String(acc.createdAt) : ""}>{formatAdded(acc.createdAt)}</dd>
                </dl>
                <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3">
                  {acc.imapEnabled ? (
                    <span className="inline-flex items-center gap-1 rounded-md bg-indigo-50 px-1.5 py-0.5 text-[11px] font-medium text-indigo-700">Reads replies</span>
                  ) : <span />}
                  <div className="flex items-center gap-1">
                    {canEditAccount(acc) && (
                      <button onClick={() => openEdit(acc)} className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-slate-600 transition hover:bg-slate-100 hover:text-indigo-700" title="Edit">
                        <Pencil size={13} /> Edit
                      </button>
                    )}
                    {canRemoveAccount(acc) && (
                      <button onClick={() => handleDelete(acc)} className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-slate-500 transition hover:bg-rose-50 hover:text-rose-600" title="Delete">
                        <Trash2 size={13} />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>


      {showForm && (
        <div className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center bg-slate-900/50 backdrop-blur-[2px] p-0 sm:p-4" style={{ animation: "accFade .2s ease both" }}>
          <div className="bg-white rounded-t-2xl sm:rounded-2xl shadow-2xl ring-1 ring-slate-200 w-full max-w-3xl overflow-hidden max-h-[94vh] sm:max-h-[90vh] flex flex-col" style={{ animation: "accPop .3s cubic-bezier(.2,.9,.3,1.1) both" }}>
            <div className="flex items-center justify-between p-4 border-b border-slate-200 shrink-0">
              <h3 className="text-lg font-black text-slate-800 flex items-center gap-2">
                <ShieldCheck size={18} className="text-indigo-600" /> {form.guid ? "Edit" : "New"} Email Account
              </h3>
              <button onClick={() => setShowForm(false)} className="p-1.5 hover:bg-slate-100 rounded-lg text-slate-500">
                <X size={18} />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1">Account Name</label>
                <input
                  value={form.accountName}
                  onChange={(e) => handleField("accountName", e.target.value)}
                  placeholder="e.g. Dispatch Notifications"
                  className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-indigo-100"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1">Company</label>
                <select
                  value={form.companyGuid}
                  onChange={(e) => handleField("companyGuid", e.target.value)}
                  className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-indigo-100"
                >
                  <option value="">All Companies (default)</option>
                  {companies.map((c) => (
                    <option key={c.guid} value={c.guid}>{c.name}</option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="col-span-2 sm:col-span-1">
                  <label className="block text-xs font-medium text-slate-500 mb-1">SMTP Host</label>
                  <input
                    value={form.smtpHost}
                    onChange={(e) => handleField("smtpHost", e.target.value)}
                    placeholder="mail.yourdomain.com"
                    className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-indigo-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">Port</label>
                  <input
                    type="number"
                    value={form.smtpPort}
                    onChange={(e) => handleField("smtpPort", e.target.value)}
                    className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-indigo-100"
                  />
                </div>
                <div className="flex items-end pb-1.5">
                  <label className="flex items-center gap-2 text-sm font-semibold text-slate-600 cursor-pointer">
                    <input type="checkbox" checked={form.smtpSecure} onChange={(e) => handleField("smtpSecure", e.target.checked)} />
                    Secure (SSL)
                  </label>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">SMTP Username</label>
                  <input
                    value={form.smtpUser}
                    onChange={(e) => handleField("smtpUser", e.target.value)}
                    className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-indigo-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">
                    SMTP Password {form.guid && <span className="normal-case font-medium text-slate-400">(leave blank to keep current)</span>}
                  </label>
                  <input
                    type="password"
                    value={form.smtpPass}
                    onChange={(e) => handleField("smtpPass", e.target.value)}
                    className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-indigo-100"
                  />
                </div>
              </div>

              <div>
                <button
                  type="button"
                  onClick={handleTestConnection}
                  disabled={testing}
                  className="bg-slate-100 hover:bg-slate-200 disabled:opacity-50 text-slate-700 px-4 py-2 rounded-xl text-sm font-bold flex items-center gap-2 transition-colors"
                >
                  {testing ? <Loader2 className="animate-spin" size={16} /> : <ShieldCheck size={16} />}
                  {testing ? "Testing..." : "Test Connection"}
                </button>
                {testResult && (
                  <p className={`mt-2 text-xs font-semibold ${testResult.ok ? "text-emerald-700" : "text-red-600"}`}>
                    {testResult.ok ? "✓ " : "✗ "}{testResult.message}
                  </p>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">From Name</label>
                  <input
                    value={form.fromName}
                    onChange={(e) => handleField("fromName", e.target.value)}
                    placeholder="A Plus Digital Solutions"
                    className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-indigo-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">From Email</label>
                  <input
                    value={form.fromEmail}
                    onChange={(e) => handleField("fromEmail", e.target.value)}
                    className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-indigo-100"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1">
                  Signature <span className="normal-case font-medium text-slate-400">(inserted with one click when composing)</span>
                </label>
                <RichTextEditor
                  value={form.signature}
                  onChange={(html) => handleField("signature", html)}
                  placeholder="e.g. Regards, Support Team"
                  minHeight={100}
                />
              </div>

              {(isAdmin || !form.guid || String(form.createdBy) === me) && (
                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1.5 flex items-center gap-1.5">
                    <UsersIcon size={13} /> Shared With <span className="normal-case font-medium text-slate-400">(they can read this account&apos;s Inbox/Sent/Compose and edit its settings; only Admin and the person who added it can delete it)</span>
                  </label>
                  {shareable.length === 0 ? (
                    <p className="text-xs text-slate-400 italic">No other users to share with.</p>
                  ) : (
                    <div className="rounded-xl border border-slate-200">
                      <div className="flex items-center gap-2 border-b border-slate-100 p-2">
                        <input
                          type="text"
                          value={shareSearch}
                          onChange={(e) => setShareSearch(e.target.value)}
                          placeholder="Search people"
                          className="min-w-0 flex-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-500/20"
                        />
                        <span className="shrink-0 text-[11px] font-semibold text-slate-500">{selectedShared} selected</span>
                        {selectedShared > 0 && (
                          <button type="button" onClick={() => handleField("sharedWith", [])} className="shrink-0 text-[11px] font-semibold text-indigo-600 hover:text-indigo-700">Clear</button>
                        )}
                      </div>
                      <div className="max-h-48 divide-y divide-slate-100 overflow-y-auto">
                        {shareShown.length === 0 ? (
                          <p className="p-3 text-xs italic text-slate-400">No one matches &quot;{shareSearch}&quot;.</p>
                        ) : shareShown.map((u) => {
                          const checked = form.sharedWith.includes(String(u.id));
                          return (
                            <label key={u.id} className={"flex cursor-pointer items-center gap-2.5 px-3 py-2 text-sm transition " + (checked ? "bg-indigo-50/60 font-semibold text-indigo-800" : "text-slate-700 hover:bg-slate-50")}>
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={(e) => {
                                  const next = e.target.checked
                                    ? [...form.sharedWith, String(u.id)]
                                    : form.sharedWith.filter((id) => id !== String(u.id));
                                  handleField("sharedWith", next);
                                }}
                              />
                              {u.name}
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {(isAdmin || !form.guid || isOwnerOf(form)) && (
                <div className="rounded-xl border border-slate-200 p-3">
                  <p className="text-xs font-bold text-slate-700">Show some mails only to certain people (optional)</p>
                  <p className="mb-2 text-[11px] text-slate-400">Type a sender address (a@b.com) or a whole domain (@b.com) and tick who may see those mails. Everyone else this mailbox is shared with will not see them (a person must also be ticked in Shared With above to see this mailbox at all). Mails that match no rule stay visible to all of them. Admin and the person who added the mailbox see everything.</p>
                  <div className="space-y-2">
                    {form.senderRules.map((r, i) => (
                      <div key={i} className="rounded-lg border border-slate-200 bg-slate-50 p-2">
                        <div className="flex gap-2">
                          <input value={r.match} onChange={(e) => handleField("senderRules", form.senderRules.map((x, k) => (k === i ? { ...x, match: e.target.value } : x)))} placeholder="sender@example.com or @example.com" className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs outline-none focus:border-indigo-400" />
                          <button type="button" onClick={() => handleField("senderRules", form.senderRules.filter((_, k) => k !== i))} className="shrink-0 text-[11px] font-semibold text-rose-600 hover:text-rose-700">Remove</button>
                        </div>
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {shareable.map((u) => {
                            const on = r.userIds.includes(String(u.id));
                            return (
                              <label key={u.id} className={`cursor-pointer rounded-lg border px-2 py-1 text-[11px] font-semibold ${on ? "border-indigo-300 bg-indigo-50 text-indigo-700" : "border-slate-200 bg-white text-slate-500"}`}>
                                <input type="checkbox" className="hidden" checked={on} onChange={() => handleField("senderRules", form.senderRules.map((x, k) => (k === i ? { ...x, userIds: on ? x.userIds.filter((id) => id !== String(u.id)) : [...x.userIds, String(u.id)] } : x)))} /> {u.name}
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                  <button type="button" onClick={() => handleField("senderRules", [...form.senderRules, { match: "", userIds: [] }])} className="mt-2 rounded-lg bg-indigo-50 px-3 py-1.5 text-xs font-bold text-indigo-700 hover:bg-indigo-100">+ Add rule</button>
                </div>
              )}

              <label className="flex items-center gap-2 text-sm font-semibold text-slate-600 cursor-pointer">
                <input type="checkbox" checked={form.isActive} onChange={(e) => handleField("isActive", e.target.checked)} />
                Active
              </label>

              <div className="border-t border-slate-100 pt-4">
                <label className="flex items-center gap-2 text-sm font-bold text-slate-700 cursor-pointer mb-3">
                  <input type="checkbox" checked={form.imapEnabled} onChange={(e) => handleField("imapEnabled", e.target.checked)} />
                  Read replies from this inbox (IMAP)
                </label>
                {form.imapEnabled && (
                  <div className="grid grid-cols-2 gap-3 bg-slate-50 border border-slate-200 rounded-xl p-4">
                    <div className="col-span-2 sm:col-span-1">
                      <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-wide mb-1">IMAP Host</label>
                      <input
                        value={form.imapHost}
                        onChange={(e) => handleField("imapHost", e.target.value)}
                        placeholder="mail.yourdomain.com"
                        className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-indigo-100"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-wide mb-1">Port</label>
                      <input
                        type="number"
                        value={form.imapPort}
                        onChange={(e) => handleField("imapPort", e.target.value)}
                        className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-indigo-100"
                      />
                    </div>
                    <div className="flex items-end pb-1.5">
                      <label className="flex items-center gap-2 text-sm font-semibold text-slate-600 cursor-pointer">
                        <input type="checkbox" checked={form.imapSecure} onChange={(e) => handleField("imapSecure", e.target.checked)} />
                        Secure (SSL)
                      </label>
                    </div>
                    <p className="col-span-2 text-[11px] text-slate-400">Uses the same SMTP username/password above to log in.</p>
                  </div>
                )}
              </div>
            </div>

            <div className="p-4 border-t border-slate-200 flex justify-end shrink-0">
              <button
                onClick={handleSave}
                disabled={saving}
                className="bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white px-6 py-2 rounded-lg text-sm font-semibold flex items-center gap-2 shadow-sm transition active:scale-[.98]"
              >
                {saving ? <Loader2 className="animate-spin" size={18} /> : <Save size={18} />}
                {saving ? "Saving..." : "Save Account"}
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
