"use client";
import { loadPrefs, applyLook, getPrefs, onPrefsChange } from "@/lib/client/preferences";

import { useEffect, useLayoutEffect, useState } from "react";
import Link from "next/link";
import { useRouter, usePathname } from "next/navigation";
import { LayoutDashboard, User, Loader2, Clock, Search, X, Menu, LogOut, Settings } from "lucide-react";
import { getStoredUser, getStoredToken, setSession, clearSession } from "@/lib/client/auth";
import DrawerTheme from "@/components/common/DrawerTheme";
import A11yEnhancer from "@/components/common/A11yEnhancer";
import { authService } from "@/lib/services/authService";
import { hasPermission } from "@/lib/client/rbac";
import { AppDataProvider, useAppData } from "@/lib/client/AppDataContext";
import Sidebar, { MAIN_MENU } from "@/components/common/Sidebar";
import GlobalSearchModal from "@/components/common/GlobalSearchModal";
import { CompanyProvider, useCompany } from "@/lib/client/CompanyContext";
import { ThemeToggle } from "@/components/common/ThemeToggle";
import NotificationPanel from "@/components/common/NotificationPanel";
import PendingShell from "@/components/auth/PendingShell";
import UserMenu from "@/components/common/UserMenu";
import VisitorShell from "@/components/stockCheck/VisitorShell";

// The first page in the sidebar that this person is allowed to open: where someone without the Dashboard permission (for example a
// visitor who may only use Stock Check) lands instead of an empty dashboard.
function firstAllowedPath(user) {
  for (const e of [...MAIN_MENU].sort((a, b) => a.order - b.order)) {
    const items = e.children || [e];
    for (const c of items) {
      if (c.permission && hasPermission(user, c.permission)) return c.path || `/${c.id}`;
    }
  }
  return "/profile";
}

const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL || "";
const UPLOADS_BASE_URL = API_BASE_URL.replace(/\/api\/?$/, "").replace(/\/$/, "");
const getPhotoUrl = (filename) => (filename ? `${UPLOADS_BASE_URL}/uploads/${encodeURIComponent(filename)}` : null);

