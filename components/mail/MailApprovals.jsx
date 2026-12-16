"use client";
import React, { useCallback, useEffect, useState } from "react";
import Swal from "sweetalert2";
import { MailCheck, Send, X, Loader2, Clock3, CheckCircle2, Ban, AlertCircle } from "lucide-react";
import api from "@/lib/client/apiClient";

const errMsg = (err, fallback) => err?.response?.data?.message || err?.message || fallback;
const fmt = (d) => (d ? new Date(d).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "");

function Switch({ on, onChange, disabled }) {
  return (
    <button type="button" role="switch" aria-checked={on} disabled={disabled} onClick={() => onChange(!on)}
      className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 transition-colors disabled:opacity-60 ${on ? "bg-indigo-600 border-indigo-600" : "bg-slate-200 border-slate-200"}`}>
      <span className={`inline-block h-5 w-5 rounded-full bg-white shadow-md transition-transform ${on ? "translate-x-5" : "translate-x-0"}`} />
    </button>
  );
}

// Mails the system wants to send by itself (low stock alerts, Billing / Dispatch reminders). Each one can wait here for a
// Send / Don't send decision. Which kinds ask first is switched on below (Admin).
export default function MailApprovals() {
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState("");

  const load = useCallback(async () => {
    try { setData((await api.get("/mail-approvals")).data); }
    catch (err) { setData({ error: errMsg(err, "Could not load the mails.") }); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const decide = async (guid, action) => {
    setBusy(guid || action);
    try {
      const r = (await api.post("/mail-approvals", { guid, action })).data;
      if (!guid && r.failed) Swal.fire("Some mails were not sent", r.lastError || "Check the Email Account.", "warning");
      await load();
    } catch (err) {
      Swal.fire("Not sent", errMsg(err, "That did not work."), "error");
      await load();
    } finally { setBusy(""); }
  };
  const confirmAll = async (action) => {
    const ok = await Swal.fire({
      icon: "question", title: action === "send" ? "Send all waiting mails?" : "Don't send any of them?",
      text: action === "send" ? `${data.pending.length} mail(s) will go out now.` : `${data.pending.length} mail(s) will be dropped and not sent.`,
      showCancelButton: true, confirmButtonText: action === "send" ? "Send all" : "Don't send",
    });
    if (ok.isConfirmed) decide(null, action);
  };
  const setAsk = async (kind, on) => {
    setBusy(`set-${kind}`);
    try { setData((d) => ({ ...d, settings: { ...d.settings, [kind]: on } })); await api.put("/mail-approvals", { settings: { [kind]: on } }); }
    catch (err) { Swal.fire("Error", errMsg(err, "Could not save."), "error"); await load(); }
    finally { setBusy(""); }
  };

  if (!data) return <div className="flex min-h-64 items-center justify-center"><Loader2 className="animate-spin text-indigo-600" size={30} /></div>;
  if (data.error) return <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm font-semibold text-slate-500">{data.error}</div>;

  return (
    <div className="w-full space-y-5 py-2">
      <div className="flex items-start gap-3">
        <span className="rounded-2xl bg-indigo-50 p-3 text-indigo-600"><MailCheck size={24} /></span>
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-slate-900">Mails to approve</h1>
          <p className="text-sm text-slate-500">Mails the system wants to send by itself. Each one waits here until you press Send or Don&apos;t send.</p>
        </div>
      </div>

      {data.isAdmin && (
        <section className="rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="border-b border-slate-100 px-5 py-3.5">
            <h2 className="text-sm font-bold text-slate-800">Ask me before sending</h2>
            <p className="text-xs text-slate-500">Switched off, a kind of mail goes out by itself as before. Switched on, it waits here for your OK. Mails a person writes and sends, and the login code, are never held back.</p>
          </div>
          <div className="divide-y divide-slate-100">
            {Object.entries(data.kinds).map(([k, label]) => (
              <div key={k} className="flex items-center justify-between gap-4 px-5 py-3.5">
                <p className="text-sm font-semibold text-slate-700">{label}</p>
                <Switch on={!!data.settings[k]} disabled={busy === `set-${k}`} onChange={(v) => setAsk(k, v)} />
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-3.5">
          <h2 className="flex items-center gap-2 text-sm font-bold text-slate-800"><Clock3 size={16} className="text-amber-500" /> Waiting for your OK <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-black text-amber-700">{data.pending.length}</span></h2>
          {data.pending.length > 1 && (
            <div className="flex gap-2">
              <button disabled={!!busy} onClick={() => confirmAll("send")} className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50"><Send size={13} /> Send all</button>
              <button disabled={!!busy} onClick={() => confirmAll("skip")} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-50"><X size={13} /> Don&apos;t send any</button>
            </div>
          )}
        </div>
        {data.pending.length === 0 ? (
          <p className="px-5 py-10 text-center text-sm text-slate-400">No mail is waiting.</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {data.pending.map((m) => (
              <li key={m.guid} className="space-y-2.5 px-5 py-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-extrabold text-slate-900">{m.subject}</p>
                    <p className="truncate text-xs text-slate-500">To: <b className="text-slate-700">{m.toAddress}</b> &middot; {data.kinds[m.kind] || m.kind} &middot; {fmt(m.createdAt)}</p>
                  </div>
                  <div className="flex shrink-0 gap-2">
                    <button disabled={!!busy} onClick={() => decide(m.guid, "send")} className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-50">
                      {busy === m.guid ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />} Send
                    </button>
                    <button disabled={!!busy} onClick={() => decide(m.guid, "skip")} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-50">
                      <X size={14} /> Don&apos;t send
                    </button>
                  </div>
                </div>
                {m.error && <p className="flex items-start gap-1.5 rounded-lg bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700"><AlertCircle size={14} className="mt-0.5 shrink-0" /> Last try failed: {m.error}</p>}
                {/* sandboxed: the mail's own HTML can never run anything in the app */}
                <iframe title={`Mail ${m.subject}`} sandbox="" srcDoc={m.bodyHtml} className="h-40 w-full rounded-lg border border-slate-200 bg-white" />
              </li>
            ))}
          </ul>
        )}
      </section>

      {data.recent.length > 0 && (
        <section className="rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="border-b border-slate-100 px-5 py-3.5"><h2 className="text-sm font-bold text-slate-800">Decided lately</h2></div>
          <ul className="divide-y divide-slate-100">
            {data.recent.map((m) => (
              <li key={m.guid} className="flex flex-wrap items-center justify-between gap-2 px-5 py-2.5 text-xs">
                <span className="min-w-0 truncate font-semibold text-slate-700">{m.subject} <span className="font-normal text-slate-400">&middot; {m.toAddress}</span></span>
                <span className="flex items-center gap-2 text-slate-400">
                  {m.status === "sent" ? <span className="inline-flex items-center gap-1 font-bold text-emerald-600"><CheckCircle2 size={13} /> Sent</span> : <span className="inline-flex items-center gap-1 font-bold text-slate-500"><Ban size={13} /> Not sent</span>}
                  {fmt(m.decidedAt)}{m.decidedBy ? ` · ${m.decidedBy}` : ""}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
