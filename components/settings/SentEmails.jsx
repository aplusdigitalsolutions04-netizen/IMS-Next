"use client";
import React, { useEffect, useMemo, useState } from "react";
import { Send, Loader2, CheckCircle2, Clock, Bell, Search, MailOpen, ArrowLeft, Building2 } from "lucide-react";
import Swal from "sweetalert2";
import api from "@/lib/client/apiClient";
import SentMailBody from "@/components/common/SentMailBody";
import { getStoredUser } from "@/lib/client/auth";

function daysSince(dateStr) {
  const diff = Date.now() - new Date(dateStr).getTime();
  return Math.floor(diff / (1000 * 60 * 60 * 24));
}

function formatDate(val) {
  if (!val) return "-";
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return "-";
  return d.toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

export default function SentEmails() {
  const [emails, setEmails] = useState([]);
  const [purposes, setPurposes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [remindingGuid, setRemindingGuid] = useState(null);
  const [query, setQuery] = useState("");
  const [expandedGuid, setExpandedGuid] = useState(null);
  const isAdmin = getStoredUser()?.role?.toLowerCase() === "admin";
  const [allCompanies, setAllCompanies] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const [logRes, purpRes] = await Promise.all([api.get("/email-sent-log", { params: allCompanies ? { all: 1 } : {} }), api.get("/email-purposes")]);
      setEmails(logRes.data?.data || []);
      setPurposes(purpRes.data?.data || []);
    } catch (err) {
      console.error("Failed to load sent emails:", err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allCompanies]);

  const purposeLabel = (key) => purposes.find((p) => p.purposeKey === key)?.label || key;

  // Searches everything about the email, not just the To/Subject shown in
  // the collapsed row — the body is where a GeM bid/contract number, model
  // name, or anything else specific to that email actually lives, and the
  // date is searchable both as MySQL stores it (ISO, e.g. "2026-08-27") and
  // as it's displayed (formatDate's "27 Aug 2026") so typing either finds it.
  const filteredEmails = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return emails;
    return emails.filter((email) =>
      (email.toAddress || "").toLowerCase().includes(q) ||
      (email.subject || "").toLowerCase().includes(q) ||
      (email.body || "").toLowerCase().includes(q) ||
      purposeLabel(email.purpose).toLowerCase().includes(q) ||
      (email.companyName || "").toLowerCase().includes(q) ||
      (email.sentAt || "").toLowerCase().includes(q) ||
      formatDate(email.sentAt).toLowerCase().includes(q)
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [emails, query, purposes]);

  const handleRemind = async (email) => {
    // The wording comes from the "Reminder" email templates (Settings > Email Templates), so only the template is chosen here.
    let templates = [];
    try {
      templates = (await api.get(`/email-sent-log/${email.guid}/reminder-templates`)).data?.data || [];
    } catch (err) {
      Swal.fire("Error", err?.response?.data?.message || "Could not load reminder templates", "error");
      return;
    }
    if (!templates.length) {
      Swal.fire("No reminder template", "Create a template with the purpose \"Reminder\" in Settings > Email Templates first.", "info");
      return;
    }
    const next = Math.min(email.remindersSent || 0, templates.length - 1);
    const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    const people = (v) => String(v || "").split(/[,;]/).map((x) => x.trim()).filter(Boolean);
    const toList = people(email.toAddress);
    const ccList = people(email.ccAddress).filter((c) => !toList.some((t) => t.toLowerCase() === c.toLowerCase()));
    const chips = (list, cls) => list.map((a) => `<span style="display:inline-block;margin:2px 4px 2px 0;padding:2px 10px;border-radius:999px;font-size:12px;${cls}">${esc(a)}</span>`).join("");
    const picked = await Swal.fire({
      title: "Send reminder",
      width: 560,
      html: `
        <div style="text-align:left;font-size:13px;color:#334155">
          <div style="margin-bottom:6px"><b>To</b> <span style="color:#94a3b8">(${toList.length})</span><br/>${chips(toList, "background:#eef2ff;color:#4338ca")}</div>
          ${ccList.length ? `<div style="margin-bottom:6px"><b>Cc</b> <span style="color:#94a3b8">(${ccList.length})</span><br/>${chips(ccList, "background:#f1f5f9;color:#475569")}</div>` : ""}
          <div style="font-size:12px;color:#64748b;margin:8px 0 12px">The reminder goes to everyone above. It sends the template you choose (with your name), not the earlier mail's content.</div>
          <div style="font-weight:700;margin-bottom:6px">Reminder template</div>
          <div id="rem-list" style="display:flex;flex-direction:column;gap:6px;max-height:240px;overflow-y:auto">
            ${templates.map((t, n) => `
              <label style="display:flex;align-items:center;gap:10px;padding:9px 12px;border:1px solid #e2e8f0;border-radius:10px;cursor:pointer">
                <input type="radio" name="rem-tpl" value="${esc(t.guid)}" ${n === next ? "checked" : ""} style="width:16px;height:16px;accent-color:#6366f1" />
                <span style="flex:1;font-weight:600">${esc(t.templateName)}</span>
                ${t.emailSubject ? `<span style="font-size:11px;color:#94a3b8;max-width:220px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(t.emailSubject)}</span>` : ""}
              </label>`).join("")}
          </div>
        </div>`,
      showCancelButton: true,
      confirmButtonText: "Send Now",
      focusConfirm: false,
      preConfirm: () => document.querySelector('input[name="rem-tpl"]:checked')?.value || Swal.showValidationMessage("Choose a reminder template"),
    });
    if (!picked.isConfirmed || !picked.value) return;
    const templateGuid = picked.value;

    setRemindingGuid(email.guid);
    try {
      await api.post(`/email-sent-log/${email.guid}/remind`, { templateGuid });
      Swal.fire({ toast: true, position: "top-end", icon: "success", title: "Reminder sent", timer: 1800, showConfirmButton: false });
      await load();
    } catch (err) {
      Swal.fire("Error", err?.response?.data?.message || "Failed to send reminder", "error");
    } finally {
      setRemindingGuid(null);
    }
  };

  const selectedEmail = filteredEmails.find((e) => e.guid === expandedGuid) || null;
  const initial = (s) => (String(s || "?").trim()[0] || "?").toUpperCase();

  return (
    <div className="rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden">
      <style>{`@keyframes mailRise{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}@keyframes mailFade{from{opacity:0}to{opacity:1}}.mail-rise{animation:mailRise .35s ease both}.mail-fade{animation:mailFade .3s ease both}`}</style>

      <div className="flex flex-wrap items-center gap-3 px-5 py-4 border-b border-slate-200">
        <div className="flex items-center gap-3 min-w-0">
          <span className="grid h-10 w-10 place-items-center rounded-xl bg-indigo-600 text-white shrink-0"><Send size={18} /></span>
          <div className="min-w-0">
            <h2 className="text-lg font-bold text-slate-900 leading-tight">Sent emails</h2>
            <p className="text-xs text-slate-500 truncate">{allCompanies ? "Every company" : "Current company"} · {emails.length} mail{emails.length === 1 ? "" : "s"}</p>
          </div>
        </div>
        <div className="flex-1" />
        {isAdmin && (
          <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-600 cursor-pointer">
            <input type="checkbox" checked={allCompanies} onChange={(e) => setAllCompanies(e.target.checked)} className="accent-indigo-600" />
            All companies
          </label>
        )}
        <div className="relative w-full sm:w-72">
          <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search mail"
            className="w-full pl-9 pr-3 py-2 rounded-lg border border-slate-200 bg-slate-50 text-sm outline-none focus:bg-white focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-400 transition-all"
          />
        </div>
      </div>

      <div className="px-5 py-2 bg-slate-50 border-b border-slate-200 text-[11px] text-slate-500">
        Nothing resends automatically. Open a mail and press Send reminder when you decide it needs one. Reply status updates only for purposes with an IMAP-enabled Email Account.
      </div>

      <div className="grid lg:grid-cols-[minmax(320px,2fr)_3fr] min-h-[520px]">
        <div className={"border-slate-200 lg:border-r lg:max-h-[640px] overflow-y-auto " + (selectedEmail ? "hidden lg:block" : "")}>
          {loading ? (
            <div className="divide-y divide-slate-100">
              {[0, 1, 2, 3, 4].map((i) => (
                <div key={i} className="px-4 py-4 animate-pulse space-y-2">
                  <div className="h-3 w-2/3 rounded bg-slate-100" />
                  <div className="h-3 w-full rounded bg-slate-100" />
                  <div className="h-3 w-1/3 rounded bg-slate-100" />
                </div>
              ))}
            </div>
          ) : filteredEmails.length === 0 ? (
            <div className="grid place-items-center py-20 px-6 text-center">
              <div>
                <MailOpen size={34} className="mx-auto text-slate-300 mb-3" />
                <p className="text-sm font-semibold text-slate-700">{emails.length === 0 ? "No emails sent yet" : "No mail matches your search"}</p>
                <p className="text-xs text-slate-400 mt-1">{emails.length === 0 ? "Mails you send from the portal will show up here." : "Try a different word or date."}</p>
              </div>
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {filteredEmails.map((email, i) => {
                const active = expandedGuid === email.guid;
                return (
                  <button
                    type="button"
                    key={email.guid}
                    onClick={() => setExpandedGuid(email.guid)}
                    style={{ animationDelay: `${Math.min(i, 12) * 30}ms` }}
                    className={"mail-rise w-full text-left px-4 py-3 flex gap-3 transition-colors border-l-2 " + (active ? "bg-indigo-50/70 border-indigo-600" : "border-transparent hover:bg-slate-50")}
                  >
                    <span className={"grid h-9 w-9 shrink-0 place-items-center rounded-full text-sm font-bold " + (active ? "bg-indigo-600 text-white" : "bg-slate-100 text-slate-600")}>{initial(email.toAddress)}</span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-baseline justify-between gap-2">
                        <span className="truncate text-sm font-semibold text-slate-900">{email.toAddress}</span>
                        <span className="shrink-0 text-[11px] text-slate-400">{daysSince(email.sentAt)}d ago</span>
                      </span>
                      <span className="block truncate text-sm text-slate-600">{email.subject || "(no subject)"}</span>
                      <span className="mt-1.5 flex flex-wrap items-center gap-1.5">
                        <span className="rounded-md bg-indigo-50 px-1.5 py-0.5 text-[11px] font-medium text-indigo-700">{purposeLabel(email.purpose)}</span>
                        {email.repliedAt ? (
                          <span className="inline-flex items-center gap-1 rounded-md bg-emerald-50 px-1.5 py-0.5 text-[11px] font-medium text-emerald-700"><CheckCircle2 size={11} /> Replied</span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-500"><Clock size={11} /> No reply</span>
                        )}
                        {email.remindersSent > 0 && (
                          <span className="inline-flex items-center gap-1 rounded-md bg-amber-50 px-1.5 py-0.5 text-[11px] font-medium text-amber-700"><Bell size={11} /> {email.remindersSent}</span>
                        )}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className={"lg:max-h-[640px] overflow-y-auto bg-white " + (selectedEmail ? "" : "hidden lg:block")}>
          {!selectedEmail ? (
            <div className="grid h-full min-h-[360px] place-items-center text-center px-6">
              <div>
                <MailOpen size={38} className="mx-auto text-slate-300 mb-3" />
                <p className="text-sm font-semibold text-slate-600">Select a mail to read it</p>
              </div>
            </div>
          ) : (
            <div key={selectedEmail.guid} className="mail-fade p-5 sm:p-6">
              <button type="button" onClick={() => setExpandedGuid(null)} className="lg:hidden mb-4 inline-flex items-center gap-1.5 text-sm font-medium text-indigo-600">
                <ArrowLeft size={15} /> Back to list
              </button>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <h3 className="text-lg font-bold text-slate-900 leading-snug">{selectedEmail.subject || "(no subject)"}</h3>
                <button
                  type="button"
                  onClick={() => handleRemind(selectedEmail)}
                  disabled={remindingGuid === selectedEmail.guid}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-indigo-700 disabled:opacity-50"
                >
                  {remindingGuid === selectedEmail.guid ? <Loader2 className="animate-spin" size={13} /> : <Bell size={13} />}
                  Send reminder
                </button>
              </div>

              <div className="mt-3 flex flex-wrap items-center gap-1.5">
                <span className="rounded-md bg-indigo-50 px-2 py-0.5 text-[11px] font-medium text-indigo-700">{purposeLabel(selectedEmail.purpose)}</span>
                {selectedEmail.repliedAt ? (
                  <span className="inline-flex items-center gap-1 rounded-md bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700"><CheckCircle2 size={11} /> Replied</span>
                ) : (
                  <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-500"><Clock size={11} /> No reply yet</span>
                )}
                {selectedEmail.remindersSent > 0 && (
                  <span className="inline-flex items-center gap-1 rounded-md bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-700"><Bell size={11} /> {selectedEmail.remindersSent} reminder{selectedEmail.remindersSent !== 1 ? "s" : ""} sent</span>
                )}
                <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600" title="The company this mail was sent from"><Building2 size={11} /> {selectedEmail.companyName || "no company recorded"}</span>
              </div>

              <dl className="mt-4 grid grid-cols-[56px_1fr] gap-y-1.5 text-sm border-y border-slate-100 py-3">
                <dt className="text-slate-400">To</dt><dd className="text-slate-800 break-words">{selectedEmail.toAddress}</dd>
                {selectedEmail.ccAddress ? (<><dt className="text-slate-400">Cc</dt><dd className="text-slate-800 break-words">{selectedEmail.ccAddress}</dd></>) : null}
                <dt className="text-slate-400">Sent</dt><dd className="text-slate-800">{formatDate(selectedEmail.sentAt)} · {daysSince(selectedEmail.sentAt)} days ago</dd>
              </dl>

              <div className="mt-4 text-sm leading-relaxed text-slate-700">
                <SentMailBody html={selectedEmail.bodyHtml} text={selectedEmail.body} />
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