// Minimal authenticated shell, ported from Frontend4/src/components/AdminLayout.jsx's
// auth-guard + top-level chrome. The full sidebar (35 nav items across
// Masters/Inventory/Order Processing/Returns groups) is being ported
// incrementally as each corresponding page lands — see [[ims-next-migration]].
function AppLayoutInner({ children, currentUser, handleLogout, router, pathname, isAdmin }) {
  const canAccess = (permissionId) => hasPermission(currentUser, permissionId);
  const { loadCoreData, globalSearch, setGlobalSearch } = useAppData();
  const { isSwitchingCompany } = useCompany();
  const [now, setNow] = useState(null);
  // My Preferences > show the date and time in the top bar
  const [showClock, setShowClock] = useState(true);
  useEffect(() => {
    const f = (p) => setShowClock(p?.showClock !== false);
    f(getPrefs());
    return onPrefsChange(f);
  }, []);
  // remembered so "The last page I used" can open it after the next login
  useEffect(() => {
    if (pathname && pathname !== "/" && pathname !== "/login") { try { window.localStorage.setItem("ims_last_path", pathname); } catch { /* ignore */ } }
  }, [pathname]);
  // Phones (below the md breakpoint) have no sidebar: a top bar with a menu button opens it as a slide-in panel.
  const [menuOpen, setMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [syncedPath, setSyncedPath] = useState(pathname);
  if (syncedPath !== pathname) {
    setSyncedPath(pathname);
    setMenuOpen(false); // choosing a page closes the menu
  }

  useEffect(() => {
    loadCoreData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    setNow(new Date());
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  return (
    <div className="flex h-screen bg-slate-50 overflow-hidden">
      {isSwitchingCompany && (
        <div className="fixed inset-0 z-[999] flex flex-col items-center justify-center gap-3 bg-white/80 backdrop-blur-sm">
          <Loader2 className="animate-spin text-indigo-600" size={40} />
          <p className="text-sm font-semibold text-slate-600">Switching company…</p>
        </div>
      )}
      <div className="hidden md:flex shrink-0">
        <Sidebar currentUser={currentUser} isAdmin={isAdmin} hasPermission={canAccess} />
      </div>

      {menuOpen && (
        <div className="md:hidden fixed inset-0 z-[90] flex" role="dialog" aria-modal="true" aria-label="Menu">
          <div className="absolute inset-0 bg-slate-900/50" onClick={() => setMenuOpen(false)} />
          <div className="relative flex flex-col w-[85vw] max-w-[320px] h-full bg-white shadow-2xl">
            <div className="flex items-center gap-3 px-4 py-3 border-b border-slate-100 shrink-0">
              <Link href="/profile" onClick={() => setMenuOpen(false)} title="My Profile" className="flex min-w-0 flex-1 items-center gap-3">
              {currentUser.profilePhoto ? (
                <img src={getPhotoUrl(currentUser.profilePhoto)} alt="" className="w-9 h-9 rounded-full object-cover border border-indigo-100" />
              ) : (
                <div className="w-9 h-9 rounded-full bg-indigo-100 flex items-center justify-center"><User size={16} className="text-indigo-600" /></div>
              )}
              <div className="min-w-0 flex-1">
                <p className="text-sm font-bold text-slate-800 truncate">{currentUser.fullName || currentUser.username || "User"}</p>
                <p className="text-xs text-slate-500">{currentUser.role || "User"}</p>
              </div>
              </Link>
              <button onClick={() => setMenuOpen(false)} aria-label="Close menu" className="p-2 rounded-lg text-slate-500 hover:bg-slate-100"><X size={20} /></button>
            </div>
            <div className="px-4 py-2 border-b border-slate-100 shrink-0 empty:hidden"><CompanySwitcher isAdmin={isAdmin} wide /></div>
            {/* the sidebar fills this panel and scrolls itself; tapping a link (even the page you are on) closes the menu */}
            <div className="flex-1 min-h-0 overflow-hidden [&>aside]:w-full [&>aside]:h-full [&>aside]:border-r-0" onClick={(e) => { if (e.target.closest("a")) setMenuOpen(false); }}>
              <Sidebar currentUser={currentUser} isAdmin={isAdmin} hasPermission={canAccess} forceExpanded />
            </div>
            <div className="px-4 py-3 border-t border-slate-100 shrink-0">
              <button onClick={handleLogout} className="w-full flex items-center justify-center gap-2 text-sm font-semibold text-red-600 bg-red-50 hover:bg-red-100 px-3 py-2.5 rounded-xl"><LogOut size={16} /> Log Out</button>
            </div>
          </div>
        </div>
      )}

      <main className="flex-1 flex flex-col min-h-0 min-w-0">
        <div className="md:hidden shrink-0 bg-white border-b border-slate-100">
          <div className="flex items-center gap-2 px-3 py-2">
            <button onClick={() => setMenuOpen(true)} aria-label="Open menu" className="p-2 rounded-xl text-slate-700 hover:bg-slate-100"><Menu size={22} /></button>
            <span className="font-black text-indigo-600 tracking-tight">IMS</span>
            <div className="ml-auto flex items-center gap-1">
              <button onClick={() => setSearchOpen((v) => !v)} aria-label="Search" className={`p-2 rounded-xl ${searchOpen ? "bg-indigo-50 text-indigo-600" : "text-slate-600 hover:bg-slate-100"}`}><Search size={20} /></button>
              <NotificationPanel />
              <Link href="/profile" title="Settings" aria-label="Open Settings" className="p-2 rounded-xl text-slate-500 hover:text-indigo-600 hover:bg-indigo-50 transition-colors"><Settings size={20} /></Link>
              <ThemeToggle />
            </div>
          </div>
          {searchOpen && (
            <div className="px-3 pb-2">
              <div className="relative bg-white rounded-xl border border-slate-200 overflow-hidden">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
                <input
                  autoFocus
                  className="w-full pl-9 pr-9 py-2.5 text-sm bg-transparent outline-none text-slate-700 placeholder:text-slate-400"
                  placeholder="Search Serial or Order ID..."
                  value={globalSearch}
                  onChange={(e) => setGlobalSearch(e.target.value)}
                />
                {globalSearch && (
                  <button onClick={() => setGlobalSearch("")} aria-label="Clear search" className="absolute right-3 top-1/2 -translate-y-1/2 p-0.5 text-slate-400 hover:text-slate-600 rounded-full"><X size={14} /></button>
                )}
              </div>
            </div>
          )}
        </div>
        <div className="hidden md:flex items-center justify-between gap-3 px-6 py-2 bg-white border-b border-slate-100 shrink-0">
          <div className="relative w-72 group">
            <div className="absolute inset-0 bg-gradient-to-r from-indigo-500 to-purple-500 rounded-xl blur opacity-20 group-hover:opacity-30 transition-opacity" />
            <div className="relative bg-white rounded-xl shadow-md border border-slate-200/50 overflow-hidden">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
              <input
                className="w-full pl-9 pr-9 py-2.5 text-sm bg-transparent outline-none text-slate-700 placeholder:text-slate-400"
                placeholder="Search Serial or Order ID..."
                value={globalSearch}
                onChange={(e) => setGlobalSearch(e.target.value)}
              />
              {globalSearch && (
                <button
                  onClick={() => setGlobalSearch("")}
                  className="absolute right-3 top-1/2 -translate-y-1/2 p-0.5 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-full transition-all"
                >
                  <X size={14} />
                </button>
              )}
            </div>
          </div>
          <div className="flex items-center gap-3 ml-auto">
            <CompanySwitcher isAdmin={isAdmin} />
          {now && showClock && (
            <span className="flex items-center gap-1.5 text-xs font-bold text-indigo-700 bg-gradient-to-r from-indigo-50 to-purple-50 border border-indigo-100 px-3 py-1.5 rounded-full shadow-sm">
              <Clock size={13} className="text-indigo-500" />
              {now.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })}
              <span className="text-indigo-300">·</span>
              {now.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}
            </span>
          )}
          <NotificationPanel />
          <Link href="/profile" title="Settings" aria-label="Open Settings" className="p-2 rounded-xl text-slate-500 hover:text-indigo-600 hover:bg-indigo-50 transition-colors"><Settings size={20} /></Link>
          <ThemeToggle />
          <UserMenu currentUser={currentUser} isAdmin={isAdmin} photoUrl={getPhotoUrl(currentUser.profilePhoto)} onLogout={handleLogout} />
          </div>
        </div>
        <div className="flex-1 overflow-y-auto overflow-x-auto md:overflow-x-hidden min-h-0">
          <div key={pathname} className="page-enter max-w-full mx-auto px-4 md:px-6 pb-4 md:pb-6 pt-2 md:pt-3 w-full flex flex-col min-h-full">{children}</div>
        </div>
      </main>
      <DrawerTheme />
      <A11yEnhancer />
      <GlobalSearchModal showFinancials={currentUser.role === "Admin" || !!currentUser.permissions?.includes("billing")} />
    </div>
  );
}

export default function AppLayout({ children }) {
  const router = useRouter();
  const pathname = usePathname();
  const [currentUser, setCurrentUser] = useState(null);
  const [checked, setChecked] = useState(false);

  // useLayoutEffect (not useEffect) so the sessionStorage check — and the
  // redirect it triggers — runs before the browser paints, instead of after.
  // Combined with rendering null (no spinner) below while unauthenticated,
  // an unauthenticated visitor never sees a loading screen: this component
  // never paints anything before the app router hands off to /login.
  useLayoutEffect(() => {
    const userStr = typeof window !== "undefined" ? window.sessionStorage.getItem("pt_user") : null;
    if (!userStr) {
      router.replace("/login");
      return;
    }
    try {
      setCurrentUser(JSON.parse(userStr));
    } catch {
      clearSession();
      router.replace("/login");
      return;
    }
    setChecked(true);
  }, [router]);

  useEffect(() => {
    const onSessionUpdated = (e) => {
      if (e.detail?.user) setCurrentUser(e.detail.user);
    };
    window.addEventListener("pt-session-updated", onSessionUpdated);
    return () => window.removeEventListener("pt-session-updated", onSessionUpdated);
  }, []);

  // The signed-in user (menu, which buttons are shown) is kept in the browser from login. If an Admin changes this
  // user's role or custom access meanwhile, the server applies it at once but this copy stayed old until the next
  // login. So it is re-read from the server when the tab is opened, when the user comes back to it, and every few seconds.
  // When it did change, the page reloads by itself (after a short notice) so every screen uses the new access at once; if the
  // person is typing in a field right then, nothing is lost: the notice with a Reload button stays instead.
  const [accessChanged, setAccessChanged] = useState(false);
  useEffect(() => {
    if (!checked || currentUser?.pending) return undefined; // a person waiting for access has its own page (PendingShell) and checks by itself
    let alive = true;
    const signature = (u) => JSON.stringify([
      u?.role, u?.roleId, u?.permissions,
      Object.keys(u || {}).filter((k) => k.startsWith("allow_")).sort().map((k) => [k, !!u[k]]),
    ]);
    const sync = async () => {
      try {
        const res = await authService.getCurrentUser();
        const fresh = res?.user;
        const stored = getStoredUser();
        if (!alive || !fresh || !stored) return;
        if (signature(stored) !== signature(fresh)) {
          setSession({ user: { ...stored, ...fresh }, token: getStoredToken() });
          setAccessChanged(true);
          const el = document.activeElement;
          const typing = el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable);
          if (!typing) setTimeout(() => { window.location.reload(); }, 2500);
        }
      } catch {
        /* a failed check changes nothing; a real sign-out is handled by the API client */
      }
    };
    sync();
    const timer = setInterval(() => { if (document.visibilityState === "visible") sync(); }, 8000);
    const onVisible = () => { if (document.visibilityState === "visible") sync(); };
    window.addEventListener("focus", sync);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      alive = false;
      clearInterval(timer);
      window.removeEventListener("focus", sync);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [checked, currentUser?.pending]);

  // someone without the Dashboard permission does not stay on the (empty) dashboard: go to the first page they may open
  useEffect(() => {
    if (!checked || !currentUser || currentUser.pending || pathname !== "/") return;
    if (currentUser.role !== "Admin" && !hasPermission(currentUser, "dashboard")) router.replace(firstAllowedPath(currentUser));
  }, [checked, currentUser, pathname, router]);

  // My Preferences: fetch them once when the app opens, and open the person's chosen start page right after login (once per session)
  useEffect(() => {
    if (!checked || !currentUser || currentUser.pending) return;
    applyLook();
    loadPrefs().then((prefs) => {
      try {
        if (window.sessionStorage.getItem("ims_landing_done")) return;
        window.sessionStorage.setItem("ims_landing_done", "1");
      } catch { return; }
      let to = prefs?.landingPage;
      if (to === "/__last") { try { to = window.localStorage.getItem("ims_last_path") || "/"; } catch { to = "/"; } }
      if (to && to !== "/" && pathname === "/") router.replace(to);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [checked, currentUser?.id]);

  const handleLogout = () => {
    try { window.sessionStorage.removeItem("ims_landing_done"); } catch { /* ignore */ }
    clearSession();
    router.replace("/login");
  };

  // No session and no logged-in user: render nothing while the redirect
  // (triggered above) hands off to /login — no spinner, no wait.
  if (!checked || !currentUser) {
    return null;
  }

  // Signed up, but no role / company yet: only the welcome page an Admin wrote (nothing of the business is loaded)
  if (currentUser.pending) return <PendingShell currentUser={currentUser} onLogout={handleLogout} />;

  // a person who may only use Stock Check (a visitor): no sidebar, the stock is the first page
  const perms = Array.isArray(currentUser.permissions) ? currentUser.permissions : [];
  if (currentUser.role !== "Admin" && perms.includes("stockCheck") && perms.every((p) => p === "stockCheck" || p === "stockCheckPrice" || p === "stockCheckPriceTax")) {
    return <VisitorShell currentUser={currentUser} onLogout={handleLogout} />;
  }

  const isAdmin = currentUser.role === "Admin";

  return (
    <AppDataProvider currentUser={currentUser}>
      {accessChanged && (
        <div className="fixed top-3 left-1/2 -translate-x-1/2 z-[9999] flex items-center gap-3 bg-indigo-600 text-white text-xs font-semibold rounded-xl shadow-lg px-4 py-2.5">
          <span>Your access was changed by an admin. Applying it now (the page refreshes by itself; press Reload if it does not).</span>
          <button onClick={() => window.location.reload()} className="bg-white text-indigo-700 rounded-lg px-2.5 py-1 font-bold hover:bg-indigo-50">Reload</button>
          <button onClick={() => setAccessChanged(false)} aria-label="Dismiss" className="text-white/80 hover:text-white"><X size={14} /></button>
        </div>
      )}
      <CompanyProvider>
        <AppLayoutInner
          currentUser={currentUser}
          handleLogout={handleLogout}
          router={router}
          pathname={pathname}
          isAdmin={isAdmin}
        >
          {children}
        </AppLayoutInner>
      </CompanyProvider>
    </AppDataProvider>
  );
}

function CompanySwitcher({ isAdmin, wide = false }) {
  const { activeCompany, availableCompanies, switchCompany, dashboardFilter, setDashboardFilter, isSwitchingCompany } = useCompany();
  if (!availableCompanies || availableCompanies.length <= 1) return null;

  const handleChange = (value) => {
    if (value === "all") {
      setDashboardFilter("all");
      return;
    }
    setDashboardFilter(value);
    if (value !== activeCompany?.guid) switchCompany(value);
  };

  return (
    <div className="relative">
      <select
        value={isAdmin && dashboardFilter === "all" ? "all" : activeCompany?.guid || ""}
        onChange={(e) => handleChange(e.target.value)}
        disabled={isSwitchingCompany}
        className={`text-sm font-semibold bg-white border border-slate-200 text-slate-700 px-3 py-1.5 rounded-xl shadow-sm focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:opacity-60 disabled:cursor-wait ${wide ? "w-full py-2.5" : ""}`}
      >
        {isAdmin && <option value="all">All Companies</option>}
        {availableCompanies.map((c) => (
          <option key={c.guid} value={c.guid}>
            {c.name}
          </option>
        ))}
      </select>
      {isSwitchingCompany && (
        <span
          className="absolute -top-1 -right-1 flex h-3 w-3"
          title="Switching company…"
        >
          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-indigo-400 opacity-75" />
          <span className="relative inline-flex rounded-full h-3 w-3 bg-indigo-500" />
        </span>
      )}
    </div>
  );
}
