"use client";
import React, { useState, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { Bell, Package, Receipt, Truck, Clock } from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import Swal from "sweetalert2";
import api from "@/lib/client/apiClient";

const parseOrderId = (text) => {
  if (!text) return null;
  const match = text.match(/order\s*(?:#|id)?\s*[:-]?\s*([A-Za-z0-9-]+)/i);
  return match ? match[1] : null;
};

export default function NotificationPanel() {
  const [isOpen, setIsOpen] = useState(false);
  const [notifications, setNotifications] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const panelRef = useRef(null);
  const router = useRouter();
  // Tracks guids already seen so a poll tick can tell which notifications
  // are genuinely new (to fire a desktop Notification) vs. just a refetch
  // of the same list. null until the first fetch completes.
  const seenGuidsRef = useRef(null);
  // Task alerts (assigned / due soon / overdue / completed) also get a
  // friendly pop-up. Remembered per browser session so a page reload doesn't
  // replay ones already shown.
  const toastedRef = useRef(null);
  const toastChainRef = useRef(Promise.resolve());
  const loadToasted = () => {
    if (toastedRef.current) return toastedRef.current;
    let ids = [];
    try { ids = JSON.parse(sessionStorage.getItem("toastedTaskNotifs") || "[]"); } catch {}
    toastedRef.current = new Set(ids);
    return toastedRef.current;
  };
  const saveToasted = () => {
    try { sessionStorage.setItem("toastedTaskNotifs", JSON.stringify([...toastedRef.current].slice(-200))); } catch {}
  };

  const showTaskToasts = (list) => {
    const toasted = loadToasted();
    const fresh = list.filter((n) => !n.isRead && n.link === "/tasks" && !toasted.has(n.guid));
    if (fresh.length === 0) return;
    // Don't replace a dialog the user is in the middle of (confirm, form...).
    if (Swal.isVisible()) return;
    fresh.forEach((n) => toasted.add(n.guid));
    saveToasted();

    const iconFor = (n) => (n.type === "warning" ? "warning" : n.type === "success" ? "success" : "info");
    const open = (opts, markRead) =>
      Swal.fire({
        toast: true, position: "top-end", timer: 9000, timerProgressBar: true, showCloseButton: true,
        showConfirmButton: true, confirmButtonText: "View tasks", confirmButtonColor: "#4f46e5",
        didOpen: (el) => { el.onmouseenter = Swal.stopTimer; el.onmouseleave = Swal.resumeTimer; },
        ...opts,
      }).then(async (r) => {
        if (!r.isConfirmed) return;
        try { await Promise.all(markRead.map((g) => api.put(`/notifications/${g}/read`))); } catch {}
        window.dispatchEvent(new Event("notificationsUpdated"));
        router.push("/tasks");
      });

    if (fresh.length > 2) {
      const warn = fresh.some((n) => n.type === "warning");
      toastChainRef.current = toastChainRef.current.then(() =>
        open({ icon: warn ? "warning" : "info", title: `${fresh.length} task updates`, text: fresh.slice(0, 3).map((n) => n.title).join(" · ") }, fresh.map((n) => n.guid))
      );
      return;
    }
    fresh.forEach((n) => {
      toastChainRef.current = toastChainRef.current.then(() =>
        open({ icon: iconFor(n), title: n.title, text: n.message }, [n.guid])
      );
    });
  };

  async function fetchNotifications() {
    try {
      const { data } = await api.get("/notifications?limit=50");
      const list = data.notifications || [];

      if (seenGuidsRef.current) {
        const newOnes = list.filter((n) => !n.isRead && !seenGuidsRef.current.has(n.guid));
        if (newOnes.length && typeof Notification !== "undefined" && Notification.permission === "granted") {
          newOnes.forEach((n) => new Notification(n.title, { body: n.message }));
        }
      }
      seenGuidsRef.current = new Set(list.map((n) => n.guid));
      showTaskToasts(list);

      setNotifications(list);
      setUnreadCount(data.unreadCount || 0);
    } catch (err) {
      console.error("Failed to fetch notifications:", err);
    }
  }

  useEffect(() => {
    fetchNotifications();
    const handleSync = () => fetchNotifications();
    window.addEventListener("notificationsUpdated", handleSync);
    return () => window.removeEventListener("notificationsUpdated", handleSync);
  }, []);

  // Polling instead of a dedicated SSE connection — see AppDataContext.jsx's
  // pollTick for why: a permanently-open connection per tab pins one of the
  // few worker processes/threads Passenger-based shared hosting gives this
  // app, and every other request queues behind it and hangs.
  useEffect(() => {
    const POLL_INTERVAL = 4000;
    const interval = setInterval(() => {
      if (!document.hidden) fetchNotifications();
    }, POLL_INTERVAL);
    const onVisible = () => {
      if (!document.hidden) fetchNotifications();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  useEffect(() => {
    if (typeof Notification !== "undefined" && Notification.permission !== "denied") {
      Notification.requestPermission();
    }
  }, []);

  useEffect(() => {
    const handleClickOutside = (event) => {
      if (panelRef.current && !panelRef.current.contains(event.target)) {
        setIsOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const markAsRead = async (guid) => {
    try {
      await api.put(`/notifications/${guid}/read`);
      setNotifications((prev) => prev.map((n) => (n.guid === guid ? { ...n, isRead: 1 } : n)));
      setUnreadCount((prev) => Math.max(0, prev - 1));
      window.dispatchEvent(new Event("notificationsUpdated"));
    } catch (err) {
      console.error("Failed to mark read", err);
    }
  };

  const markAllAsRead = async () => {
    try {
      await api.put("/notifications/read-all");
      setNotifications((prev) => prev.map((n) => ({ ...n, isRead: 1 })));
      setUnreadCount(0);
      window.dispatchEvent(new Event("notificationsUpdated"));
    } catch (err) {
      console.error("Failed to mark all read", err);
    }
  };

  // The order a notification is about, read from its text ("Order 123 changed...", 'Draft order "X" was sent...'), so the page it opens can show just that order.
  const orderIdOf = (notif) => {
    const m = /\border\s+#?"?([A-Za-z0-9][^\s",]*?)"?(?=[\s,]|\.?$|\.\s)/i.exec(String(notif.message || ""));
    return m ? m[1] : "";
  };
  // Adds ?find=<order> (and the Payment tab for payment notices) to a Billing / Dispatch / Order Processing link that has none yet.
  const withOrder = (notif, link) => {
    if (!/^\/(billing|dispatch|orderTracking)$/.test(link)) return link;
    const id = orderIdOf(notif);
    if (!id) return link;
    const tab = link === "/billing" && /payment/i.test(notif.title || "") ? "tab=payment&" : "";
    return `${link}?${tab}find=${encodeURIComponent(id)}`;
  };

  const handleNotificationClick = (notif) => {
    if (!notif.isRead) markAsRead(notif.guid);
    setIsOpen(false);

    if (notif.link && typeof notif.link === "string" && notif.link.startsWith("/")) {
      router.push(withOrder(notif, notif.link));
      return;
    }

    const titleLower = (notif.title || "").toLowerCase();
    const messageLower = (notif.message || "").toLowerCase();

    // C-S Transfer notifications (older ones carry only the transfer id as link) open their own pages, not the main Billing.
    if (notif.type === "stock-transfer") {
      router.push(titleLower.includes("bill to make") || titleLower.includes("for billing") || titleLower.includes("returned") ? "/stockTransferBilling" : titleLower.includes("to approve") ? "/stockTransferIncoming" : "/stockTransferSent");
      return;
    }

    if (titleLower.includes("billing") || messageLower.includes("billing")) {
      router.push(withOrder(notif, "/billing"));
    } else if (
      titleLower.includes("dispatch") || messageLower.includes("dispatch") ||
      titleLower.includes("logistics") || messageLower.includes("logistics")
    ) {
      router.push(withOrder(notif, "/dispatch"));
    } else if (
      titleLower.includes("model") || messageLower.includes("model") ||
      titleLower.includes("approval") || messageLower.includes("approval")
    ) {
      router.push("/itemMaster");
    } else {
      router.push(withOrder(notif, "/orderTracking"));
    }
  };

  const getIcon = (title) => {
    if ((title || "").includes("Billing")) return <Receipt className="text-yellow-500" size={16} />;
    if ((title || "").includes("Dispatch") || (title || "").includes("Logistics")) return <Truck className="text-emerald-500" size={16} />;
    return <Package className="text-indigo-500" size={16} />;
  };

  return (
    <div className="relative" ref={panelRef}>
      <button
        onClick={() => setIsOpen((prev) => !prev)}
        className="relative p-2 rounded-full hover:bg-slate-100 transition-colors"
      >
        <Bell size={20} className="text-slate-600" />
        {unreadCount > 0 && (
          <span className="absolute top-1 right-1 bg-red-500 text-white text-[10px] font-bold w-4 h-4 rounded-full flex items-center justify-center animate-pulse">
            {unreadCount > 9 ? "9+" : unreadCount}
          </span>
        )}
      </button>

      {isOpen && (
        <div className="absolute right-0 mt-2 w-[26rem] max-w-[90vw] max-h-[85vh] bg-white border border-slate-200 rounded-xl shadow-2xl z-50 flex flex-col overflow-hidden animate-in fade-in slide-in-from-top-2 duration-200">
          <div className="p-3.5 border-b border-slate-200 flex items-center justify-between bg-slate-50/80 backdrop-blur-sm">
            <div className="flex items-center gap-2">
              <h3 className="font-bold text-slate-800 flex items-center gap-2">
                Notifications
                {unreadCount > 0 && (
                  <span className="bg-indigo-100 text-indigo-700 text-[10px] px-2 py-0.5 rounded-full font-bold shadow-sm">
                    {unreadCount} new
                  </span>
                )}
              </h3>
              <button
                onClick={() => {
                  setIsOpen(false);
                  router.push("/notifications");
                }}
                className="text-xs text-slate-500 font-semibold hover:text-slate-900 transition underline decoration-slate-300 underline-offset-2 ml-2"
              >
                View all
              </button>
            </div>
            {unreadCount > 0 && (
              <button
                onClick={markAllAsRead}
                className="text-xs text-indigo-600 font-bold hover:text-indigo-800 transition bg-indigo-50 hover:bg-indigo-100 px-2 py-1 rounded"
              >
                Mark all read
              </button>
            )}
          </div>

          <div className="overflow-y-auto flex-1 divide-y divide-slate-100">
            {notifications.length === 0 ? (
              <div className="text-center p-8 text-slate-400 flex flex-col items-center">
                <Bell size={36} className="mb-3 opacity-20" />
                <p className="text-sm font-semibold text-slate-500">All caught up!</p>
                <p className="text-xs mt-1">No new notifications.</p>
              </div>
            ) : (
              notifications.map((notif) => (
                <div
                  key={notif.guid}
                  onClick={() => handleNotificationClick(notif)}
                  className={`relative p-3.5 cursor-pointer transition-colors flex gap-3 ${
                    notif.isRead ? "bg-white hover:bg-slate-50/80" : "bg-indigo-50/40 hover:bg-indigo-50/80"
                  }`}
                >
                  {!notif.isRead && <div className="absolute left-0 top-0 bottom-0 w-[3px] bg-indigo-500" />}
                  <div className="flex-shrink-0 mt-0.5">
                    <div className={`p-2 rounded-full ${notif.isRead ? "bg-slate-100/80" : "bg-white shadow-sm ring-1 ring-slate-200/50"}`}>
                      {getIcon(notif.title)}
                    </div>
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex justify-between items-start mb-1.5 gap-2">
                      <h4 className={`text-sm truncate pr-2 ${notif.isRead ? "text-slate-600 font-medium" : "text-slate-900 font-semibold"}`}>
                        {notif.title}
                      </h4>
                      <span className="text-[10px] text-slate-400 whitespace-nowrap flex items-center gap-1 font-medium shrink-0 mt-0.5">
                        <Clock size={10} />
                        {formatDistanceToNow(new Date(notif.createdAt), { addSuffix: true })}
                      </span>
                    </div>
                    <p className={`text-xs leading-relaxed ${notif.isRead ? "text-slate-500 line-clamp-2" : "text-slate-700 line-clamp-3"}`}>
                      {notif.message}
                    </p>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
