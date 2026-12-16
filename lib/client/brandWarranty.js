"use client";
import { useEffect, useState } from "react";
import api from "@/lib/client/apiClient";
import { getStoredUser } from "@/lib/client/auth";

// The Brand Warranty rules of the working company (see lib/brandWarranty.js), fetched once and shared by every order screen.
let cache = null;
let inflight = null;
let cachedFor = "";

// the working company changes the rules, so the saved copy is only good for the company it was read for
const companyKey = () => {
  try { return getStoredUser()?.companyId || ""; } catch { return ""; }
};

function load(force = false) {
  const key = companyKey();
  if (!force && cache && cachedFor === key) return Promise.resolve(cache);
  if (!inflight) {
    inflight = api.get("/brand-warranty")
      .then((r) => { cache = r.data?.data || []; cachedFor = key; return cache; })
      .catch(() => []) // a failure just means no warranty links are shown
      .finally(() => { inflight = null; });
  }
  return inflight;
}

export function reloadBrandWarranty() { cache = null; return load(true); }

const norm = (s) => String(s || "").trim().toLowerCase();

/** { rules, ruleFor(brand) -> rule|null, linkFor(brand, serial) -> url|null, open(brand, serial) } */
export function useBrandWarranty() {
  const [rules, setRules] = useState(cache || []);
  useEffect(() => {
    let alive = true;
    load().then((r) => { if (alive) setRules(r); });
    return () => { alive = false; };
  }, []);
  const ruleFor = (brand) => rules.find((r) => norm(r.brandName) === norm(brand) && r.checkUrl) || null;
  const linkFor = (brand, serial) => {
    const r = ruleFor(brand);
    return r && serial ? r.checkUrl.split("{SERIAL}").join(encodeURIComponent(serial)) : null;
  };
  const open = (brand, serial) => {
    const url = linkFor(brand, serial);
    if (url) window.open(url, "_blank", "noopener,noreferrer");
  };
  return { rules, ruleFor, linkFor, open };
}
