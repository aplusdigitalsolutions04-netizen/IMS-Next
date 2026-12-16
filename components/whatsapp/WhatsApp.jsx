"use client";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MessageCircle, Plug, PlugZap, LogOut, Send, Bot, UserRound, Loader2, Plus, Pencil, Trash2, X, Save, FlaskConical, HelpCircle, Package, Search, ArrowDown, ArrowLeft, CheckCheck, Settings2, RotateCcw, Truck, Wrench, ShieldCheck, CreditCard, Phone, Zap, FileText, Info } from "lucide-react";
import Swal from "sweetalert2";
import api from "@/lib/client/apiClient";

const errMsg = (e, d) => e?.response?.data?.message || e?.message || d;
const STATUS_LABEL = { stopped: "Not connected", starting: "Starting…", qr: "Scan QR", authenticated: "Logging in…", ready: "Connected", error: "Error" };
const STATUS_COLOR = { ready: "bg-emerald-100 text-emerald-700", qr: "bg-amber-100 text-amber-700", starting: "bg-amber-100 text-amber-700", authenticated: "bg-amber-100 text-amber-700", error: "bg-red-100 text-red-700", stopped: "bg-slate-100 text-slate-600" };
const ANSWER_TYPES = [
  ["static", "Fixed text"], ["handoff", "Hand over to agent"], ["order_status", "Order status (from order)"], ["order_tracking", "Tracking (from order)"],
  ["order_warranty", "Warranty (from order)"], ["order_payment", "Payment / invoice (from order)"], ["order_installation", "Installation (from order)"],
];
const EMPTY_FAQ = { id: null, menuNo: "", category: "General", question: "", keywords: "", answerType: "static", answer: "", answerEn: "", answerHi: "", isActive: true };
const fmtTime = (d) => (d ? new Date(d).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "");

// ---- date helpers for the chat view
const sameDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString();
const timeOnly = (d) => new Date(d).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true });
const dayLabel = (d) => {
  const now = new Date(), yest = new Date(Date.now() - 86400000);
  if (sameDay(d, now)) return "Today";
  if (sameDay(d, yest)) return "Yesterday";
  return new Date(d).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" });
};
const listTime = (d) => {
  if (!d) return "";
  if (sameDay(d, new Date())) return timeOnly(d);
  if (sameDay(d, new Date(Date.now() - 86400000))) return "Yesterday";
  return new Date(d).toLocaleDateString("en-IN", { day: "2-digit", month: "2-digit", year: "2-digit" });
};
const AVATAR_COLORS = ["bg-emerald-500", "bg-sky-500", "bg-violet-500", "bg-rose-500", "bg-amber-500", "bg-teal-500", "bg-indigo-500", "bg-fuchsia-500"];
const avatarColor = (s) => AVATAR_COLORS[[...String(s || "?")].reduce((a, c) => a + c.charCodeAt(0), 0) % AVATAR_COLORS.length];
const initial = (c) => String(c.name || c.phone || "?").trim().charAt(0).toUpperCase();
const displayName = (c) => c.name || (c.phone ? `+${c.phone}` : c.chatId);

// WhatsApp-style inline formatting: *bold* and clickable links
function Rich({ text }) {
  const parts = String(text || "").split(/(\*[^*\n]+\*|https?:\/\/[^\s]+)/g);
  return parts.map((p, i) => {
    if (/^\*[^*\n]+\*$/.test(p)) return <strong key={i}>{p.slice(1, -1)}</strong>;
    if (/^https?:\/\//.test(p)) return <a key={i} href={p} target="_blank" rel="noreferrer" className="text-sky-700 underline break-all">{p}</a>;
    return <React.Fragment key={i}>{p}</React.Fragment>;
  });
}

// Profile photos are fetched one by one in the background (3 at a time) and kept for the whole visit.
const avatarCache = new Map();
const avatarQueue = [];
let avatarRunning = 0;
function pumpAvatars() {
  while (avatarRunning < 3 && avatarQueue.length) {
    const job = avatarQueue.shift();
    avatarRunning += 1;
    api.get("/whatsapp/avatar", { params: { chatId: job.chatId } })
      .then(({ data }) => job.done(data.data || null))
      .catch(() => job.done(null))
      .finally(() => { avatarRunning -= 1; pumpAvatars(); });
  }
}
function useAvatar(chat) {
  const key = `${chat.chatId}|${chat.avatarAt || ""}`;
  const [, bump] = useState(0);
  useEffect(() => {
    if (avatarCache.has(key) || (chat.avatarAt && !chat.hasAvatar)) return undefined; // known, or a customer with no photo
    avatarCache.set(key, null);
    avatarQueue.push({ chatId: chat.chatId, done: (url) => { avatarCache.set(key, url); bump((n) => n + 1); } });
    pumpAvatars();
    return undefined;
  }, [key, chat.chatId, chat.avatarAt, chat.hasAvatar]);
  return avatarCache.get(key) || null;
}

function Avatar({ chat, size = "w-12 h-12", text = "text-lg", onClick }) {
  const url = useAvatar(chat);
  const cls = `${size} ${text} rounded-full shrink-0 overflow-hidden ring-2 ring-white shadow-sm ${onClick && url ? "cursor-zoom-in" : ""}`;
  return url ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={url} alt={displayName(chat)} onClick={onClick} className={`${cls} object-cover wa-animate-fade`} />
  ) : (
    <div className={`${cls} ${avatarColor(displayName(chat))} flex items-center justify-center text-white font-semibold bg-gradient-to-br from-white/20 to-black/10`}>{initial(chat)}</div>
  );
}

const WA_CSS = `
@keyframes wa-pop { from { opacity: 0; transform: translateY(8px) scale(.96); } to { opacity: 1; transform: none; } }
@keyframes wa-slide-l { from { opacity: 0; transform: translateX(-14px); } to { opacity: 1; transform: none; } }
@keyframes wa-slide-r { from { opacity: 0; transform: translateX(14px); } to { opacity: 1; transform: none; } }
@keyframes wa-fade { from { opacity: 0; } to { opacity: 1; } }
@keyframes wa-float { 0%,100% { transform: translateY(0); } 50% { transform: translateY(-8px); } }
@keyframes wa-ping { 75%,100% { transform: scale(2.2); opacity: 0; } }
@keyframes wa-badge { 0% { transform: scale(.4); } 60% { transform: scale(1.2); } 100% { transform: scale(1); } }
.wa-animate-pop { animation: wa-pop .3s ease-out both; }
.wa-animate-in-l { animation: wa-slide-l .28s ease-out both; }
.wa-animate-in-r { animation: wa-slide-r .28s ease-out both; }
.wa-animate-fade { animation: wa-fade .35s ease-out both; }
.wa-animate-float { animation: wa-float 3.2s ease-in-out infinite; }
.wa-animate-ping { animation: wa-ping 1.6s cubic-bezier(0,0,.2,1) infinite; }
.wa-animate-badge { animation: wa-badge .35s ease-out both; }
.wa-chat-bg { background-color: #efeae2; background-image: radial-gradient(rgba(16,185,129,.07) 1.2px, transparent 1.2px), radial-gradient(rgba(99,102,241,.05) 1.2px, transparent 1.2px); background-size: 22px 22px; background-position: 0 0, 11px 11px; }
@media (prefers-reduced-motion: reduce) { [class*="wa-animate-"] { animation: none !important; } }
`;

const TABS = [
  { id: "chats", label: "Chats", icon: MessageCircle },
  { id: "send", label: "Send order update", icon: Package },
  { id: "faq", label: "Questions & Answers", icon: HelpCircle },
  { id: "messages", label: "Messages & settings", icon: Settings2 },
  { id: "test", label: "Test bot", icon: FlaskConical },
];

