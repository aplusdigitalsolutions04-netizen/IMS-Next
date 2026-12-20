"use client";
import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useTheme } from "next-themes";
import { Sun, Moon, Monitor, Home, Table2, CalendarClock, RotateCcw, ChevronLeft, Loader2, Check, ArrowUp, ArrowDown, Eye, EyeOff, LayoutList } from "lucide-react";
import { MAIN_MENU, SETTINGS_MENU } from "@/components/common/Sidebar";
import { getStoredUser } from "@/lib/client/auth";
import { hasPermission } from "@/lib/client/rbac";
import { useDayFilterOptions } from "@/lib/client/dayFilter";
import { getPrefs, loadPrefs, savePrefs, resetPrefs } from "@/lib/client/preferences";
import { useToast } from "@/lib/client/ToastContext";
import api from "@/lib/client/apiClient";
import { mergeCustomPages } from "@/lib/client/customMenu";

const PAGE_SIZES = [10, 25, 50, 100];

function Card({ icon: Icon, tone, title, hint, children }) {
  return (
    <section className="rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div className="flex items-center gap-3 border-b border-slate-100 px-5 py-4">
        <span className={`rounded-xl p-2.5 ${tone}`}><Icon size={18} /></span>
        <div>
          <h2 className="text-base font-bold text-slate-900">{title}</h2>
          <p className="text-xs text-slate-500">{hint}</p>
        </div>
      </div>
      <div className="divide-y divide-slate-100">{children}</div>
    </section>
  );
}
const Row = ({ label, hint, children }) => (
  <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-4">
    <div className="min-w-0">
      <p className="text-sm font-semibold text-slate-700">{label}</p>
      {hint && <p className="text-xs text-slate-400">{hint}</p>}
    </div>
    <div className="shrink-0">{children}</div>
  </div>
);
function Switch({ on, onChange, disabled, label }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={() => onChange(!on)}
      className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 transition-colors disabled:opacity-60 ${on ? "bg-indigo-600 border-indigo-600" : "bg-slate-200 border-slate-200"}`}>
      <span className={`inline-block h-5 w-5 rounded-full bg-white shadow-md transition-transform ${on ? "translate-x-5" : "translate-x-0"}`} />
    </button>
  );
}
const selectCls = "rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 outline-none focus:ring-2 focus:ring-indigo-200";

// Segmented choice: one of a few fixed options.
function Choice({ value, options, onChange, disabled }) {
  return (
    <div className="flex flex-wrap gap-2">
      {options.map(([id, label]) => (
        <button key={id} type="button" disabled={disabled} onClick={() => onChange(id)}
          className={`rounded-xl border px-3 py-2 text-xs font-bold transition disabled:opacity-60 ${value === id ? "border-indigo-600 bg-indigo-600 text-white" : "border-slate-200 bg-white text-slate-600 hover:border-indigo-300"}`}>
          {label}
        </button>
      ))}
    </div>
  );
}

// The person's own settings: how the app looks, where it opens, how long lists are, and the default time filter.
// Saved per user in the database (lib/client/preferences.js), so they follow the person to any browser.
// (Notifications on/off is on My Profile.)
export default function PreferencesPage() {
  const toast = useToast();
  const { theme, setTheme } = useTheme();
  const dayOptions = useDayFilterOptions();
  const [mounted, setMounted] = useState(false);
  const [user, setUser] = useState(null);
  const [prefs, setPrefs] = useState({});
  const [busy, setBusy] = useState("");

  useEffect(() => {
    setMounted(true);
    setUser(getStoredUser());
    setPrefs(getPrefs());
    loadPrefs().then(setPrefs);
  }, []);

  // Every page this person can open, the same ones (and the same rules) as the sidebar: groups by menu heading.
  const startGroups = useMemo(() => {
    if (!user) return [];
    const isAdmin = user.role === "Admin";
    const allowed = (e) => (e.adminOnly ? isAdmin : e.permission ? isAdmin || hasPermission(user, e.permission) : true);
    const seen = new Set();
    const groups = [];
    const add = (heading, e) => {
      const path = e.path || `/${e.id}`;
      if (seen.has(path)) return;
      seen.add(path);
      let g = groups.find((x) => x.heading === heading);
      if (!g) { g = { heading, pages: [] }; groups.push(g); }
      g.pages.push({ path, label: e.label });
    };
    for (const [menu, prefix] of [[MAIN_MENU, ""], [SETTINGS_MENU, "Settings › "]]) {
      for (const e of [...menu].sort((x, y) => x.order - y.order)) {
        if (e.children) { for (const c of e.children) if (allowed(c)) add(`${prefix}${e.label}`, c); }
        else if (allowed(e)) add(prefix ? "Settings" : "General", e);
      }
    }
    return groups;
  }, [user]);

  // "Arrange my menu": the sub-menus with the pages this person may open (the same rule as the sidebar), in their saved order
  const [customPages, setCustomPages] = useState([]);
  useEffect(() => { api.get("/custom-pages").then((r) => setCustomPages(r.data.pages || [])).catch(() => {}); }, []);
  const menuGroups = useMemo(() => {
    if (!user) return [];
    const isAdmin = user.role === "Admin";
    const allowed = (e) => (e.adminOnly ? isAdmin : e.permission ? isAdmin || hasPermission(user, e.permission) : true);
    const out = [];
    for (const [menu, prefix] of [[mergeCustomPages(MAIN_MENU, customPages), ""], [SETTINGS_MENU, "Settings › "]]) {
      for (const e of [...menu].sort((x, y) => x.order - y.order)) {
        if (!e.children) continue;
        const kids = e.children.filter(allowed);
        if (!kids.length) continue;
        const rank = new Map(((prefs.menuOrder || {})[e.id] || []).map((id, i) => [id, i]));
        kids.sort((a, b) => (rank.has(a.id) ? rank.get(a.id) : 1000 + e.children.indexOf(a)) - (rank.has(b.id) ? rank.get(b.id) : 1000 + e.children.indexOf(b)));
        out.push({ id: e.id, label: `${prefix}${e.label}`, kids });
      }
    }
    return out;
  }, [user, customPages, prefs.menuOrder]);
  const hiddenSet = new Set(prefs.menuHidden || []);
  const moveKid = (g, idx, d) => {
    const ids = g.kids.map((k) => k.id);
    const j = idx + d;
    if (j < 0 || j >= ids.length) return;
    [ids[idx], ids[j]] = [ids[j], ids[idx]];
    save("menuOrder", { menuOrder: { ...(prefs.menuOrder || {}), [g.id]: ids } });
  };
  const toggleKid = (id) => {
    const next = hiddenSet.has(id) ? [...hiddenSet].filter((x) => x !== id) : [...hiddenSet, id];
    save("menuHidden", { menuHidden: next.length ? next : null });
  };
  const resetGroup = (g) => {
    const order = { ...(prefs.menuOrder || {}) };
    delete order[g.id];
    const ids = new Set(g.kids.map((k) => k.id));
    const next = [...hiddenSet].filter((x) => !ids.has(x));
    save("menuOrder", { menuOrder: Object.keys(order).length ? order : null, menuHidden: next.length ? next : null });
  };

  const save = async (key, partial, okMsg) => {
    setBusy(key);
    try { setPrefs(await savePrefs(partial)); if (okMsg) toast.success(okMsg); }
    catch (err) { toast.error(err?.response?.data?.message || "Could not save."); }
    finally { setBusy(""); }
  };

  const reset = async () => {
    if (!window.confirm("Put every preference back to its default?")) return;
    setBusy("reset");
    try { setPrefs(await resetPrefs()); setTheme("system"); toast.success("Preferences reset."); }
    catch (err) { toast.error(err?.response?.data?.message || "Could not reset."); }
    finally { setBusy(""); }
  };

  return (
    <div className="w-full space-y-5 py-4">
      <div className="flex items-center gap-3">
        <Link href="/profile" aria-label="Back to profile" className="rounded-xl p-2 text-slate-500 transition hover:bg-slate-200"><ChevronLeft size={20} /></Link>
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-slate-800">My Preferences</h1>
          <p className="text-sm text-slate-500">Only for you. They follow you to any browser you log in from. Notifications on/off is on <Link href="/profile?open=preferences" className="font-semibold text-indigo-600 hover:underline">My Profile</Link>.</p>
        </div>
      </div>

      <Card icon={Monitor} tone="bg-indigo-50 text-indigo-600" title="Appearance" hint="How the app looks for you.">
        <Row label="Theme" hint="System follows your computer or phone.">
          <Choice value={mounted ? theme : ""} onChange={setTheme} options={[["light", "Light"], ["dark", "Dark"], ["system", "System"]]} />
        </Row>
        <Row label="Text size" hint="Makes everything in the app smaller or larger.">
          <Choice value={prefs.textSize || "normal"} disabled={busy === "textSize"} onChange={(v) => save("textSize", { textSize: v === "normal" ? null : v })} options={[["small", "Small"], ["normal", "Normal"], ["large", "Large"]]} />
        </Row>
        <Row label="Table rows" hint="Compact fits more rows on the screen.">
          <Choice value={prefs.density || "comfortable"} disabled={busy === "density"} onChange={(v) => save("density", { density: v === "comfortable" ? null : v })} options={[["comfortable", "Comfortable"], ["compact", "Compact"]]} />
        </Row>
        <Row label="Keep the sidebar open" hint="Off: the sidebar stays slim and opens when you point at it.">
          <Switch label="Keep the sidebar open" on={!!prefs.sidebarPinned} disabled={busy === "sidebarPinned"} onChange={(v) => save("sidebarPinned", { sidebarPinned: v })} />
        </Row>
        <Row label="Show date and time in the top bar" hint="The clock chip next to the notification bell.">
          <Switch label="Show date and time" on={prefs.showClock !== false} disabled={busy === "showClock"} onChange={(v) => save("showClock", { showClock: v ? null : false })} />
        </Row>
        <Row label="Reduce animations" hint="Switches off sliding and fading effects (easier on the eyes, a little faster on slow computers).">
          <Switch label="Reduce animations" on={!!prefs.reduceMotion} disabled={busy === "reduceMotion"} onChange={(v) => save("reduceMotion", { reduceMotion: v ? true : null })} />
        </Row>
      </Card>

      <Card icon={Home} tone="bg-emerald-50 text-emerald-600" title="Start page" hint="Where the app opens right after you log in.">
        <Row label="Open this page after login" hint="Every page you have access to, grouped like the sidebar.">
          <select className={selectCls} value={prefs.landingPage || "/"} disabled={busy === "landingPage" || !startGroups.length}
            onChange={(e) => save("landingPage", { landingPage: e.target.value === "/" ? null : e.target.value }, "Start page saved.")}>
            {startGroups.length === 0 && <option value="/">Dashboard</option>}
            <option value="/__last">The last page I used</option>
            {startGroups.map((g) => (
              <optgroup key={g.heading} label={g.heading}>
                {g.pages.map((p) => <option key={p.path} value={p.path}>{p.label}</option>)}
              </optgroup>
            ))}
          </select>
        </Row>
      </Card>

      <Card icon={CalendarClock} tone="bg-violet-50 text-violet-600" title="Time filter" hint="The period a screen starts with.">
        <Row label="Default time filter" hint="Used on the Dashboard, Order Processing, Billing, Dispatch and Damaged. A link that carries its own period (for example from a Dashboard card) keeps that one.">
          <select className={selectCls} value={prefs.dayFilter || ""} disabled={busy === "dayFilter"}
            onChange={(e) => save("dayFilter", { dayFilter: e.target.value || null }, "Default time filter saved.")}>
            <option value="">Screen default</option>
            {dayOptions.filter((o) => o.key !== "custom").map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}
          </select>
        </Row>
      </Card>

      <Card icon={Table2} tone="bg-sky-50 text-sky-600" title="Lists" hint="How long the lists are.">
        <Row label="Order Processing: opens on" hint="The tab you see first when you open Order Processing.">
          <Choice value={prefs.orderTab || "active"} disabled={busy === "orderTab"} onChange={(v) => save("orderTab", { orderTab: v === "active" ? null : v })} options={[["active", "Active"], ["hold", "On hold"], ["completed", "Completed"], ["cancelled", "Cancelled"]]} />
        </Row>
        <Row label="Order Processing: rows per page" hint="The number of orders shown on one page.">
          <select className={selectCls} value={prefs.rowsPerPage || 25} disabled={busy === "rowsPerPage"}
            onChange={(e) => save("rowsPerPage", { rowsPerPage: Number(e.target.value) === 25 ? null : Number(e.target.value) }, "Saved.")}>
            {PAGE_SIZES.map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </Row>
      </Card>

      <Card icon={LayoutList} tone="bg-violet-50 text-violet-600" title="Arrange my menu" hint="Put the pages of each sub-menu in the order you like, or hide the ones you do not use. Only for you; you still see only the pages you have permission for. A hidden page can still be opened with Ctrl+K.">
        <div className="space-y-4 p-5">
          {menuGroups.map((g) => (
            <div key={g.id} className="rounded-xl border border-slate-200">
              <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50 px-3 py-2">
                <span className="text-xs font-black uppercase tracking-wide text-slate-500">{g.label}</span>
                <button type="button" onClick={() => resetGroup(g)} className="text-[11px] font-bold text-indigo-600 hover:underline">Back to default order</button>
              </div>
              <ul className="divide-y divide-slate-100">
                {g.kids.map((k, i) => (
                  <li key={k.id} className={`flex items-center gap-2 px-3 py-2 text-sm ${hiddenSet.has(k.id) ? "text-slate-400" : "text-slate-700"}`}>
                    <span className={`min-w-0 flex-1 truncate font-semibold ${hiddenSet.has(k.id) ? "line-through" : ""}`}>{k.label}</span>
                    <button type="button" disabled={i === 0 || !!busy} onClick={() => moveKid(g, i, -1)} title="Move up" className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 disabled:opacity-30"><ArrowUp size={14} /></button>
                    <button type="button" disabled={i === g.kids.length - 1 || !!busy} onClick={() => moveKid(g, i, 1)} title="Move down" className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 disabled:opacity-30"><ArrowDown size={14} /></button>
                    <button type="button" disabled={!!busy} onClick={() => toggleKid(k.id)} title={hiddenSet.has(k.id) ? "Show in my menu" : "Hide from my menu"} className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 disabled:opacity-30">{hiddenSet.has(k.id) ? <EyeOff size={14} /> : <Eye size={14} />}</button>
                  </li>
                ))}
              </ul>
            </div>
          ))}
          {menuGroups.length === 0 && <p className="text-sm text-slate-400">No sub-menu to arrange.</p>}
        </div>
      </Card>

      <div className="flex items-center justify-between gap-3">
        <p className="flex items-center gap-1.5 text-xs text-slate-400">{busy && busy !== "reset" ? <><Loader2 size={12} className="animate-spin" /> Saving…</> : <><Check size={12} /> Changes are saved as you make them.</>}</p>
        <button type="button" onClick={reset} disabled={busy === "reset"}
          className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-600 transition hover:border-red-300 hover:text-red-600 disabled:opacity-50">
          <RotateCcw size={13} /> Reset to defaults
        </button>
      </div>
    </div>
  );
}
