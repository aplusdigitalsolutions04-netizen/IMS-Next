"use client";
import QuotedText from "@/components/common/QuotedText";
import React, { useEffect, useRef, useState } from "react";
import { Inbox, Send, Layers, RefreshCw, Loader2, MailOpen, AlertCircle, ArrowLeft, Pencil, Search, Menu, Reply, ReplyAll, Forward, KeyRound, Copy, Check } from "lucide-react";
import api from "@/lib/client/apiClient";
import ComposeEmailModal from "./ComposeEmailModal";
import { getStoredUser } from "@/lib/client/auth";
import { buildReplyDraft, canReplyAll } from "@/lib/emailReply";
import { findOtps, htmlToText, copyToClipboard, addOtpCopyToHtml, splitTextByOtps } from "@/lib/client/otpDetect";

// Each tick opens a fresh IMAP connect+login+logout (see lib/imapReader.js —
// there's no persistent/IDLE connection, just plain polling), so this
// interval directly sets how many real logins per hour a shared mailbox
// sees just from one tab being left open. 60s meant 60 logins/hour, which
// is aggressive enough that a shared-hosting provider's anti-abuse
// throttling (Hostinger included) can start dropping the connection —
// looking like it "works once, then keeps disconnecting" even with a single
// user. 5 minutes keeps that well below typical thresholds while still
// checking mail often enough; the Refresh button covers "I need it now".
const POLL_INTERVAL_MS = 300000;

function formatDate(val) {
  if (!val) return "-";
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return "-";
  return d.toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
}