export default function WhatsApp() {
  const [tab, setTab] = useState("chats");
  const [st, setSt] = useState(null);
  const [busy, setBusy] = useState(false);

  const loadStatus = useCallback(async () => {
    try { const { data } = await api.get("/whatsapp/status"); setSt(data.data); } catch (e) { setSt({ status: "error", error: errMsg(e, "Could not load status (Admin only)") }); }
  }, []);
  useEffect(() => {
    loadStatus();
    const t = setInterval(loadStatus, 3000);
    return () => clearInterval(t);
  }, [loadStatus]);

  const act = async (action) => {
    setBusy(true);
    try { const { data } = await api.post("/whatsapp/status", { action }); setSt(data.data); } catch (e) { Swal.fire("Error", errMsg(e, "Failed"), "error"); } finally { setBusy(false); }
  };
  const logout = async () => {
    const r = await Swal.fire({ title: "Disconnect WhatsApp?", text: "The saved login is removed; you will need to scan the QR again.", icon: "warning", showCancelButton: true, confirmButtonText: "Disconnect" });
    if (r.isConfirmed) act("logout");
  };

  const live = st?.status === "ready";
  const working = st && ["qr", "starting", "authenticated"].includes(st.status);
  return (
    <div className="p-4 md:p-6 space-y-4">
      <style>{WA_CSS}</style>
      <div className="wa-animate-pop relative overflow-hidden rounded-2xl bg-gradient-to-r from-emerald-600 via-emerald-500 to-teal-500 p-5 text-white shadow-lg">
        <div className="pointer-events-none absolute -right-10 -top-10 h-44 w-44 rounded-full bg-white/10" />
        <div className="pointer-events-none absolute -bottom-16 right-24 h-40 w-40 rounded-full bg-white/10" />
        <div className="relative flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-white/20 backdrop-blur"><MessageCircle size={26} /></div>
            <div>
              <h1 className="text-xl font-extrabold leading-tight tracking-tight">WhatsApp</h1>
              <p className="mt-0.5 flex items-center gap-2 text-xs font-medium text-emerald-50">
                <span className="relative flex h-2.5 w-2.5">
                  {live && <span className="wa-animate-ping absolute inline-flex h-full w-full rounded-full bg-white/80" />}
                  <span className={`relative inline-flex h-2.5 w-2.5 rounded-full ${live ? "bg-white" : working ? "bg-amber-200" : "bg-red-200"}`} />
                </span>
                {st ? <>{STATUS_LABEL[st.status] || st.status}{st.info?.number ? ` · +${st.info.number}` : ""}{st.info?.name ? ` · ${st.info.name}` : ""}</> : "Loading…"}
              </p>
            </div>
          </div>
          {st && (
            <div className="flex flex-wrap items-center gap-2">
              <button onClick={() => act(st.botEnabled ? "bot_off" : "bot_on")} disabled={busy} title="Turn the automatic replies on or off"
                className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-bold shadow-sm transition active:scale-95 ${st.botEnabled ? "bg-white text-emerald-700 hover:bg-emerald-50" : "bg-white/20 text-white hover:bg-white/30"}`}>
                <Bot size={14} />Auto-reply {st.botEnabled ? "ON" : "OFF"}
              </button>
              {working || live ? (
                <>
                  <button onClick={() => act("stop")} disabled={busy} className="inline-flex items-center gap-1.5 rounded-full bg-white/20 px-3.5 py-1.5 text-xs font-bold text-white transition hover:bg-white/30 active:scale-95"><PlugZap size={14} />Stop</button>
                  <button onClick={logout} disabled={busy} className="inline-flex items-center gap-1.5 rounded-full bg-rose-500 px-3.5 py-1.5 text-xs font-bold text-white shadow-sm transition hover:bg-rose-600 active:scale-95"><LogOut size={14} />Disconnect</button>
                </>
              ) : (
                <button onClick={() => act("start")} disabled={busy} className="inline-flex items-center gap-1.5 rounded-full bg-white px-4 py-1.5 text-xs font-extrabold text-emerald-700 shadow-sm transition hover:bg-emerald-50 active:scale-95">
                  {busy ? <Loader2 size={14} className="animate-spin" /> : <Plug size={14} />}Connect
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {st?.error && st.status !== "ready" && <div className="wa-animate-pop rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-700">{st.error}</div>}

      {st?.status === "qr" && st.qr && (
        <div className="wa-animate-pop flex flex-col items-center gap-5 rounded-2xl border border-emerald-100 bg-white p-5 shadow-sm sm:flex-row">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={st.qr} alt="WhatsApp QR" className="h-56 w-56 rounded-xl border-4 border-emerald-100" />
          <div className="space-y-1.5 text-sm text-slate-600">
            <p className="text-base font-extrabold text-slate-800">Link your phone</p>
            <p>1. Open WhatsApp on your phone → <b>Linked devices</b></p>
            <p>2. Tap <b>Link a device</b> and scan this QR code</p>
            <p className="text-xs text-slate-400">The QR code refreshes every few seconds; this page updates by itself.</p>
          </div>
        </div>
      )}
      {st?.status === "starting" && <div className="flex items-center gap-2 text-sm text-slate-500"><Loader2 size={16} className="animate-spin" /> WhatsApp is starting (the first time can take 20-30 seconds)…</div>}

      <div className="inline-flex max-w-full gap-1 overflow-x-auto rounded-2xl bg-slate-100 p-1">
        {TABS.map((t) => (
          <button key={t.id} onClick={() => setTab(t.id)} className={`flex items-center gap-2 whitespace-nowrap rounded-xl px-4 py-2 text-sm font-bold transition-all duration-200 ${tab === t.id ? "bg-white text-emerald-700 shadow-sm" : "text-slate-500 hover:text-slate-800"}`}>
            <t.icon size={15} />{t.label}
          </button>
        ))}
      </div>

      <div key={tab} className="wa-animate-pop">
        {tab === "chats" && <Chats ready={st?.status === "ready"} />}
        {tab === "send" && <SendOrder ready={st?.status === "ready"} />}
        {tab === "faq" && <Faq />}
        {tab === "messages" && <Messages />}
        {tab === "test" && <TestBot />}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ chats (WhatsApp-style, with a customer panel)

const uploadUrl = (file) => `${process.env.NEXT_PUBLIC_API_URL || ""}/uploads/${file}`;
const FILTERS = [["all", "All"], ["unread", "Unread"], ["orders", "Orders"], ["agent", "Agent"], ["query", "Query"]];
const QUICK = [
  ["order_status", "Order Status", Package], ["order_tracking", "Track Shipment", Truck], ["order_installation", "Installation", Wrench],
  ["order_warranty", "Warranty", ShieldCheck], ["order_payment", "Payment", CreditCard],
];

// A photo / video / voice note / file the customer sent, shown inside the bubble
function Media({ m }) {
  if (!m.mediaFile) return null;
  const url = uploadUrl(m.mediaFile);
  if (m.mediaType === "image" || m.mediaType === "sticker") {
    return (
      <a href={url} target="_blank" rel="noreferrer" className="mb-1 block overflow-hidden rounded-xl">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={url} alt="Photo from the customer" loading="lazy" className="max-h-72 w-full min-w-40 rounded-xl object-cover" />
      </a>
    );
  }
  if (m.mediaType === "video") return <video src={url} controls preload="metadata" className="mb-1 max-h-72 w-full rounded-xl" />;
  if (m.mediaType === "audio" || m.mediaType === "ptt") return <audio src={url} controls preload="none" className="mb-1 w-64 max-w-full" />;
  return <a href={url} target="_blank" rel="noreferrer" className="mb-1 flex items-center gap-2 rounded-xl bg-slate-100 px-3 py-2 text-sm font-semibold text-indigo-700 hover:bg-slate-200"><FileText size={16} />Open the file</a>;
}

function StatCards() {
  const [s, setS] = useState(null);
  useEffect(() => {
    let alive = true;
    const load = () => api.get("/whatsapp/stats").then(({ data }) => alive && setS(data.data)).catch(() => {});
    load();
    const t = setInterval(load, 15000);
    return () => { alive = false; clearInterval(t); };
  }, []);
  const cards = [
    [MessageCircle, "Total Chats", s?.totalChats, "bg-sky-50 text-sky-600"],
    [MessageCircle, "Active Chats", s?.activeChats, "bg-emerald-50 text-emerald-600", "last 24 hours"],
    [Bot, "Auto-handled", s?.botChats, "bg-indigo-50 text-indigo-600", s ? `${s.botPct}%` : ""],
    [UserRound, "Team-handled", s?.agentChats, "bg-violet-50 text-violet-600", s ? `${s.agentPct}%` : ""],
    [Truck, "Order Updates", s?.orderUpdates, "bg-amber-50 text-amber-600"],
    [Zap, "Auto Replies", s?.autoReplies, "bg-fuchsia-50 text-fuchsia-600"],
  ];
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
      {cards.map(([Icon, label, value, cls, sub], i) => (
        <div key={label} style={{ animationDelay: `${i * 50}ms` }} className="wa-animate-pop flex items-center gap-3 rounded-2xl border border-slate-100 bg-white p-3 shadow-sm">
          <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${cls}`}><Icon size={20} /></span>
          <div className="min-w-0">
            <p className="truncate text-xs font-semibold text-slate-500">{label}</p>
            <p className="flex items-baseline gap-1.5 text-xl font-extrabold leading-tight text-slate-900">{value ?? "–"}{sub ? <span className="rounded-md bg-slate-100 px-1.5 py-px text-[10px] font-bold text-slate-500">{sub}</span> : null}</p>
          </div>
        </div>
      ))}
    </div>
  );
}

