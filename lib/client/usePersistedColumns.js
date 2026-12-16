"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { getStoredUser } from "@/lib/client/auth";

// "Which columns does this table show" that a person sets once and that then STAYS until they reset it: kept in this browser per
// person and per table (so someone else logging in on the same computer has their own). A column added to the table later
// appears by itself only if it is shown by default; a column the person hid stays hidden.
//   const [visibleCols, setVisibleCols, resetCols] = usePersistedColumns("contracts", defaultKeys, allKeys);
export function usePersistedColumns(tableKey, defaultKeys, allKeys = defaultKeys) {
  const defaults = useRef(defaultKeys);
  const all = useRef(allKeys);
  const [visible, setVisible] = useState(() => new Set(defaultKeys));
  const dirty = useRef(false);
  const storageKey = useRef(null);

  // after mount (not in the initial state), so server and browser render the same first paint
  useEffect(() => {
    const userId = getStoredUser()?.id || getStoredUser()?.userid || getStoredUser()?.username || "me";
    storageKey.current = `ims_cols:${userId}:${tableKey}`;
    try {
      const saved = JSON.parse(window.localStorage.getItem(storageKey.current) || "null");
      if (saved && Array.isArray(saved.v)) {
        const known = new Set(saved.k || []);
        const next = new Set(saved.v.filter((k) => all.current.includes(k)));
        for (const k of defaults.current) if (!known.has(k)) next.add(k); // a new default column
        setVisible(next);
      }
    } catch { /* storage unavailable: the defaults stay */ }
  }, [tableKey]);

  // every change a person makes is saved
  useEffect(() => {
    if (!dirty.current || !storageKey.current) return;
    try { window.localStorage.setItem(storageKey.current, JSON.stringify({ v: [...visible], k: all.current })); } catch { /* ignore */ }
  }, [visible]);

  const update = useCallback((next) => {
    dirty.current = true;
    setVisible((prev) => (typeof next === "function" ? next(prev) : new Set(next)));
  }, []);

  const reset = useCallback(() => {
    dirty.current = false;
    try { if (storageKey.current) window.localStorage.removeItem(storageKey.current); } catch { /* ignore */ }
    setVisible(new Set(defaults.current));
  }, []);

  return [visible, update, reset];
}