// /api/email-accounts already only returns accounts this user added (or
// every account, for Admin) — there's nothing left to hide/lock client-side
// here, the picker just shows whatever the API handed back.
export default function EmailInbox() {
  const [activeTab, setActiveTab] = useState("inbox"); // 'inbox' | 'sent'
  const [accounts, setAccounts] = useState([]);
  const [accountsLoading, setAccountsLoading] = useState(true);
  // Land on "pick an account" first (like folders) rather than dumping every
  // account's mail into one combined list — clicking one filters down to
  // just that account's inbox/sent.
  const [selectedAccount, setSelectedAccount] = useState(null);
  const [messages, setMessages] = useState([]);
  const [sentEmails, setSentEmails] = useState([]);
  const [sentLoaded, setSentLoaded] = useState(false);
  const [loading, setLoading] = useState(true);
  const [polling, setPolling] = useState(false);
  const [selected, setSelected] = useState(null);
  const [copiedOtp, setCopiedOtp] = useState("");
  const copyOtp = async (code) => { if (await copyToClipboard(code)) { setCopiedOtp(code); setTimeout(() => setCopiedOtp((c) => (c === code ? "" : c)), 1800); } };
  // OTP codes found in the open (received) mail, each with a one-click copy button.
  const otpCodes = selected && activeTab !== "sent" ? findOtps(selected.subject, selected.bodyText || htmlToText(selected.bodyHtml)) : [];
  const [pollNote, setPollNote] = useState("");
  const [accountsError, setAccountsError] = useState("");
  const [showCompose, setShowCompose] = useState(false);
  const [replyInitial, setReplyInitial] = useState(null); // Reply / Reply All / Forward of the open message
  const [query, setQuery] = useState("");
  const [pinned, setPinned] = useState(false); // keep the side panel open (for a touch screen)
  // Each company sees only its own mail. An Admin can switch to every company.
  const isAdmin = getStoredUser()?.role?.toLowerCase() === "admin";
  const [allCompanies, setAllCompanies] = useState(false);
  const timerRef = useRef(null);

  const loadAccounts = async () => {
    setAccountsLoading(true);
    setAccountsError("");
    try {
      const res = await api.get("/email-accounts");
      setAccounts(res.data?.data || []);
    } catch (err) {
      console.error("Failed to load email accounts:", err);
      setAccountsError(err?.response?.data?.message || "Could not load email accounts.");
    } finally {
      setAccountsLoading(false);
    }
  };

  const loadMessages = async () => {
    try {
      const res = await api.get("/email-inbox", { params: allCompanies ? { all: 1 } : {} });
      setMessages(res.data?.data || []);
    } catch (err) {
      console.error("Failed to load inbox:", err);
    } finally {
      setLoading(false);
    }
  };

  const loadSentEmails = async () => {
    setLoading(true);
    try {
      const res = await api.get("/email-sent-log", { params: allCompanies ? { all: 1 } : {} });
      setSentEmails(res.data?.data || []);
      setSentLoaded(true);
    } catch (err) {
      console.error("Failed to load sent emails:", err);
    } finally {
      setLoading(false);
    }
  };

  const switchTab = (tab) => {
    setActiveTab(tab);
    setSelected(null);
    setQuery("");
    if (tab === "sent" && !sentLoaded) loadSentEmails();
  };

  const openAccount = (account) => {
    setSelectedAccount(account);
    setSelected(null);
    setQuery("");
  };

  const handlePoll = async () => {
    setPolling(true);
    setPollNote("");
    try {
      const res = await api.post("/email-inbox/poll");
      const results = res.data?.results || [];
      const totalNew = results.reduce((sum, r) => sum + (r.newMessages || 0), 0);
      const failed = results.filter((r) => !r.ok);
      if (results.length === 0) {
        setPollNote("No IMAP-enabled accounts configured yet — enable one under Email Accounts.");
      } else if (failed.length > 0) {
        setPollNote(`${failed.length} account(s) failed: ${failed.map((f) => `${f.accountName} (${f.error})`).join("; ")}`);
      } else {
        setPollNote(`Checked ${results.length} account(s) — ${totalNew} new message(s).`);
      }
      await loadMessages();
      api.get("/email-sent-log").then((r) => { setSentEmails(r.data?.data || []); setSentLoaded(true); }).catch(() => {});
    } catch (err) {
      setPollNote(err?.response?.data?.message || "Failed to poll inbox");
    } finally {
      setPolling(false);
    }
  };

  useEffect(() => {
    loadAccounts();
    loadMessages();
    handlePoll();
    timerRef.current = setInterval(handlePoll, POLL_INTERVAL_MS);
    return () => clearInterval(timerRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const firstRun = useRef(true);
  useEffect(() => {
    if (firstRun.current) { firstRun.current = false; return; }
    loadMessages();
    if (sentLoaded) loadSentEmails();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allCompanies]);

  const openMessage = async (msg) => {
    setSelected(msg);
    if (activeTab === "inbox" && !msg.isRead) {
      try {
        await api.put(`/email-inbox/${msg.guid}/read`, { isRead: true });
        setMessages((prev) => prev.map((m) => (m.guid === msg.guid ? { ...m, isRead: 1 } : m)));
      } catch (err) {
        console.error("Failed to mark read:", err);
      }
    }
  };

  const unreadCount = messages.filter((m) => !m.isRead).length;
  // Sent emails are now tagged with the exact account they went out
  // through (lib/mailer.js records emailAccountGuid on every send) — used
  // to match on "purpose" instead, which broke as soon as two accounts
  // shared one purpose (nothing stops that): both accounts' Sent tabs
  // showed the same combined list. Older rows sent before this column
  // existed have no guid and simply won't appear under any one account.
  // Sent mail of an account = everything sent through ANY account row of the same mailbox (two users may each have
  // added it), de-duplicated by Message-ID, newest first.
  const sentFor = (acc) => {
    const box = String(acc.smtpUser || "").trim().toLowerCase();
    const seen = new Set();
    return sentEmails.filter((e) => {
      if (!(e.emailAccountGuid === acc.guid || (box && e.mailbox === box))) return false;
      if (!e.messageId) return true;
      if (seen.has(e.messageId)) return false;
      seen.add(e.messageId);
      return true;
    });
  };

  // "All mailboxes" = every account this user can open, mixed together, newest first. It is the default when there is more than one.
  const isAll = selectedAccount === "all" || (!selectedAccount && accounts.length > 1);
  const account = isAll ? null : (selectedAccount || accounts[0] || null); // a single account; the first one opens by itself
  const composeAccount = account || accounts[0] || null; // Compose from All mailboxes uses the first account (the From can be changed in the window)
  const replyAccount = (selected && accounts.find((a) => a.guid === selected.emailAccountGuid)) || composeAccount;
  const sentAll = () => {
    const seen = new Set();
    const boxes = new Set(accounts.map((a) => String(a.smtpUser || "").trim().toLowerCase()).filter(Boolean));
    const guids = new Set(accounts.map((a) => a.guid));
    return sentEmails.filter((e) => {
      if (!(guids.has(e.emailAccountGuid) || (e.mailbox && boxes.has(e.mailbox)))) return false;
      if (!e.messageId) return true;
      if (seen.has(e.messageId)) return false;
      seen.add(e.messageId);
      return true;
    });
  };
  const list = isAll
    ? (activeTab === "inbox" ? messages : sentAll())
    : !account
    ? []
    : activeTab === "inbox"
    ? messages.filter((m) => m.emailAccountGuid === account.guid)
    : sentFor(account);

  // Searches the full message, not just the sender/subject shown in the
  // collapsed row — a GeM bid/contract number, model name, or anything else
  // specific to that message lives in the body, not the subject line. Date
  // is searchable both as MySQL stores it (ISO) and as it's displayed
  // (formatDate's "27 Aug, 02:30 pm") so either one matches.
  const filteredList = (() => {
    const q = query.trim().toLowerCase();
    if (!q) return list;
    return list.filter((item) => {
      const isSent = activeTab === "sent";
      const person = isSent ? item.toAddress : (item.fromName || item.fromAddress || "");
      const body = isSent ? item.body : (item.bodyText || item.bodyHtml || "");
      const dateVal = isSent ? item.sentAt : item.receivedAt;
      return (
        (item.subject || "").toLowerCase().includes(q) ||
        (person || "").toLowerCase().includes(q) ||
        (body || "").toLowerCase().includes(q) ||
        (isSent ? item.purpose : item.accountName || "").toLowerCase().includes(q) ||
        (dateVal || "").toLowerCase().includes(q) ||
        formatDate(dateVal).toLowerCase().includes(q)
      );
    });
  })();

  const unreadOf = (acc) => messages.filter((m) => m.emailAccountGuid === acc.guid && !m.isRead).length;
  const initial = (acc) => String(acc.accountName || acc.fromEmail || "?").trim().charAt(0).toUpperCase();
  const expanded = pinned;

  // a label that shows only while the side panel is open (mouse on it, or pinned)
  const lab = "whitespace-nowrap overflow-hidden transition-opacity duration-150 " + (expanded ? "opacity-100" : "opacity-0 group-hover/rail:opacity-100");

  const listPane = (
    <div className={`${selected ? "hidden lg:flex" : "flex"} flex-col min-h-0 w-full lg:w-[360px] lg:shrink-0 border-r border-slate-200`}>
      <div className="p-3 border-b border-slate-100 shrink-0">
        <div className="flex items-center justify-between mb-2">
          <h3 className="text-sm font-black text-slate-800 truncate">{activeTab === "inbox" ? "Inbox" : "Sent"}{isAll ? " · All mailboxes" : account ? ` · ${account.accountName}` : ""}</h3>
          <span className="text-[11px] font-bold text-slate-400">{filteredList.length}</span>
        </div>
        <div className="relative">
          <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
          <input type="text" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search mail" aria-label="Search mail"
            className="w-full pl-10 pr-3 py-2 rounded-full border border-slate-200 bg-slate-50 text-sm outline-none focus:bg-white focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-400 transition-all" />
        </div>
      </div>
      <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
        {loading ? (
          <div className="flex justify-center py-12"><Loader2 className="animate-spin text-indigo-600" size={24} /></div>
        ) : list.length === 0 ? (
          <div className="text-center py-12 px-4 text-slate-400 text-sm">
            {activeTab === "inbox" ? "No messages yet for this account. Enable IMAP on it, then click Refresh." : "No emails sent from this account yet."}
          </div>
        ) : filteredList.length === 0 ? (
          <div className="text-center py-12 text-slate-400 text-sm">No emails match your search.</div>
        ) : filteredList.map((item) => {
          const isSent = activeTab === "sent";
          const title = isSent ? item.toAddress : (item.fromName || item.fromAddress || "Unknown sender");
          const dateVal = isSent ? item.sentAt : item.receivedAt;
          const unread = !isSent && !item.isRead;
          const active = selected?.guid === item.guid;
          return (
            <button key={item.guid} onClick={() => openMessage(item)}
              className={`w-full text-left px-4 py-3 transition-colors border-l-4 ${active ? "bg-indigo-50 border-indigo-500" : "border-transparent hover:bg-slate-50"} ${unread ? "bg-white" : ""}`}>
              <div className="flex items-center justify-between gap-2 mb-0.5">
                <span className={`text-sm truncate ${unread ? "font-black text-slate-800" : "font-semibold text-slate-600"}`}>{isSent ? `To: ${title}` : title}</span>
                <span className="text-[10px] text-slate-400 shrink-0">{formatDate(dateVal)}</span>
              </div>
              <div className="flex items-center gap-2">
                {unread && <span className="w-2 h-2 rounded-full bg-indigo-600 shrink-0" aria-label="Unread" />}
                <p className={`text-xs truncate ${unread ? "font-bold text-slate-700" : "text-slate-500"}`}>{item.subject || "(no subject)"}</p>
              </div>
              {isAll && <span className="mt-1 inline-block max-w-full truncate rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-500">{isSent ? (accounts.find((a) => a.guid === item.emailAccountGuid)?.accountName || item.mailbox || "") : item.accountName}</span>}
            </button>
          );
        })}
      </div>
    </div>
  );

  // Reply / Reply All / Forward of the open message opens the Compose window pre-filled from it.
  const startReply = (mode) => {
    if (!selected || !replyAccount) return;
    const mine = [replyAccount.fromEmail, replyAccount.smtpUser].filter(Boolean);
    setReplyInitial({ mode, ...buildReplyDraft({ message: selected, mode, myAddresses: mine }) });
    setShowCompose(true);
  };

  const readPane = (
    <div className={`${selected ? "flex" : "hidden lg:flex"} flex-col min-h-0 flex-1 min-w-0`}>
      {selected ? (
        <>
          <div className="p-4 border-b border-slate-100 shrink-0">
            <button onClick={() => setSelected(null)} className="lg:hidden flex items-center gap-1.5 text-xs font-bold text-slate-500 hover:text-indigo-600 mb-2">
              <ArrowLeft size={14} /> Back to {activeTab === "sent" ? "Sent" : "Inbox"}
            </button>
            <h3 className="text-lg font-black text-slate-800 mb-2 break-words">{selected.subject || "(no subject)"}</h3>
            {activeTab === "sent" ? (
              <>
                <p className="text-xs text-slate-500">To <span className="font-semibold text-slate-700">{selected.toAddress}</span></p>
                <p className="text-xs text-slate-400 mt-0.5">{formatDate(selected.sentAt)} · {selected.purpose}</p>
              </>
            ) : (
              <>
                <p className="text-xs text-slate-500">From <span className="font-semibold text-slate-700">{selected.fromName ? `${selected.fromName} <${selected.fromAddress}>` : selected.fromAddress}</span></p>
                <p className="text-xs text-slate-400 mt-0.5">{formatDate(selected.receivedAt)} · via {selected.accountName}</p>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  <button onClick={() => startReply("reply")} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700"><Reply size={13} /> Reply</button>
                  <button
                    onClick={() => startReply("replyAll")}
                    disabled={!canReplyAll(selected)}
                    title={canReplyAll(selected) ? "Reply to everyone on this mail" : "The other people on this mail were not saved for older mails; use Reply"}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:border-slate-200 disabled:hover:bg-white disabled:hover:text-slate-700"
                  ><ReplyAll size={13} /> Reply all</button>
                  <button onClick={() => startReply("forward")} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700"><Forward size={13} /> Forward</button>
                </div>
              </>
            )}
          </div>
          {otpCodes.length > 0 && (
            <div className="shrink-0 border-b border-slate-100 px-4 py-3">
              {otpCodes.map((code) => (
                <div key={code} className="mb-2 last:mb-0 rounded-2xl bg-slate-100 px-4 py-3">
                  <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-slate-600"><KeyRound size={13} /> Verification code</div>
                  <div className="flex flex-wrap items-center gap-3">
                    <div className="flex items-center gap-1" aria-label={`Code ${code}`}>
                      {String(code).split("").map((d, i) => (
                        <span key={i} className="inline-flex h-8 w-6 items-center justify-center rounded-md bg-white font-mono text-lg font-semibold text-slate-800 shadow-sm">{d}</span>
                      ))}
                    </div>
                    <button type="button" onClick={() => copyOtp(code)} title="Copy this code"
                      className={`inline-flex items-center gap-1.5 rounded-full px-5 py-2 text-xs font-bold text-white transition ${copiedOtp === code ? "bg-emerald-600" : "bg-[#0b6aa2] hover:bg-[#095a8a]"}`}>
                      {copiedOtp === code ? <><Check size={14} /> Copied</> : <><Copy size={14} /> Copy code</>}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
          <div className="flex-1 overflow-y-auto">
            {activeTab === "sent" ? (
              <div className="p-4 text-sm text-slate-700 whitespace-pre-wrap">{selected.body || "(empty message)"}</div>
            ) : selected.bodyHtml ? (
              <iframe title="email-body" sandbox={otpCodes.length ? "allow-scripts" : ""} srcDoc={otpCodes.length ? addOtpCopyToHtml(selected.bodyHtml, otpCodes) : selected.bodyHtml} className="w-full h-full min-h-[400px] border-0" />
            ) : otpCodes.length && selected.bodyText ? (
              <div className="p-4 text-sm text-slate-700 whitespace-pre-wrap break-words">
                {splitTextByOtps(selected.bodyText, otpCodes).map((p, i) => p.otp ? (
                  <span key={i} className="rounded-md bg-amber-100 px-1 font-bold">
                    {p.shown || p.otp}
                    <button type="button" onClick={() => copyOtp(p.otp)} className={`ml-1.5 inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-bold align-middle ${copiedOtp === p.otp ? "border-emerald-300 bg-emerald-50 text-emerald-700" : "border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100"}`}>
                      {copiedOtp === p.otp ? <><Check size={11} /> Copied</> : <><Copy size={11} /> Copy</>}
                    </button>
                  </span>
                ) : <React.Fragment key={i}>{p.text}</React.Fragment>)}
              </div>
            ) : (
              <div className="p-4 text-sm text-slate-700">{selected.bodyText ? <QuotedText text={selected.bodyText} /> : "(empty message)"}</div>
            )}
          </div>
        </>
      ) : (
        <div className="flex-1 flex flex-col items-center justify-center gap-2 text-slate-300">
          <MailOpen size={44} />
          <p className="text-sm font-semibold text-slate-400">Select a message to read it</p>
        </div>
      )}
    </div>
  );

  return (
    <div className="w-full p-4 md:p-6 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-black text-slate-800 flex items-center gap-2.5">
          <Inbox className="text-indigo-600" size={24} /> Email
          {unreadCount > 0 && <span className="text-xs font-bold bg-rose-100 text-rose-600 px-2 py-0.5 rounded-full">{unreadCount} unread</span>}
        </h2>
        <div className="flex items-center gap-4">
          {isAdmin && (
            <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-600">
              <input type="checkbox" checked={allCompanies} onChange={(e) => setAllCompanies(e.target.checked)} className="accent-indigo-600" />
              Show every company&apos;s mail
            </label>
          )}
          <button onClick={handlePoll} disabled={polling}
            className="bg-gradient-to-r from-indigo-600 to-purple-600 hover:from-indigo-700 hover:to-purple-700 disabled:opacity-50 text-white px-4 py-2 rounded-xl font-bold text-sm flex items-center gap-2 shadow-md shadow-indigo-100 shrink-0">
            {polling ? <Loader2 className="animate-spin" size={16} /> : <RefreshCw size={16} />} Refresh
          </button>
        </div>
      </div>

      {pollNote && activeTab === "inbox" && (
        <div className="flex items-start gap-2 text-xs font-semibold text-amber-700 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">
          <AlertCircle size={14} className="shrink-0 mt-0.5" /> {pollNote}
        </div>
      )}

      {accountsLoading ? (
        <div className="flex justify-center py-16"><Loader2 className="animate-spin text-indigo-600" size={26} /></div>
      ) : accountsError ? (
        <div className="flex items-start gap-2 text-xs font-semibold text-amber-700 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">
          <AlertCircle size={14} className="shrink-0 mt-0.5" /> {accountsError}
        </div>
      ) : accounts.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-3xl text-center py-16 text-slate-400 text-sm">
          No email accounts configured yet — add one under Settings &gt; Email Accounts.
        </div>
      ) : (
        <div className="relative flex bg-white border border-slate-200 rounded-3xl shadow-sm overflow-hidden h-[calc(100vh-170px)] min-h-[480px]">
          {/* side panel: icons only; it opens over the mail when the mouse is on it (or when pinned) */}
          <div className="group/rail relative w-14 shrink-0 hidden sm:block">
            <nav aria-label="Mail folders and accounts"
              className={`absolute inset-y-0 left-0 z-20 flex flex-col bg-slate-50 border-r border-slate-200 overflow-hidden transition-all duration-200 ease-out ${expanded ? "w-64" : "w-14 hover:w-64 hover:shadow-2xl"}`}>
              <div className="p-2 space-y-1 shrink-0">
                <button onClick={() => setPinned((p) => !p)} title={pinned ? "Close the side panel" : "Keep the side panel open"} aria-pressed={pinned} aria-label="Keep the side panel open"
                  className="w-full flex items-center gap-3 px-2.5 py-2 rounded-xl text-slate-500 hover:bg-slate-200/60">
                  <Menu size={18} className="shrink-0" /><span className={`text-xs font-bold ${lab}`}>{pinned ? "Panel kept open" : "Keep open"}</span>
                </button>
                <button onClick={() => { if (composeAccount) { setReplyInitial(null); setShowCompose(true); } }} disabled={!composeAccount} title="Compose"
                  className="w-full flex items-center gap-3 px-2.5 py-2.5 rounded-xl bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50">
                  <Pencil size={16} className="shrink-0" /><span className={`text-sm font-bold ${lab}`}>Compose</span>
                </button>
              </div>
              <div className="px-2 space-y-1 shrink-0">
                {[{ id: "inbox", label: "Inbox", icon: Inbox, count: unreadCount }, { id: "sent", label: "Sent", icon: Send, count: 0 }].map((f) => (
                  <button key={f.id} onClick={() => switchTab(f.id)} title={f.label}
                    className={`w-full flex items-center gap-3 px-2.5 py-2 rounded-xl text-sm font-bold ${activeTab === f.id ? "bg-indigo-100 text-indigo-700" : "text-slate-600 hover:bg-slate-200/60"}`}>
                    <f.icon size={17} className="shrink-0" /><span className={`flex-1 text-left ${lab}`}>{f.label}</span>
                    {f.count > 0 && <span className={`text-[10px] font-black bg-rose-100 text-rose-600 px-1.5 py-0.5 rounded-full ${lab}`}>{f.count}</span>}
                  </button>
                ))}
              </div>
              <p className={`px-4 pt-4 pb-1 text-[10px] font-black uppercase tracking-wide text-slate-400 ${lab}`}>Accounts</p>
              <div className="flex-1 overflow-y-auto overflow-x-hidden px-2 pb-2 space-y-1">
                {accounts.length > 1 && (
                  <button onClick={() => openAccount("all")} title="All mailboxes"
                    className={`w-full flex items-center gap-3 px-2 py-2 rounded-xl text-left ${isAll ? "bg-white shadow-sm ring-1 ring-indigo-200" : "hover:bg-slate-200/60"}`}>
                    <span className={`relative w-8 h-8 shrink-0 rounded-full flex items-center justify-center ${isAll ? "bg-indigo-600 text-white" : "bg-slate-200 text-slate-600"}`}>
                      <Layers size={15} />
                      {activeTab === "inbox" && unreadCount > 0 && <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-rose-500 text-white text-[9px] font-black flex items-center justify-center">{unreadCount}</span>}
                    </span>
                    <span className={`min-w-0 flex-1 ${lab}`}>
                      <span className="block text-sm font-bold text-slate-800 truncate">All mailboxes</span>
                      <span className="block text-[11px] text-slate-500 truncate">{accounts.length} accounts together</span>
                    </span>
                  </button>
                )}
                {accounts.map((acc) => {
                  const n = activeTab === "inbox" ? unreadOf(acc) : 0;
                  const on = !isAll && account?.guid === acc.guid;
                  return (
                    <button key={acc.guid} onClick={() => openAccount(acc)} title={`${acc.accountName} - ${acc.fromEmail || ""}`}
                      className={`w-full flex items-center gap-3 px-2 py-2 rounded-xl text-left ${on ? "bg-white shadow-sm ring-1 ring-indigo-200" : "hover:bg-slate-200/60"}`}>
                      <span className={`relative w-8 h-8 shrink-0 rounded-full flex items-center justify-center text-xs font-black ${on ? "bg-indigo-600 text-white" : "bg-slate-200 text-slate-600"} ${acc.isActive ? "" : "opacity-50"}`}>
                        {initial(acc)}
                        {n > 0 && <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-rose-500 text-white text-[9px] font-black flex items-center justify-center">{n}</span>}
                      </span>
                      <span className={`min-w-0 flex-1 ${lab}`}>
                        <span className="block text-sm font-bold text-slate-800 truncate">{acc.accountName}</span>
                        <span className="block text-[11px] text-slate-500 truncate">{acc.fromEmail}{acc.isActive ? "" : " (inactive)"}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </nav>
          </div>

          {/* small screens: no side panel, a plain picker instead */}
          <div className="sm:hidden absolute top-0 inset-x-0 z-10 flex items-center gap-2 p-2 bg-slate-50 border-b border-slate-200">
            <select value={isAll ? "all" : account?.guid || ""} onChange={(e) => { if (e.target.value === "all") { openAccount("all"); return; } const a = accounts.find((x) => x.guid === e.target.value); if (a) openAccount(a); }} aria-label="Account" className="flex-1 min-w-0 text-xs font-bold border border-slate-200 rounded-lg px-2 py-1.5 bg-white">
              {accounts.length > 1 && <option value="all">All mailboxes</option>}
              {accounts.map((a) => <option key={a.guid} value={a.guid}>{a.accountName}</option>)}
            </select>
            <button onClick={() => switchTab(activeTab === "inbox" ? "sent" : "inbox")} className="text-xs font-bold px-3 py-1.5 rounded-lg bg-white border border-slate-200">{activeTab === "inbox" ? "Inbox" : "Sent"}</button>
            <button onClick={() => { setReplyInitial(null); setShowCompose(true); }} aria-label="Compose" className="p-2 rounded-lg bg-indigo-600 text-white"><Pencil size={14} /></button>
          </div>

          <div className="flex flex-1 min-w-0 sm:pt-0 pt-12">
            {listPane}
            {readPane}
          </div>
        </div>
      )}

      {showCompose && (replyInitial ? replyAccount : composeAccount) && (
        <ComposeEmailModal
          key={replyInitial ? `${replyInitial.mode}-${selected?.guid}` : "new"}
          account={replyInitial ? replyAccount : composeAccount}
          initial={replyInitial}
          onClose={() => { setShowCompose(false); setReplyInitial(null); }}
          onSent={() => { setSentLoaded(false); if (activeTab === "sent") loadSentEmails(); }}
        />
      )}
    </div>
  );
}