// Right-hand panel: Customer | Orders | Notes | Activity, and quick replies
function CustomerPanel({ chat, ready, onSent, onClose, onChanged }) {
  const [tab, setTab] = useState("customer");
  const [d, setD] = useState(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState("");

  const load = useCallback(async () => {
    try { const { data } = await api.get("/whatsapp/customer", { params: { chatId: chat.chatId } }); setD(data.data); } catch { setD(null); }
  }, [chat.chatId]);
  useEffect(() => { setD(null); setTab("customer"); load(); const t = setInterval(load, 8000); return () => clearInterval(t); }, [load]);

  const addNote = async () => {
    if (!note.trim()) return;
    try { await api.post("/whatsapp/notes", { chatId: chat.chatId, note }); setNote(""); load(); } catch (e) { Swal.fire("Error", errMsg(e, "Could not save"), "error"); }
  };
  const delNote = async (id) => { await api.delete("/whatsapp/notes", { params: { id } }).catch(() => {}); load(); };

  // a quick reply: the message is drafted from the customer's latest order, shown for a check / edit, then sent
  const quick = async (kind, label, orderId) => {
    const order = orderId ? d?.orders.find((o) => o.orderid === orderId) : d?.orders[0];
    if (!order) return Swal.fire("No order", "No order was found for this customer's mobile number. Open the Orders tab, or send an order from the Send order update tab.", "info");
    setBusy(kind);
    try {
      const { data } = await api.get("/whatsapp/order-preview", { params: { orderId: order.orderid, kind } });
      const r = await Swal.fire({ title: `${label} · ${order.orderid}`, input: "textarea", inputValue: data.data.text, inputAttributes: { rows: 12 }, showCancelButton: true, confirmButtonText: "Send on WhatsApp", confirmButtonColor: "#059669", width: 560 });
      if (r.isConfirmed && r.value?.trim()) {
        await api.post("/whatsapp/send", { to: chat.chatId, text: r.value, orderGuid: data.data.orderGuid });
        onSent?.();
      }
    } catch (e) { Swal.fire("Error", errMsg(e, "Could not send"), "error"); } finally { setBusy(""); }
  };

  const c = d?.customer;
  const tabs = [["customer", "Customer"], ["orders", `Orders${d ? ` (${d.orders.length})` : ""}`], ["notes", `Notes${d?.notes.length ? ` (${d.notes.length})` : ""}`], ["activity", "Activity"]];
  const row = (label, value) => (
    <div className="flex gap-3 border-b border-slate-50 py-2 text-sm last:border-0"><span className="w-24 shrink-0 text-slate-500">{label}</span><span className="min-w-0 break-words font-medium text-slate-800">{value || "–"}</span></div>
  );

  return (
    <div className="wa-animate-in-r absolute inset-y-0 right-0 z-20 flex min-h-0 w-full max-w-[360px] flex-col overflow-y-auto border-l border-slate-200 bg-slate-50 shadow-2xl">
      <div className="flex items-center justify-between px-4 pt-3">
        <p className="text-sm font-extrabold text-slate-800">Customer details</p>
        <button onClick={onClose} className="rounded-full p-1 text-slate-500 hover:bg-slate-200" title="Close"><X size={18} /></button>
      </div>
      <div className="grid grid-cols-4 gap-1 p-3 pb-0">
        {tabs.map(([id, label]) => (
          <button key={id} onClick={() => setTab(id)} className={`truncate rounded-lg px-1 py-2 text-[12px] font-bold transition ${tab === id ? "bg-indigo-600 text-white shadow" : "bg-white text-slate-500 hover:text-slate-800"}`}>{label}</button>
        ))}
      </div>

      <div className="space-y-3 p-3">
        {!d ? <div className="flex justify-center py-8"><Loader2 className="animate-spin text-slate-400" /></div> : (
          <>
            {tab === "customer" && (
              <div className="wa-animate-fade rounded-2xl border border-slate-100 bg-white p-3">
                <div className="mb-2 flex items-center gap-3">
                  <Avatar chat={chat} size="w-14 h-14" text="text-xl" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-base font-extrabold text-slate-900">{c.name || displayName(chat)}</p>
                    <p className="text-sm text-slate-500">{c.phone ? `+${c.phone}` : ""}</p>
                  </div>
                  {c.phone && <a href={`tel:+${c.phone}`} className="flex h-9 w-9 items-center justify-center rounded-xl bg-teal-600 text-white" title="Call"><Phone size={16} /></a>}
                </div>
                <div className="flex items-center gap-3 border-b border-slate-50 py-2 text-sm">
                  <span className="w-24 shrink-0 text-slate-500">Type</span>
                  <select value={c.isSaved ? "saved" : "customer"} onChange={async (e) => { await api.post("/whatsapp/chats", { chatId: chat.chatId, action: e.target.value === "saved" ? "mark_saved" : "mark_customer" }).catch(() => {}); load(); onChanged?.(); }}
                    className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-sm font-medium text-slate-800">
                    <option value="customer">Customer (gets auto-replies)</option>
                    <option value="saved">Saved contact (no auto-replies)</option>
                  </select>
                </div>
                {c.isSaved && <p className="pb-1 text-[11px] text-slate-400">The bot answers this number only when a message starts with a special character, like #menu.</p>}
                {row("Company", c.companies.join(", "))}
                {row("Email", c.email)}
                {row("Location", c.location)}
                {row("Chat", c.needsAgent ? "Waiting for the team" : "Automatic replies on")}
              </div>
            )}

            {tab === "orders" && (
              <div className="space-y-2">
                {d.orders.length === 0 && <p className="rounded-xl bg-white p-4 text-center text-sm text-slate-400">No order found for this mobile number.</p>}
                {d.orders.map((o) => (
                  <div key={o.guid} className="wa-animate-fade rounded-2xl border border-slate-100 bg-white p-3">
                    <div className="flex items-start justify-between gap-2">
                      <p className="break-all text-sm font-extrabold text-slate-900">{o.orderid}</p>
                      <span className="shrink-0 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700">{o.logisticsStatus || o.status || "–"}</span>
                    </div>
                    {o.items?.length > 0 && <p className="mt-1 text-xs text-slate-600">{o.items.join(", ")}</p>}
                    <p className="mt-1 text-[11px] text-slate-400">{[o.companyName, o.platform, o.orderDate && fmtTime(o.orderDate).split(",")[0]].filter(Boolean).join(" · ")}</p>
                    {o.trackingId && <p className="mt-1 text-xs text-slate-600">{o.courierPartner}: <b className="font-mono">{o.trackingId}</b></p>}
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {QUICK.slice(0, 2).map(([k, l]) => <button key={k} onClick={() => quick(k, l, o.orderid)} disabled={!ready || !!busy} className="rounded-lg border border-slate-200 px-2 py-1 text-[11px] font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-40">Send {l.toLowerCase()}</button>)}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {tab === "notes" && (
              <div className="space-y-2">
                <div className="rounded-2xl border border-slate-100 bg-white p-2">
                  <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} placeholder="Private note about this customer (they never see it)" className="w-full resize-none rounded-lg border border-slate-200 p-2 text-sm outline-none focus:border-indigo-400" />
                  <button onClick={addNote} disabled={!note.trim()} className="mt-1 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-bold text-white disabled:opacity-40"><Plus size={12} className="mr-1 inline" />Add note</button>
                </div>
                {d.notes.map((n) => (
                  <div key={n.id} className="rounded-2xl border border-amber-100 bg-amber-50/60 p-3 text-sm">
                    <p className="whitespace-pre-wrap break-words text-slate-800">{n.note}</p>
                    <div className="mt-1 flex items-center justify-between text-[11px] text-slate-400"><span>{n.createdBy || "Team"} · {fmtTime(n.createdAt)}</span><button onClick={() => delNote(n.id)} className="hover:text-red-600"><Trash2 size={12} /></button></div>
                  </div>
                ))}
              </div>
            )}

            {tab === "activity" && (
              <div className="rounded-2xl border border-slate-100 bg-white p-3">
                {d.activity.length === 0 && <p className="text-center text-sm text-slate-400">Nothing yet.</p>}
                {d.activity.map((a) => (
                  <div key={a.id} className="flex gap-2.5 border-b border-slate-50 py-2 last:border-0">
                    <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-indigo-400" />
                    <div className="min-w-0"><p className="break-words text-[13px] font-medium text-slate-800">{a.title}</p><p className="text-[11px] text-slate-400">{fmtTime(a.at)}</p></div>
                  </div>
                ))}
              </div>
            )}
          </>
        )}

        <div className="rounded-2xl border border-slate-100 bg-white p-3">
          <p className="mb-2 flex items-center gap-1.5 text-sm font-extrabold text-slate-800"><Zap size={14} className="text-indigo-500" />Quick Actions</p>
          <div className="grid grid-cols-2 gap-2">
            {QUICK.map(([k, l, Icon]) => (
              <button key={k} onClick={() => quick(k, l)} disabled={!ready || !!busy} className="flex items-center gap-2 rounded-xl border border-slate-200 px-2.5 py-2 text-left text-[12px] font-bold text-slate-700 transition hover:border-emerald-300 hover:bg-emerald-50 disabled:opacity-40">
                {busy === k ? <Loader2 size={14} className="animate-spin text-emerald-600" /> : <Icon size={14} className="text-emerald-600" />}{l}
              </button>
            ))}
          </div>
          {!ready && <p className="mt-2 text-[11px] text-slate-400">Connect WhatsApp to send.</p>}
        </div>
      </div>
    </div>
  );
}

function Chats({ ready }) {
  const [chats, setChats] = useState([]);
  const [selId, setSelId] = useState(null);
  const [msgs, setMsgs] = useState([]);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");
  const [showJump, setShowJump] = useState(false);
  const [zoom, setZoom] = useState(false);
  const [panelOpen, setPanelOpen] = useState(false); // the customer panel opens only when its button is pressed
  const scrollRef = useRef(null);
  const stickRef = useRef(true);      // true while the reader is at (or near) the bottom
  const lastIdRef = useRef(0);
  const openedRef = useRef(null);

  const sel = useMemo(() => chats.find((c) => c.chatId === selId) || null, [chats, selId]);

  const loadChats = useCallback(async () => {
    try {
      const { data } = await api.get("/whatsapp/chats");
      setChats((prev) => (JSON.stringify(prev) === JSON.stringify(data.data) ? prev : data.data));
    } catch { /* retried on the next tick */ }
  }, []);
  const loadMsgs = useCallback(async (chatId) => {
    try {
      const { data } = await api.get("/whatsapp/chats", { params: { chatId } });
      const list = data.data;
      const lastId = list.length ? list[list.length - 1].id : 0;
      // nothing new: leave the list (and the scroll position) alone
      if (openedRef.current === chatId && lastId === lastIdRef.current) return;
      lastIdRef.current = lastId;
      setMsgs(list);
    } catch { /* retried on the next tick */ }
  }, []);

  useEffect(() => { loadChats(); const t = setInterval(loadChats, 4000); return () => clearInterval(t); }, [loadChats]);
  useEffect(() => {
    if (!selId) return undefined;
    openedRef.current = null; lastIdRef.current = 0; stickRef.current = true;
    loadMsgs(selId).then(() => { openedRef.current = selId; });
    const t = setInterval(() => loadMsgs(selId), 3000);
    return () => clearInterval(t);
  }, [selId, loadMsgs]);

  const scrollToBottom = useCallback((smooth = false) => {
    const el = scrollRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: smooth ? "smooth" : "auto" });
    setShowJump(false);
  }, []);

  // new messages: follow them only when the reader is already at the bottom; otherwise stay where they are
  useEffect(() => {
    if (stickRef.current) scrollToBottom(false);
    else if (msgs.length) setShowJump(true);
  }, [msgs, scrollToBottom]);

  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    stickRef.current = atBottom;
    if (atBottom) setShowJump(false);
  };

  const send = async () => {
    if (!text.trim() || !sel) return;
    setSending(true);
    try {
      await api.post("/whatsapp/send", { to: sel.chatId, text });
      setText("");
      await api.post("/whatsapp/chats", { chatId: sel.chatId, action: "take_over" }).catch(() => {});
      stickRef.current = true;
      await loadMsgs(sel.chatId);
      loadChats();
    } catch (e) { Swal.fire("Error", errMsg(e, "Could not send"), "error"); } finally { setSending(false); }
  };
  const botToggle = async (action) => { await api.post("/whatsapp/chats", { chatId: sel.chatId, action }); loadChats(); };
  const afterQuickSend = async () => { if (sel) { stickRef.current = true; await loadMsgs(sel.chatId); loadChats(); } };

  const unreadChats = chats.filter((c) => c.unread > 0).length;
  const shown = chats.filter((c) => {
    if (search && !`${c.name} ${c.phone} ${c.lastBody}`.toLowerCase().includes(search.toLowerCase())) return false;
    if (filter === "unread") return c.unread > 0;
    if (filter === "orders") return !!c.hasOrder;
    if (filter === "agent") return !!c.needsAgent;
    if (filter === "query") return !!c.hasQuery;
    return true;
  });

  return (
    <div className="space-y-3">
      <StatCards />
      <div className="relative grid h-[calc(100vh-24rem)] min-h-[520px] overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-md md:grid-cols-[340px_1fr]">
        {/* chat list */}
        <div className={`${selId ? "hidden md:flex" : "flex"} min-h-0 flex-col border-r border-slate-200`}>
          <div className="border-b border-slate-100 bg-white px-3 pb-3 pt-3">
            <div className="mb-2 flex items-center justify-between px-1">
              <div className="flex items-center gap-2">
                <h2 className="text-base font-extrabold text-slate-800">Chats</h2>
                <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-bold text-emerald-700">{chats.length}</span>
              </div>
            </div>
            <div className="relative">
              <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name, number or message" className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2 pl-9 pr-3 text-sm outline-none transition focus:border-emerald-400 focus:bg-white focus:ring-2 focus:ring-emerald-100" />
            </div>
            <div className="mt-2 flex gap-1.5 overflow-x-auto">
              {FILTERS.map(([id, label]) => (
                <button key={id} onClick={() => setFilter(id)} className={`flex shrink-0 items-center gap-1 rounded-full border px-3 py-1 text-xs font-bold transition ${filter === id ? "border-slate-900 bg-slate-900 text-white" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"}`}>
                  {label}{id === "unread" && unreadChats > 0 && <span className={`rounded-full px-1.5 text-[10px] ${filter === id ? "bg-white/25" : "bg-emerald-500 text-white"}`}>{unreadChats}</span>}
                </button>
              ))}
            </div>
          </div>
          <div className="flex-1 overflow-y-auto">
            {shown.length === 0 && (
              <div className="p-8 text-center text-sm text-slate-400">
                <MessageCircle size={36} className="wa-animate-float mx-auto mb-2 text-slate-300" />
                {chats.length ? "No chats match." : "No chats yet. Customer messages will appear here."}
              </div>
            )}
            {shown.map((c, i) => (
              <button key={c.chatId} onClick={() => setSelId(c.chatId)} style={{ animationDelay: `${Math.min(i, 12) * 30}ms` }}
                className={`wa-animate-in-l relative flex w-full items-center gap-3 border-b border-slate-50 px-3 py-3 text-left transition-colors duration-150 hover:bg-emerald-50/50 ${selId === c.chatId ? "bg-emerald-50" : ""}`}>
                {selId === c.chatId && <span className="absolute inset-y-0 left-0 w-1 rounded-r bg-emerald-500" />}
                <Avatar chat={c} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className={`truncate text-[15px] text-slate-900 ${c.unread > 0 ? "font-extrabold" : "font-semibold"}`}>{displayName(c)}</span>
                    <span className={`shrink-0 text-[11px] ${c.unread > 0 ? "font-bold text-emerald-600" : "text-slate-400"}`}>{listTime(c.lastAt)}</span>
                  </div>
                  <div className="mt-0.5 flex items-center justify-between gap-2">
                    <span className={`truncate text-[13px] ${c.unread > 0 ? "font-medium text-slate-700" : "text-slate-500"}`}>{c.lastBody}</span>
                    <span className="flex shrink-0 items-center gap-1">
                      {c.needsAgent ? <span className="rounded-full bg-rose-100 px-1.5 py-0.5 text-[10px] font-bold text-rose-600">Agent</span> : null}
                      {!c.needsAgent && c.hasOrder ? <span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-700">Order</span> : null}
                      {c.unread > 0 && <span key={c.unread} className="wa-animate-badge flex h-5 min-w-5 items-center justify-center rounded-full bg-emerald-500 px-1.5 text-[11px] font-bold text-white">{c.unread}</span>}
                    </span>
                  </div>
                </div>
              </button>
            ))}
          </div>
        </div>

        {/* conversation */}
        <div className={`${selId ? "flex" : "hidden md:flex"} relative min-h-0 min-w-0 flex-col`}>
          {!sel ? (
            <div className="wa-chat-bg m-0 flex h-full flex-col items-center justify-center px-6 text-center">
              <div className="wa-animate-float mb-4 flex h-24 w-24 items-center justify-center rounded-full bg-white shadow-lg ring-8 ring-emerald-100/60"><MessageCircle size={44} className="text-emerald-500" /></div>
              <p className="text-xl font-extrabold text-slate-700">WhatsApp for IMS</p>
              <p className="mt-1 text-sm text-slate-500">Select a chat to read and reply.</p>
            </div>
          ) : (
            <>
              <div className="flex items-center gap-3 border-b border-slate-200 bg-white px-4 py-2.5 shadow-sm">
                <button className="rounded-full p-1 text-slate-500 hover:bg-slate-100 md:hidden" onClick={() => setSelId(null)}><ArrowLeft size={20} /></button>
                <Avatar chat={sel} size="w-11 h-11" text="text-base" onClick={() => setZoom(true)} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[15px] font-bold text-slate-900">{displayName(sel)}</div>
                  <div className="flex flex-wrap items-center gap-1.5 truncate text-xs text-slate-500">
                    {sel.phone ? <span>+{sel.phone}</span> : null}
                    <span className="rounded-full bg-sky-50 px-1.5 py-px text-[10px] font-bold text-sky-700">{sel.isSaved ? "Saved contact" : "Customer"}</span>
                    <span className={`inline-flex items-center gap-1 rounded-full px-1.5 py-px text-[10px] font-bold ${sel.needsAgent ? "bg-rose-50 text-rose-600" : "bg-emerald-50 text-emerald-700"}`}>
                      {sel.needsAgent ? <><UserRound size={10} /> waiting for the team</> : <><Bot size={10} /> auto-reply on</>}
                    </span>
                  </div>
                </div>
                <button onClick={() => setPanelOpen((v) => !v)} title="Customer details, orders, notes" className={`rounded-full p-2 transition ${panelOpen ? "bg-indigo-100 text-indigo-700" : "text-slate-500 hover:bg-slate-100"}`}><Info size={19} /></button>
                {sel.needsAgent
                  ? <button onClick={() => botToggle("resume_bot")} className="whitespace-nowrap rounded-full bg-indigo-600 px-3.5 py-1.5 text-xs font-bold text-white transition hover:bg-indigo-700 active:scale-95"><Bot size={12} className="mr-1 inline" />Turn auto-reply on</button>
                  : <button onClick={() => botToggle("take_over")} className="whitespace-nowrap rounded-full border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-bold text-slate-700 transition hover:bg-slate-50 active:scale-95"><UserRound size={12} className="mr-1 inline" />I&apos;ll handle this</button>}
              </div>

              <div ref={scrollRef} onScroll={onScroll} className="wa-chat-bg flex-1 overflow-y-auto px-4 py-3 md:px-8">
                {msgs.map((m, i) => {
                  const out = m.direction === "out";
                  const newDay = i === 0 || !sameDay(msgs[i - 1].createdAt, m.createdAt);
                  const first = i === 0 || msgs[i - 1].direction !== m.direction || newDay;
                  const mediaOnly = m.mediaFile && /^\[[a-z_]+\]$/.test(String(m.body || "").trim()); // the body is just "[image]": the picture says it all
                  return (
                    <React.Fragment key={m.id}>
                      {newDay && <div className="my-3 flex justify-center"><span className="rounded-full bg-white/95 px-3 py-1 text-xs font-semibold text-slate-600 shadow-sm">{dayLabel(m.createdAt)}</span></div>}
                      <div className={`flex items-end gap-2 ${out ? "justify-end" : "justify-start"} ${first ? "mt-2.5" : "mt-0.5"}`}>
                        {!out && (first ? <Avatar chat={sel} size="w-7 h-7" text="text-[11px]" /> : <span className="w-7 shrink-0" />)}
                        <div className={`${out ? "wa-animate-in-r" : "wa-animate-in-l"} relative max-w-[85%] px-3 pb-1 pt-1.5 text-[14.2px] leading-[19px] text-slate-900 shadow-sm md:max-w-[65%] ${out ? "bg-[#d9fdd3]" : "bg-white"} ${first ? (out ? "rounded-2xl rounded-br-md" : "rounded-2xl rounded-bl-md") : "rounded-2xl"}`}>
                          {out && (m.isBot || m.sentBy) && <div className={`mb-0.5 text-[11px] font-bold ${m.isBot ? "text-indigo-600" : "text-emerald-700"}`}>{m.isBot ? "Auto reply" : m.sentBy}</div>}
                          <Media m={m} />
                          {!mediaOnly && <span className="whitespace-pre-wrap break-words"><Rich text={m.body} /></span>}
                          <span className="float-right -mb-0.5 ml-3 mt-1.5 flex select-none items-center gap-0.5 text-[11px] text-slate-500">
                            {timeOnly(m.createdAt)}{out && <CheckCheck size={14} className="text-sky-500" />}
                          </span>
                          <span className="clear-both block" />
                        </div>
                      </div>
                    </React.Fragment>
                  );
                })}
              </div>

              {showJump && (
                <button onClick={() => { stickRef.current = true; scrollToBottom(true); }} className="wa-animate-pop absolute bottom-20 right-5 flex h-10 w-10 items-center justify-center rounded-full border bg-white text-slate-600 shadow-lg transition hover:bg-slate-50 active:scale-90" title="Jump to latest message">
                  <ArrowDown size={18} />
                </button>
              )}

              <div className="flex items-end gap-2 border-t border-slate-200 bg-white px-3 py-2.5">
                <textarea value={text} rows={1} onChange={(e) => setText(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }}
                  placeholder={ready ? "Type a message" : "Connect WhatsApp first"} disabled={!ready}
                  className="max-h-32 flex-1 resize-none rounded-3xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-sm outline-none transition focus:border-emerald-400 focus:bg-white focus:ring-2 focus:ring-emerald-100 disabled:bg-slate-100" />
                <button onClick={send} disabled={!ready || sending || !text.trim()} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-emerald-600 text-white shadow-md transition hover:scale-105 hover:bg-emerald-700 active:scale-95 disabled:opacity-40 disabled:hover:scale-100">
                  {sending ? <Loader2 size={18} className="animate-spin" /> : <Send size={18} />}
                </button>
              </div>
            </>
          )}
        </div>

        {sel && panelOpen ? <CustomerPanel key={sel.chatId} chat={sel} ready={ready} onSent={afterQuickSend} onClose={() => setPanelOpen(false)} onChanged={loadChats} /> : null}

        {zoom && sel && <AvatarZoom chat={sel} onClose={() => setZoom(false)} />}
      </div>
    </div>
  );
}

function AvatarZoom({ chat, onClose }) {
  const url = useAvatar(chat);
  if (!url) return null;
  return (
    <div className="wa-animate-fade fixed inset-0 z-[120] flex items-center justify-center bg-black/70 p-4" onClick={onClose}>
      <div className="wa-animate-pop text-center" onClick={(e) => e.stopPropagation()}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={url} alt={displayName(chat)} className="mx-auto max-h-[70vh] max-w-[86vw] rounded-2xl object-contain shadow-2xl" />
        <p className="mt-3 text-sm font-bold text-white">{displayName(chat)}</p>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ send an order update (preview, edit, then send)

function SendOrder({ ready }) {
  const [orderId, setOrderId] = useState("");
  const [kind, setKind] = useState("order_status");
  const [draft, setDraft] = useState(null);
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);

  const preview = async () => {
    if (!orderId.trim()) return;
    setLoading(true); setDraft(null);
    try { const { data } = await api.get("/whatsapp/order-preview", { params: { orderId: orderId.trim(), kind } }); setDraft(data.data); }
    catch (e) { Swal.fire("Not found", errMsg(e, "Could not load order"), "warning"); } finally { setLoading(false); }
  };
  const send = async () => {
    if (!draft.phone) return Swal.fire("No number", "This order has no customer mobile number. Enter one below.", "warning");
    setSending(true);
    try { await api.post("/whatsapp/send", { to: draft.phone, text: draft.text, orderGuid: draft.orderGuid }); Swal.fire("Sent", "The message has been sent.", "success"); }
    catch (e) { Swal.fire("Error", errMsg(e, "Could not send"), "error"); } finally { setSending(false); }
  };

  return (
    <div className="bg-white border rounded-xl p-4 space-y-3">
      <p className="text-sm text-slate-500">Look up an order, review the message, edit it if you like, then send it to the customer.</p>
      <div className="flex flex-wrap gap-2">
        <input value={orderId} onChange={(e) => setOrderId(e.target.value)} onKeyDown={(e) => e.key === "Enter" && preview()} placeholder="Order ID" className="border rounded-lg px-3 py-2 text-sm flex-1 min-w-40" />
        <select value={kind} onChange={(e) => setKind(e.target.value)} className="border rounded-lg px-3 py-2 text-sm">
          <option value="order_status">Order status</option><option value="order_tracking">Tracking</option><option value="order_warranty">Warranty</option><option value="order_payment">Payment / invoice</option><option value="order_installation">Installation</option>
        </select>
        <button onClick={preview} disabled={loading} className="px-4 py-2 rounded-lg bg-indigo-600 text-white text-sm">{loading ? <Loader2 size={14} className="animate-spin" /> : "Preview"}</button>
      </div>
      {draft && (
        <>
          <div className="text-xs text-slate-500">Customer: <b>{draft.customer || "—"}</b> · Order <b>{draft.orderId}</b></div>
          <div className="flex items-center gap-2"><span className="text-sm text-slate-600">To</span>
            <input value={draft.phone} onChange={(e) => setDraft({ ...draft, phone: e.target.value })} placeholder="10-digit mobile" className="border rounded-lg px-3 py-1.5 text-sm w-48" /></div>
          <textarea value={draft.text} onChange={(e) => setDraft({ ...draft, text: e.target.value })} rows={12} className="w-full border rounded-lg p-3 text-sm font-mono" />
          <button onClick={send} disabled={!ready || sending} className="px-4 py-2 rounded-lg bg-emerald-600 text-white text-sm disabled:opacity-50"><Send size={14} className="inline mr-1" />{ready ? "Send on WhatsApp" : "Connect WhatsApp first"}</button>
        </>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ Q&A manager + unanswered list

function Faq() {
  const [rows, setRows] = useState([]);
  const [unanswered, setUnanswered] = useState([]);
  const [form, setForm] = useState(null);
  const [filter, setFilter] = useState("");

  const load = useCallback(async () => {
    const [a, b] = await Promise.all([api.get("/whatsapp/faq"), api.get("/whatsapp/faq", { params: { view: "unanswered" } })]);
    setRows(a.data.data); setUnanswered(b.data.data);
  }, []);
  useEffect(() => { load().catch((e) => Swal.fire("Error", errMsg(e, "Could not load"), "error")); }, [load]);

  const save = async () => {
    try {
      const body = { ...form, menuNo: form.menuNo === "" ? null : Number(form.menuNo) };
      if (form.id) await api.put("/whatsapp/faq", body); else await api.post("/whatsapp/faq", body);
      setForm(null); load();
    } catch (e) { Swal.fire("Error", errMsg(e, "Could not save"), "error"); }
  };
  const del = async (r) => {
    const x = await Swal.fire({ title: "Delete?", text: r.question, icon: "warning", showCancelButton: true });
    if (x.isConfirmed) { await api.delete("/whatsapp/faq", { params: { id: r.id } }); load(); }
  };
  const shown = rows.filter((r) => !filter || `${r.question} ${r.keywords} ${r.category}`.toLowerCase().includes(filter.toLowerCase()));

  return (
    <div className="space-y-4">
      {unanswered.length > 0 && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-3">
          <div className="text-sm font-semibold text-amber-800 mb-2">The bot did not understand these messages ({unanswered.length}). Add an answer to teach it.</div>
          <div className="space-y-1 max-h-48 overflow-y-auto">
            {unanswered.map((u) => (
              <div key={u.id} className="flex items-center justify-between gap-2 bg-white rounded-lg px-3 py-1.5 text-sm">
                <span className="truncate">“{u.body}” <span className="text-xs text-slate-400">— {u.name || u.phone || ""} {fmtTime(u.createdAt)}</span></span>
                <button onClick={() => setForm({ ...EMPTY_FAQ, question: u.body, keywords: u.body.toLowerCase(), resolveMessageId: u.id })} className="text-xs px-2 py-1 rounded bg-amber-600 text-white shrink-0">Add answer</button>
              </div>
            ))}
          </div>
        </div>
      )}
      <div className="flex gap-2">
        <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Search questions / keywords" className="border rounded-lg px-3 py-2 text-sm flex-1" />
        <button onClick={() => setForm({ ...EMPTY_FAQ })} className="px-4 py-2 rounded-lg bg-indigo-600 text-white text-sm"><Plus size={14} className="inline mr-1" />Add</button>
      </div>
      <p className="text-xs text-slate-500">{rows.length} entries. Fill in your company&apos;s real details wherever you see <b>[ ]</b>. Entries with a menu number appear in the customer menu.</p>
      <div className="bg-white border rounded-xl overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-slate-600 text-left"><tr><th className="p-2 w-12">Menu</th><th className="p-2">Question</th><th className="p-2">Category</th><th className="p-2">Type</th><th className="p-2">Keywords</th><th className="p-2 w-20" /></tr></thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.id} className={`border-t ${r.isActive ? "" : "opacity-50"}`}>
                <td className="p-2 font-semibold">{r.menuNo || ""}</td><td className="p-2">{r.question}</td><td className="p-2 text-slate-500">{r.category}</td>
                <td className="p-2 text-xs text-slate-500">{ANSWER_TYPES.find((t) => t[0] === r.answerType)?.[1]}</td>
                <td className="p-2 text-xs text-slate-400 max-w-xs truncate">{r.keywords}</td>
                <td className="p-2 whitespace-nowrap">
                  <button onClick={() => setForm({ ...r, menuNo: r.menuNo ?? "", isActive: !!r.isActive })} className="p-1 text-slate-500 hover:text-indigo-600"><Pencil size={15} /></button>
                  <button onClick={() => del(r)} className="p-1 text-slate-500 hover:text-red-600"><Trash2 size={15} /></button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {form && (
        <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl w-full max-w-2xl max-h-[90vh] overflow-y-auto p-5 space-y-3">
            <div className="flex items-center justify-between"><h2 className="font-bold">{form.id ? "Edit" : "Add"} question</h2><button onClick={() => setForm(null)}><X size={18} /></button></div>
            <label className="block text-sm">Question (label for admins)<input value={form.question} onChange={(e) => setForm({ ...form, question: e.target.value })} className="mt-1 w-full border rounded-lg px-3 py-2" /></label>
            <label className="block text-sm">Keywords (comma separated; any language)<textarea value={form.keywords} onChange={(e) => setForm({ ...form, keywords: e.target.value })} rows={3} className="mt-1 w-full border rounded-lg px-3 py-2" /></label>
            <div className="grid grid-cols-3 gap-2">
              <label className="block text-sm">Category<input value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} className="mt-1 w-full border rounded-lg px-3 py-2" /></label>
              <label className="block text-sm">Menu number (1-9, or empty)<input value={form.menuNo} onChange={(e) => setForm({ ...form, menuNo: e.target.value })} className="mt-1 w-full border rounded-lg px-3 py-2" /></label>
              <label className="block text-sm">Type<select value={form.answerType} onChange={(e) => setForm({ ...form, answerType: e.target.value })} className="mt-1 w-full border rounded-lg px-2 py-2">{ANSWER_TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
            </div>
            <p className="text-xs text-slate-500">The bot replies in the customer&apos;s language (first reply is English).{form.answerType.startsWith("order_") && " Order details are added below this text automatically."}</p>
            <label className="block text-sm">Answer — English (default)
              <textarea value={form.answerEn} onChange={(e) => setForm({ ...form, answerEn: e.target.value })} rows={5} className="mt-1 w-full border rounded-lg px-3 py-2 font-mono text-sm" /></label>
            <label className="block text-sm">Answer — Hindi in Roman script
              <textarea value={form.answer} onChange={(e) => setForm({ ...form, answer: e.target.value })} rows={5} className="mt-1 w-full border rounded-lg px-3 py-2 font-mono text-sm" /></label>
            <label className="block text-sm">Answer — Hindi in Devanagari <span className="text-slate-400">(if empty, the Roman-script answer is used)</span>
              <textarea value={form.answerHi} onChange={(e) => setForm({ ...form, answerHi: e.target.value })} rows={4} className="mt-1 w-full border rounded-lg px-3 py-2 font-mono text-sm" /></label>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.isActive} onChange={(e) => setForm({ ...form, isActive: e.target.checked })} />Active</label>
            <div className="flex justify-end gap-2"><button onClick={() => setForm(null)} className="px-4 py-2 rounded-lg border">Cancel</button><button onClick={save} className="px-4 py-2 rounded-lg bg-indigo-600 text-white"><Save size={14} className="inline mr-1" />Save</button></div>
          </div>
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ greeting, menu, dispatch message and switches (all edited here)

const LANG_TABS = [["en", "English"], ["hl", "Hindi (Roman)"], ["hi", "हिन्दी"]];

function Messages() {
  const [data, setData] = useState(null);
  const [lang, setLang] = useState("en");
  const [texts, setTexts] = useState({});      // field key -> { en, hl, hi }
  const [dispatch, setDispatch] = useState({});
  const [menu, setMenu] = useState([]);
  const [settings, setSettings] = useState({});
  const [saving, setSaving] = useState(false);
  const dispatchRef = useRef(null);

  const load = useCallback(async () => {
    const { data: res } = await api.get("/whatsapp/settings");
    const d = res.data;
    setData(d);
    setTexts(Object.fromEntries(d.texts.map((f) => [f.key, { ...f.values }])));
    setDispatch({ ...d.dispatch.values });
    setMenu(d.menu.map((m) => ({ ...m })));
    setSettings({ ...d.settings });
  }, []);
  useEffect(() => { load().catch((e) => Swal.fire("Error", errMsg(e, "Could not load"), "error")); }, [load]);

  const save = async () => {
    setSaving(true);
    try {
      await api.put("/whatsapp/settings", { texts, dispatch, menu, settings });
      Swal.fire({ title: "Saved", text: "The bot uses the new texts from the next message.", icon: "success", timer: 1600, showConfirmButton: false });
      load();
    } catch (e) { Swal.fire("Error", errMsg(e, "Could not save"), "error"); } finally { setSaving(false); }
  };

  const insert = (token) => {
    const el = dispatchRef.current;
    const cur = dispatch[lang] || "";
    if (!el) return setDispatch({ ...dispatch, [lang]: cur + token });
    const a = el.selectionStart ?? cur.length, b = el.selectionEnd ?? cur.length;
    setDispatch({ ...dispatch, [lang]: cur.slice(0, a) + token + cur.slice(b) });
    requestAnimationFrame(() => { el.focus(); el.selectionStart = el.selectionEnd = a + token.length; });
  };

  if (!data) return <div className="flex items-center gap-2 text-sm text-slate-500"><Loader2 size={16} className="animate-spin" /> Loading…</div>;
  const labelKey = { en: "labelEn", hl: "labelHl", hi: "labelHi" }[lang];
  const card = "rounded-2xl border border-slate-200 bg-white p-4 space-y-3";
  const input = "w-full rounded-lg border px-3 py-2 text-sm";

  return (
    <div className="w-full space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex gap-1 rounded-xl bg-slate-100 p-1">
          {LANG_TABS.map(([id, label]) => (
            <button key={id} onClick={() => setLang(id)} className={`rounded-lg px-3 py-1.5 text-sm font-bold ${lang === id ? "bg-white text-emerald-700 shadow-sm" : "text-slate-500"}`}>{label}</button>
          ))}
        </div>
        <button onClick={save} disabled={saving} className="rounded-lg bg-emerald-600 px-5 py-2 text-sm font-bold text-white disabled:opacity-50">
          {saving ? <Loader2 size={14} className="mr-1 inline animate-spin" /> : <Save size={14} className="mr-1 inline" />}Save all
        </button>
      </div>
      <p className="text-xs text-slate-500">Everything the customer reads can be changed here. The language tab above decides which version you are editing; the bot answers in the language the customer writes in.</p>

      <div className={card}>
        <h3 className="font-extrabold text-slate-800">Menu</h3>
        <p className="text-xs text-slate-500">The numbered lines of the menu. What each number does (order status, tracking, customer care ...) is set in the Questions &amp; Answers tab.</p>
        <div className="space-y-2">
          {menu.map((m, i) => (
            <div key={m.id} className="flex items-center gap-2">
              <span className="w-7 text-center text-sm font-extrabold text-emerald-700">{m.menuNo}</span>
              <input value={m[labelKey] || ""} onChange={(e) => setMenu(menu.map((x, j) => (j === i ? { ...x, [labelKey]: e.target.value } : x)))} className={input} />
            </div>
          ))}
        </div>
      </div>

      <div className={card}>
        <h3 className="font-extrabold text-slate-800">Greeting and automatic messages</h3>
        <p className="text-xs text-slate-500">Every sentence the customer gets automatically. Words in {"{{double braces}}"} are filled in by the system.</p>
        {data.texts.filter((f) => !f.short).map((f) => (
          <div key={f.key}>
            <div className="mb-1 flex items-center justify-between gap-2">
              <label className="text-sm font-semibold text-slate-700">{f.label}</label>
              <button onClick={() => setTexts({ ...texts, [f.key]: { ...texts[f.key], [lang]: f.defaults[lang] } })} className="flex items-center gap-1 text-xs text-slate-400 hover:text-emerald-600"><RotateCcw size={11} />Starting text</button>
            </div>
            {f.help && <p className="mb-1 text-xs text-slate-400">{f.help}</p>}
            <textarea value={texts[f.key]?.[lang] || ""} onChange={(e) => setTexts({ ...texts, [f.key]: { ...texts[f.key], [lang]: e.target.value } })} rows={f.rows || 3} className={`${input} font-mono`} />
          </div>
        ))}
      </div>

      <details className={card}>
        <summary className="cursor-pointer font-extrabold text-slate-800">Words used in the order details (Order, Date, Status, Tracking ID ...)</summary>
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          {data.texts.filter((f) => f.short).map((f) => (
            <label key={f.key} className="block text-xs font-semibold text-slate-500">{f.label}
              <div className="mt-0.5 flex gap-1">
                <input value={texts[f.key]?.[lang] || ""} onChange={(e) => setTexts({ ...texts, [f.key]: { ...texts[f.key], [lang]: e.target.value } })} className="w-full rounded-lg border px-2.5 py-1.5 text-sm font-normal text-slate-800" />
                <button type="button" onClick={() => setTexts({ ...texts, [f.key]: { ...texts[f.key], [lang]: f.defaults[lang] } })} title="Starting text" className="rounded-lg border px-1.5 text-slate-400 hover:text-emerald-600"><RotateCcw size={12} /></button>
              </div>
            </label>
          ))}
        </div>
      </details>

      <div className={card}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-extrabold text-slate-800">Dispatch message</h3>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={settings.dispatchNotice === "1"} onChange={(e) => setSettings({ ...settings, dispatchNotice: e.target.checked ? "1" : "0" })} />Send it automatically when an order is dispatched</label>
        </div>
        <p className="text-xs text-slate-500">Sent to every mobile number on the order as soon as the courier and tracking ID are saved. A line with a placeholder that has no value (for example no expected date) is left out. Click a placeholder to add it where the cursor is.</p>
        <div className="flex flex-wrap gap-1.5">
          {data.dispatch.placeholders.map(([tok, what]) => (
            <button key={tok} onClick={() => insert(tok)} title={what} className="rounded-full bg-emerald-50 px-2.5 py-1 font-mono text-[11px] font-bold text-emerald-700 hover:bg-emerald-100">{tok}</button>
          ))}
        </div>
        <textarea ref={dispatchRef} value={dispatch[lang] || ""} onChange={(e) => setDispatch({ ...dispatch, [lang]: e.target.value })} rows={14} className={`${input} font-mono`} />
        <div className="flex items-center justify-between gap-2">
          <label className="flex items-center gap-2 text-sm">Send the customer the version in
            <select value={settings.dispatchLang} onChange={(e) => setSettings({ ...settings, dispatchLang: e.target.value })} className="rounded-lg border px-2 py-1 text-sm">
              {LANG_TABS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select>
          </label>
          <button onClick={() => setDispatch({ ...dispatch, [lang]: data.dispatch.defaults[lang] })} className="flex items-center gap-1 text-xs text-slate-400 hover:text-emerald-600"><RotateCcw size={11} />Starting text</button>
        </div>
      </div>

      <div className={card}>
        <h3 className="font-extrabold text-slate-800">Other settings</h3>
        <label className="block text-sm">Saved contacts: the bot answers them only when the message starts with one of these characters
          <input value={settings.savedContactPrefix || ""} onChange={(e) => setSettings({ ...settings, savedContactPrefix: e.target.value })} className={`${input} mt-1 font-mono`} />
          <span className="text-xs text-slate-400">A number saved in your phone is chatted with normally. It gets the bot only for a message like <b>#menu</b>. Customers (not saved) always get the bot. Letters, digits and spaces are not allowed here.</span>
        </label>
        <label className="block text-sm">Company named in the greeting when the customer has no order
          <select value={settings.defaultCompanyGuid || ""} onChange={(e) => setSettings({ ...settings, defaultCompanyGuid: e.target.value })} className={`${input} mt-1`}>
            <option value="">Automatic (the only company, or none)</option>
            {data.companies.map((c) => <option key={c.guid} value={c.guid}>{c.name}</option>)}
          </select>
        </label>
        <label className="block text-sm">Web address of this IMS (used in tracking links)
          <input value={settings.publicBaseUrl || ""} onChange={(e) => setSettings({ ...settings, publicBaseUrl: e.target.value })} placeholder="https://ims.yourcompany.com" className={`${input} mt-1`} />
          <span className="text-xs text-slate-400">Filled in by itself when you open this page on the live server. It lets a tracking link copy the tracking ID for couriers whose own link cannot carry it.</span>
        </label>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ try the bot without WhatsApp

function TestBot() {
  const [phone, setPhone] = useState("");
  const [text, setText] = useState("");
  const [log, setLog] = useState([]);
  const [session] = useState(() => Math.random().toString(36).slice(2));
  const [busy, setBusy] = useState(false);
  const scrollRef = useRef(null);
  useEffect(() => { scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight }); }, [log]);

  const ask = async (msg) => {
    const m = (msg ?? text).trim();
    if (!m) return;
    setText(""); setBusy(true);
    setLog((l) => [...l, { who: "you", body: m }]);
    try {
      const { data } = await api.post("/whatsapp/simulate", { phone, text: m, session });
      const r = data.data;
      setLog((l) => [...l, { who: "bot", body: r.reply, meta: [r.matchedBy && `matched by ${r.matchedBy}`, r.unanswered && "UNANSWERED", r.handoff && "HANDOFF"].filter(Boolean).join(" · ") }]);
    } catch (e) { setLog((l) => [...l, { who: "bot", body: errMsg(e, "Error") }]); } finally { setBusy(false); }
  };

  return (
    <div className="bg-white border rounded-xl flex flex-col h-[65vh] overflow-hidden shadow-sm">
      <div className="p-3 border-b flex items-center gap-2 text-sm bg-slate-50">
        <span className="text-slate-600">Customer mobile (to test the number match):</span>
        <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="10 digits; empty = no number match" className="border rounded-lg px-3 py-1.5 flex-1 bg-white" />
      </div>
      <div ref={scrollRef} className="flex-1 overflow-y-auto p-3 space-y-1.5 bg-[#efeae2]">
        {log.length === 0 && <p className="text-sm text-slate-500">Type “hi” to see the menu. Leave the number empty to see the bot ask for an Order ID.</p>}
        {log.map((m, i) => (
          <div key={i} className={`flex ${m.who === "you" ? "justify-end" : "justify-start"}`}>
            <div className={`max-w-[85%] rounded-lg px-2.5 py-1.5 text-sm whitespace-pre-wrap break-words shadow-sm ${m.who === "you" ? "bg-[#d9fdd3]" : "bg-white"}`}><Rich text={m.body} />{m.meta ? <div className="text-[10px] text-slate-400 mt-1">{m.meta}</div> : null}</div>
          </div>
        ))}
      </div>
      <div className="p-2 border-t flex gap-2 bg-slate-50">
        <input value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === "Enter" && ask()} placeholder="Type as the customer would…" className="flex-1 border rounded-3xl px-4 py-2 text-sm bg-white outline-none focus:border-emerald-500" />
        <button onClick={() => ask()} disabled={busy} className="w-10 h-10 rounded-full bg-emerald-600 text-white flex items-center justify-center disabled:opacity-50"><Send size={16} /></button>
      </div>
    </div>
  );
}
