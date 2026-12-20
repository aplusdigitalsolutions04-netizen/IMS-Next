"use client";
import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Mail, ChevronRight, MailCheck } from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import api from "@/lib/client/apiClient";
import WidgetShell, { WidgetSkeleton, WidgetRow, Chip } from "@/components/dashboard/WidgetShell";

// Dashboard card for the email inbox: unread / today counts and the latest
// few messages. Read-only; opening, replying and marking read all happen in
// the Email Inbox page.
export default function MailWidget() {
  const router = useRouter();
  const [data, setData] = useState(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    api.get("/email-inbox/summary").then((res) => setData(res.data)).catch(() => setFailed(true));
  }, []);

  if (failed) return null;
  if (!data) return <WidgetSkeleton />;

  return (
    <WidgetShell
      icon={Mail}
      tone="sky"
      title="Mail Inbox"
      chips={<>
        {data.unread > 0 && <Chip>{data.unread.toLocaleString("en-IN")} unread</Chip>}
        {data.today > 0 && <Chip tone="emerald">{data.today} today</Chip>}
      </>}
      actionLabel="Open inbox"
      onAction={() => router.push("/emailInbox")}
    >
      {data.latest.length === 0 ? (
        <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-3 text-xs font-semibold text-slate-500">
          <MailCheck size={15} className="shrink-0" /> No mails yet.
        </div>
      ) : (
        <div className="space-y-2">
          {data.latest.map((m) => (
            <WidgetRow key={m.guid} state={m.isRead ? "normal" : "new"} onClick={() => router.push("/emailInbox")}>
              <span className="flex min-w-0 items-center gap-2.5">
                {!m.isRead && <span className="h-2 w-2 shrink-0 rounded-full bg-indigo-500" />}
                <span className="min-w-0">
                  <span className={`block truncate ${m.isRead ? "font-semibold" : "font-bold"}`}>{m.fromName || m.fromAddress}</span>
                  <span className="block truncate text-[11px] font-medium text-slate-500">{m.subject || "(no subject)"}</span>
                  {m.accountName && <span className="block truncate text-[10px] font-semibold text-indigo-500">To: {m.accountName}</span>}
                </span>
              </span>
              <span className="shrink-0 text-[11px] font-semibold text-slate-400">
                {m.receivedAt ? formatDistanceToNow(new Date(m.receivedAt), { addSuffix: true }) : ""}
              </span>
            </WidgetRow>
          ))}
        </div>
      )}
    </WidgetShell>
  );

}
