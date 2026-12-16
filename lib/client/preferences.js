"use client";
import api from "@/lib/client/apiClient";

// My Preferences. The truth is in the database (per user); a copy is kept in this browser so screens can read
// it at once (getPrefs) while the fresh copy loads (loadPrefs, called once when the app opens).
const KEY = "ims_prefs";
const listeners = new Set();

export function getPrefs() {
  try { return JSON.parse(window.localStorage.getItem(KEY) || "{}") || {}; } catch { return {}; }
}
// Look-and-feel preferences work through attributes on <html>; app/globals.css reacts to them.
export function applyLook(prefs = getPrefs()) {
  if (typeof document === "undefined") return;
  const el = document.documentElement;
  const set = (name, val) => { if (val) el.setAttribute(name, val); else el.removeAttribute(name); };
  set("data-density", prefs.density === "compact" ? "compact" : "");
  set("data-textsize", prefs.textSize === "small" || prefs.textSize === "large" ? prefs.textSize : "");
  set("data-motion", prefs.reduceMotion ? "reduce" : "");
}

function remember(prefs) {
  try { window.localStorage.setItem(KEY, JSON.stringify(prefs || {})); } catch { /* private window */ }
  // the sidebar's own switch lives in its own key; keep it in step so a new browser picks the saved choice up
  try { if (typeof prefs?.sidebarPinned === "boolean") window.localStorage.setItem("ims_sidebar_pinned", prefs.sidebarPinned ? "1" : "0"); } catch { /* ignore */ }
  applyLook(prefs || {});
  listeners.forEach((fn) => fn(prefs || {}));
}
export async function loadPrefs() {
  try {
    const r = await api.get("/auth/preferences");
    remember(r.data?.prefs || {});
    return r.data?.prefs || {};
  } catch { return getPrefs(); }
}
/** Save some keys (null = back to the default). Returns the saved preferences. */
export async function savePrefs(partial) {
  const r = await api.put("/auth/preferences", partial);
  remember(r.data?.prefs || {});
  return r.data?.prefs || {};
}
export async function resetPrefs() {
  const r = await api.put("/auth/preferences", { reset: true });
  remember(r.data?.prefs || {});
  try { window.localStorage.removeItem("ims_sidebar_pinned"); } catch { /* ignore */ }
  listeners.forEach((fn) => fn({ sidebarPinned: false })); // the open sidebar goes back to its default too
  return r.data?.prefs || {};
}
export function onPrefsChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }
