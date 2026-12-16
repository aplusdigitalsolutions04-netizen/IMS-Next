"use client";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Truck, Mail, Save, PlugZap, Loader2, CheckCircle, AlertCircle, Eye, EyeOff,
  KeyRound, MapPin, PackageCheck, Building2, ChevronLeft, Settings, Lock, ChevronDown, ChevronRight,
  ArrowRight, ShieldCheck, RefreshCw, Plus, Trash2,
} from "lucide-react";
import api from "@/lib/client/apiClient";
import { useToast } from "@/lib/client/ToastContext";
import { COURIER_PROVIDERS, COURIER_GROUPS } from "@/lib/courierFields";
import IndiaPostLogPanel from "./IndiaPostLogPanel";

const inputCls = "w-full border border-slate-200 bg-white px-3 py-2.5 rounded-xl text-sm text-slate-800 placeholder:text-slate-400 focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none transition";
const errMsg = (err) => err?.response?.data?.message || err.message;
const GROUP_ICON = { Account: KeyRound, Booking: PackageCheck, Pickup: Building2 };
const iconFor = (name) => GROUP_ICON[name] || (/sender|shipper/i.test(name) ? MapPin : KeyRound);

// Logo files go in public/courier/ (indiapost.png, delhivery.png); until a file is there the courier's initials show instead.
const BRAND = {
  indiapost: { logo: "/courier/indiapost.png", initials: "IP", bg: "bg-red-600" },
  delhivery: { logo: "/courier/delhivery.png", initials: "D", bg: "bg-slate-900" },
};
function CourierLogo({ id, size = 56 }) {
  const [broken, setBroken] = useState(false);
  const b = BRAND[id] || { initials: "?", bg: "bg-slate-500" };
  return (
    <div className={`rounded-xl overflow-hidden flex items-center justify-center shrink-0 ${broken || !b.logo ? `${b.bg} text-white font-black` : "bg-white border border-slate-200"}`} style={{ width: size, height: size }}>
      {broken || !b.logo
        ? <span style={{ fontSize: size / 3 }}>{b.initials}</span>
        // eslint-disable-next-line @next/next/no-img-element
        : <img src={b.logo} alt="" className="w-full h-full object-contain p-1" onError={() => setBroken(true)} />}
    </div>
  );
}

// India Post's two products each have their own contract section (see lib/courierFields.js); only the chosen product's section shows.
const IP_SERVICES = [
  { id: "SP", label: "Speed Post", sub: "Contract and barcode series (SPP)", section: "Speed Post contract (SPP)" },
  { id: "BP", label: "Business Parcel", sub: "Contract and barcode series (IPP)", section: "Business Parcel contract (IPP)" },
];

// The same four values for the other product, so a contract that is shared can be copied across in one click.
const CONTRACT_KEYS = { SP: ["contractId", "barcodePrefix", "barcodeStart", "barcodeEnd"], BP: ["bpContractId", "bpBarcodePrefix", "bpBarcodeStart", "bpBarcodeEnd"] };

const PlaneArt = () => (
  <svg width="220" height="64" viewBox="0 0 220 64" aria-hidden="true" className="hidden md:block">
    <path d="M6 54 Q90 6 178 28" fill="none" stroke="#a5b4fc" strokeWidth="1.5" strokeDasharray="4 5" />
    <circle cx="6" cy="54" r="4" fill="#6366f1" />
    <g transform="translate(168 14) rotate(14)"><path d="M0 12 L38 7 L50 0 L53 4 L45 12 L53 20 L50 24 L38 17 L0 12Z" fill="#6366f1" /><path d="M16 12 L30 12" stroke="#c7d2fe" strokeWidth="2" /></g>
  </svg>
);
const BoxArt = () => (
  <svg width="96" height="96" viewBox="0 0 90 90" aria-hidden="true" className="hidden sm:block shrink-0">
    <path d="M45 6c-9 0-15 7-15 15 0 11 15 24 15 24s15-13 15-24c0-8-6-15-15-15z" fill="#6366f1" /><circle cx="45" cy="21" r="5" fill="#fff" />
    <path d="M18 58 L45 47 L72 58 L72 80 L45 90 L18 80Z" fill="#fbbf77" /><path d="M18 58 L45 69 L72 58 M45 69 L45 90" fill="none" stroke="#d97706" strokeWidth="1.5" />
  </svg>
);
const BuildingArt = () => (
  <svg width="70" height="100" viewBox="0 0 64 100" aria-hidden="true" className="hidden sm:block shrink-0">
    <rect x="8" y="20" width="36" height="76" fill="#c7d2fe" /><rect x="30" y="4" width="28" height="92" fill="#818cf8" />
    <g fill="#eef2ff"><rect x="14" y="30" width="6" height="6" /><rect x="26" y="30" width="6" height="6" /><rect x="14" y="46" width="6" height="6" /><rect x="26" y="46" width="6" height="6" /><rect x="38" y="16" width="6" height="6" /><rect x="48" y="16" width="6" height="6" /><rect x="38" y="34" width="6" height="6" /><rect x="48" y="34" width="6" height="6" /></g>
  </svg>
);

// Courier logins, booking details and sender address. Pick the courier first (and for Delhivery, B2C or B2B), then fill in its details.
// Passwords are saved encrypted and never shown again; leave one blank to keep the saved password.
export default function CourierSettings() {
  const toast = useToast();
  const router = useRouter();
  const [groupId, setGroupId] = useState(null);
  const [provider, setProvider] = useState(null);
  const [ready, setReady] = useState({}); // provider -> details filled in
  const [form, setForm] = useState({});
  const [meta, setMeta] = useState({});
  const [dirty, setDirty] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState(null);
  const [showSecret, setShowSecret] = useState({});
  const [resetting, setResetting] = useState(false);
  const [resetResult, setResetResult] = useState(null);
  // Several accounts per courier: "" = the shared settings (all companies), a guid = one of this company's own accounts, "new" = adding one.
  const [accounts, setAccounts] = useState([]);
  const [accountGuid, setAccountGuid] = useState("");
  const [accountName, setAccountName] = useState("");
  const [accountDefault, setAccountDefault] = useState(false);
  const [openSecs, setOpenSecs] = useState({});
  const [ipService, setIpService] = useState("SP");
  const [testingAll, setTestingAll] = useState(false);
  const [testAll, setTestAll] = useState(null);

  const group = COURIER_GROUPS.find((g) => g.id === groupId) || null;
  const def = provider ? COURIER_PROVIDERS[provider] : null;

  const loadStatus = useCallback(async () => {
    try { setReady((await api.get("/courier-settings?status=1")).data.status || {}); } catch { /* badges are optional */ }
  }, []);
  useEffect(() => { loadStatus(); }, [loadStatus]);

  const load = useCallback(async (p) => {
    setLoading(true);
    setTestResult(null);
    setDirty(false);
    try {
      const r = await api.get(`/courier-settings?provider=${p}`);
      const values = {}, m = {};
      for (const f of COURIER_PROVIDERS[p].fields) {
        const v = r.data.values?.[f.key] || {};
        values[f.key] = f.secret ? "" : v.value || "";
        m[f.key] = v;
      }
      setForm(values);
      setMeta(m);
      setAccountGuid(""); setAccountName(""); setAccountDefault(false);
      try { setAccounts((await api.get(`/courier-accounts?provider=${p}`)).data.accounts || []); } catch { setAccounts([]); }
    } catch (err) {
      toast.error(errMsg(err));
    } finally {
      setLoading(false);
    }
  }, [toast]);

  const pickGroup = (g) => {
    setGroupId(g.id);
    // India Post has a single service; Delhivery asks B2C or B2B next.
    const only = g.services.length === 1 ? g.services[0].provider : null;
    setProvider(only);
    if (only) load(only);
  };
  const pickService = (p) => { setProvider(p); load(p); };

  // Back goes one step at a time: details -> service (Delhivery) -> courier list -> the page you came from.
  const goBack = () => {
    if (provider && dirty && !window.confirm("You have unsaved changes. Go back and discard them?")) return;
    if (provider && group && group.services.length > 1) { setProvider(null); setDirty(false); setTestResult(null); return; }
    if (groupId) { setGroupId(null); setProvider(null); setDirty(false); setTestResult(null); return; }
    if (window.history.length > 1) router.back(); else router.push("/");
  };
  const backLabel = provider && group?.services.length > 1 ? `Back to ${group.label} services` : groupId ? "Back to courier list" : "Back";

  const sections = useMemo(() => {
    if (!def) return [];
    const map = new Map();
    for (const f of def.fields) {
      if (!map.has(f.group)) map.set(f.group, []);
      map.get(f.group).push(f);
    }
    return [...map.entries()];
  }, [def]);

  const fillFrom = (valuesByKey) => {
    const values = {}, m = {};
    for (const f of def.fields) {
      const v = valuesByKey?.[f.key] || {};
      values[f.key] = f.secret ? "" : v.value || "";
      m[f.key] = v;
    }
    setForm(values); setMeta(m); setTestResult(null); setDirty(false);
  };
  const chooseAccount = (guid) => {
    if (dirty && !window.confirm("You have unsaved changes. Switch and discard them?")) return;
    setAccountGuid(guid);
    if (guid === "new") { setAccountName(""); setAccountDefault(accounts.length === 0); fillFrom({}); return; }
    if (!guid) { load(provider); return; }
    const a = accounts.find((x) => x.guid === guid);
    setAccountName(a?.name || ""); setAccountDefault(!!a?.isDefault); fillFrom(a?.values);
  };
  const removeAccount = async (guid = accountGuid, name = accountName) => {
    if (!window.confirm(`Delete the account "${name}"? Shipments already booked with it keep their record, but their label and tracking can no longer be fetched through it.`)) return;
    try {
      await api.delete(`/courier-accounts?guid=${guid}`);
      if (guid === accountGuid) { setAccountGuid(""); setDirty(false); }
      toast.success("Account deleted");
      await load(provider);
    } catch (err) { toast.error(errMsg(err)); }
  };

  const set = (key) => (e) => { setDirty(true); setForm((p) => ({ ...p, [key]: e.target.value })); };

  const save = async () => {
    setSaving(true);
    try {
      if (accountGuid === "new" || accountGuid) {
        let guid = accountGuid;
        if (accountGuid === "new") {
          guid = (await api.post("/courier-accounts", { provider, name: accountName, values: form, isDefault: accountDefault })).data.guid;
          toast.success(`Account "${accountName}" added`);
        } else {
          await api.put("/courier-accounts", { guid, provider, name: accountName, values: form, isDefault: accountDefault });
          toast.success(`Account "${accountName}" saved`);
        }
        const list = (await api.get(`/courier-accounts?provider=${provider}`)).data.accounts || [];
        setAccounts(list);
        setAccountGuid(guid);
        const a = list.find((x) => x.guid === guid);
        setAccountName(a?.name || accountName); setAccountDefault(!!a?.isDefault); fillFrom(a?.values);
      } else {
        await api.put("/courier-settings", { provider, values: form });
        toast.success(`${def.label} settings saved`);
        await Promise.all([load(provider), loadStatus()]);
      }
    } catch (err) {
      toast.error(errMsg(err));
    } finally {
      setSaving(false);
    }
  };

  const test = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      setTestResult((await api.post("/courier-settings/test", { provider, accountGuid: accountGuid && accountGuid !== "new" ? accountGuid : undefined })).data);
    } catch (err) {
      setTestResult({ ok: false, message: errMsg(err) });
    } finally {
      setTesting(false);
    }
  };

  const forgotPassword = async () => {
    if (!window.confirm("Ask Delhivery to send a password-reset mail for this account?")) return;
    setResetting(true);
    setResetResult(null);
    try {
      setResetResult((await api.post("/courier-settings/forgot-password", { provider, username: form.username || undefined })).data);
    } catch (err) {
      setResetResult({ ok: false, message: errMsg(err) });
    } finally {
      setResetting(false);
    }
  };

  const groupReady = (g) => g.services.some((s) => ready[s.provider]);

  // Test every courier that is set up (the shared settings), one after the other.
  const testEverything = async () => {
    const list = Object.keys(COURIER_PROVIDERS).filter((p) => ready[p]);
    if (!list.length) { setTestAll([{ label: "Nothing to test", ok: false, message: "No courier is set up yet." }]); return; }
    setTestingAll(true); setTestAll(null);
    const out = [];
    for (const p of list) {
      try { const r = (await api.post("/courier-settings/test", { provider: p })).data; out.push({ label: COURIER_PROVIDERS[p].label, ok: !!r.ok, message: r.message }); }
      catch (err) { out.push({ label: COURIER_PROVIDERS[p].label, ok: false, message: errMsg(err) }); }
    }
    setTestAll(out); setTestingAll(false);
  };

  // A section is "Incomplete" while a required field in it is empty, "Filled in" once it has values, "Optional" when untouched and not required.
  const hasValue = (f) => !!(form[f.key] || meta[f.key]?.isSet || meta[f.key]?.value);
  const statusOf = (fields) => {
    if (fields.some((f) => f.required && !hasValue(f))) return "incomplete";
    return fields.some(hasValue) ? "filled" : "optional";
  };
  const STATUS_UI = {
    incomplete: { text: "Incomplete", cls: "bg-amber-50 text-amber-700 border-amber-200" },
    filled: { text: "Filled in", cls: "bg-emerald-50 text-emerald-700 border-emerald-200" },
    optional: { text: "Optional", cls: "bg-slate-50 text-slate-500 border-slate-200" },
  };

  // Copy the contract and barcode series of one India Post product into the other (they are often the same).
  const copyContract = (from, to) => {
    setDirty(true);
    setForm((p) => { const n = { ...p }; CONTRACT_KEYS[from].forEach((k, i) => { n[CONTRACT_KEYS[to][i]] = p[k] || ""; }); return n; });
    toast.success(`Copied from ${IP_SERVICES.find((x) => x.id === from).label}. Save to keep it.`);
  };

  const selectedAccountName = accountGuid && accountGuid !== "new" ? accounts.find((a) => a.guid === accountGuid)?.name : "";

  return (
    // The app shell pads its pages (p-4 / md:p-6); the negative margin cancels that so this page, and its save bar, span the whole content area.
    <div className="flex-1 -m-4 md:-m-6 bg-gradient-to-b from-indigo-50/70 via-slate-50 to-slate-50 flex flex-col">
      <div className="flex-1 w-full px-4 md:px-6 py-5 md:py-6 space-y-5">
        <div className="flex items-center gap-3">
          <button type="button" onClick={goBack} title={backLabel} aria-label={backLabel}
            className="p-2 rounded-xl text-slate-500 hover:bg-slate-200 hover:text-slate-700 transition outline-none focus-visible:ring-2 focus-visible:ring-indigo-500">
            <ChevronLeft size={22} />
          </button>
          <div className="p-3 bg-indigo-600 rounded-2xl shadow-md shadow-indigo-200 text-white"><Truck size={22} /></div>
          <div className="mr-auto">
            <h1 className="text-2xl font-extrabold text-slate-800 tracking-tight">Courier Integrations</h1>
            <p className="text-sm text-slate-500">Set up shipping partners, services and account logins.</p>
          </div>
          <PlaneArt />
        </div>

        {/* courier cards */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {COURIER_GROUPS.map((g) => {
            const active = g.id === groupId;
            const ok = groupReady(g);
            return (
              <button key={g.id} type="button" onClick={() => pickGroup(g)}
                className={`text-left rounded-2xl border-2 p-4 bg-white transition-all hover:shadow-md outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 ${active ? "border-indigo-600 ring-4 ring-indigo-100 shadow-md" : "border-slate-200 hover:border-slate-300"}`}>
                <div className="flex items-center gap-4">
                  <CourierLogo id={g.id} />
                  <div className="min-w-0 mr-auto">
                    <p className="font-extrabold text-slate-800 text-lg leading-tight">{g.label}</p>
                    <p className="text-xs text-slate-500">{g.blurb}</p>
                  </div>
                  <div className="text-right shrink-0 space-y-2">
                    <span className={`inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-1 rounded-full border ${ok ? "bg-emerald-50 text-emerald-700 border-emerald-200" : "bg-slate-50 text-slate-500 border-slate-200"}`}>
                      {ok && <CheckCircle size={12} />}{ok ? "Set up" : "Not set up"}
                    </span>
                    <p className="text-xs font-bold text-indigo-600 flex items-center justify-end gap-1">{active ? "Selected" : "View details"} <ArrowRight size={12} /></p>
                  </div>
                </div>
              </button>
            );
          })}
        </div>

        {!group && <p className="text-sm text-slate-400 text-center py-8">Pick a courier above to see its details.</p>}

        {/* service configuration */}
        {group && (
          <div className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden">
            <div className="px-5 py-3 bg-indigo-600 text-white flex items-center gap-2"><Settings size={16} /><h3 className="text-sm font-bold">Service configuration: {group.label}</h3></div>
            <div className="p-5 flex items-center gap-5">
              <div className="flex-1 grid grid-cols-1 sm:grid-cols-2 gap-3">
                {group.services.length > 1 ? group.services.map((sv) => {
                  const active = sv.provider === provider;
                  return (
                    <button key={sv.provider} type="button" onClick={() => pickService(sv.provider)}
                      className={`text-left rounded-xl border p-3 flex items-center gap-3 transition ${active ? "border-indigo-500 bg-indigo-50 ring-2 ring-indigo-100" : "border-slate-200 hover:border-slate-300"}`}>
                      <span className={`w-4 h-4 rounded-full border-2 ${active ? "border-indigo-600 bg-indigo-600 ring-2 ring-white ring-inset" : "border-slate-300"}`} />
                      <span><b className="block text-sm text-slate-800">{group.label} {sv.label}</b><span className="text-xs text-slate-500">{sv.sub}</span></span>
                      {ready[sv.provider] && <CheckCircle size={16} className="ml-auto text-emerald-500" />}
                    </button>
                  );
                }) : IP_SERVICES.map((sv) => {
                  const active = sv.id === ipService;
                  const filled = sections.some(([n, fl]) => n === sv.section && statusOf(fl) === "filled");
                  return (
                    <button key={sv.id} type="button" onClick={() => setIpService(sv.id)}
                      className={`text-left rounded-xl border p-3 flex items-center gap-3 transition ${active ? "border-indigo-500 bg-indigo-50 ring-2 ring-indigo-100" : "border-slate-200 hover:border-slate-300"}`}>
                      <span className={`w-4 h-4 rounded-full border-2 ${active ? "border-indigo-600 bg-indigo-600 ring-2 ring-white ring-inset" : "border-slate-300"}`} />
                      <span><b className="block text-sm text-slate-800">{sv.label}</b><span className="text-xs text-slate-500">{sv.sub}</span></span>
                      {filled && <CheckCircle size={16} className="ml-auto text-emerald-500" />}
                    </button>
                  );
                })}
              </div>
              <BoxArt />
            </div>
          </div>
        )}

        {/* account + details */}
        {def && (
          <>
            {loading ? (
              <p className="text-sm text-slate-400 flex items-center gap-2"><Loader2 size={14} className="animate-spin" /> Loading…</p>
            ) : (<>
              <div className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden">
                <div className="px-5 py-3 bg-indigo-600 text-white flex items-center gap-2"><Lock size={16} /><h3 className="text-sm font-bold">Account: {def.label}</h3></div>
                <div className="p-5 space-y-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="text-xs font-semibold text-slate-600" htmlFor="courier-account">Account</label>
                    <select id="courier-account" className={`${inputCls} !w-auto min-w-[260px]`} value={accountGuid} onChange={(e) => chooseAccount(e.target.value)}>
                      <option value="">Shared (all companies)</option>
                      {accounts.map((a) => <option key={a.guid} value={a.guid}>{a.name}{a.isDefault ? " (default)" : ""}</option>)}
                      {accountGuid === "new" && <option value="new">New account…</option>}
                    </select>
                    <button type="button" onClick={() => chooseAccount("new")} className="px-3 py-2 rounded-xl border border-dashed border-emerald-300 text-emerald-700 hover:bg-emerald-50 text-xs font-bold flex items-center gap-1.5"><Plus size={14} /> Add account</button>
                    {accountGuid && accountGuid !== "new" && (
                      <button type="button" onClick={() => removeAccount()} className="px-3 py-2 rounded-xl border border-red-200 text-red-600 hover:bg-red-50 text-xs font-bold flex items-center gap-1.5"><Trash2 size={14} /> Delete {selectedAccountName}</button>
                    )}
                    <span className="text-xs text-slate-400 ml-auto" title="A company with its own account here books, prints and tracks with it. A company with none uses the shared settings. When a company has more than one account, Dispatch asks which one to use.">Accounts of the company you are in now. Hover for how this works.</span>
                  </div>
                  {accountGuid !== "" && (
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-end">
                      <div className="md:col-span-2">
                        <label className="block text-xs font-semibold text-slate-600 mb-1.5">Account name <span className="text-red-500">*</span></label>
                        <input className={inputCls} placeholder="e.g. A Plus - Delhi" value={accountName} onChange={(e) => { setDirty(true); setAccountName(e.target.value); }} />
                      </div>
                      <label className="flex items-center gap-2 text-xs font-semibold text-slate-600 pb-2.5">
                        <input type="checkbox" checked={accountDefault} onChange={(e) => { setDirty(true); setAccountDefault(e.target.checked); }} /> Default account
                      </label>
                    </div>
                  )}
                  <p className="text-xs text-indigo-700 bg-indigo-50 rounded-xl px-3 py-2 flex items-center gap-2"><ShieldCheck size={15} className="shrink-0" /> Passwords are saved encrypted and never shown again. Leave a password blank to keep the saved one.</p>
                </div>
              </div>

              {sections.filter(([name]) => { const sv = IP_SERVICES.find((x) => x.section === name); return !sv || sv.id === ipService; }).map(([name, fields], idx) => {
                const Icon = iconFor(name);
                const st = statusOf(fields);
                const open = openSecs[name] ?? (idx === 0 || st === "incomplete" || IP_SERVICES.some((x) => x.section === name));
                const Chev = open ? ChevronDown : ChevronRight;
                return (
                  <div key={name} className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden">
                    <button type="button" onClick={() => setOpenSecs((o) => ({ ...o, [name]: !open }))} aria-expanded={open}
                      className="w-full px-5 py-3 bg-indigo-600 text-white flex items-center gap-2 text-left">
                      <Chev size={16} /><Icon size={15} />
                      <h3 className="text-sm font-bold mr-auto">{name}</h3>
                      <span className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full border ${STATUS_UI[st].cls}`}>{STATUS_UI[st].text}</span>
                    </button>
                    {open && (
                      <div className="p-5 flex items-start gap-5">
                        <div className="flex-1 space-y-4">
                        {IP_SERVICES.some((x) => x.section === name) && (() => {
                          const me = IP_SERVICES.find((x) => x.section === name).id;
                          const other = me === "SP" ? "BP" : "SP";
                          const otherLabel = IP_SERVICES.find((x) => x.id === other).label;
                          return (
                            <button type="button" onClick={() => copyContract(other, me)}
                              className="px-3 py-1.5 rounded-lg border border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100 text-xs font-bold">
                              Same as {otherLabel}: copy its contract and barcode series
                            </button>
                          );
                        })()}
                        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-x-5 gap-y-4">
                          {fields.map((f) => (
                            <div key={f.key} className={f.wide ? "md:col-span-2 xl:col-span-4" : ""}>
                              <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                                {f.label}{f.required && <span className="text-red-500"> *</span>}
                              </label>
                              {f.secret ? (
                                <div className="relative">
                                  <input
                                    type={showSecret[f.key] ? "text" : "password"}
                                    autoComplete="new-password"
                                    className={`${inputCls} pr-10`}
                                    placeholder={meta[f.key]?.isSet ? "•••••••• saved — type to change" : "Enter here"}
                                    value={form[f.key] || ""}
                                    onChange={set(f.key)}
                                  />
                                  <button type="button" onClick={() => setShowSecret((x) => ({ ...x, [f.key]: !x[f.key] }))} aria-label={showSecret[f.key] ? "Hide" : "Show"}
                                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600">
                                    {showSecret[f.key] ? <EyeOff size={15} /> : <Eye size={15} />}
                                  </button>
                                </div>
                              ) : f.kind === "lines" ? (
                                <textarea rows={4} className={inputCls} value={form[f.key] || ""} onChange={set(f.key)} />
                              ) : (
                                <input className={inputCls} value={form[f.key] || ""} onChange={set(f.key)} />
                              )}
                              {(f.hint || meta[f.key]?.fromEnv) && (
                                <p className="text-[11px] text-slate-400 mt-1.5 leading-relaxed">
                                  {f.hint}{meta[f.key]?.fromEnv ? `${f.hint ? " " : ""}Taken from the server setting ${f.env} until you save here.` : ""}
                                </p>
                              )}
                            </div>
                          ))}
                        </div>
                        </div>
                        {/sender|shipper/i.test(name) && <BuildingArt />}
                      </div>
                    )}
                  </div>
                );
              })}
            </>)}

            {provider === "delhivery_b2b" && !loading && (
              <p className="text-xs text-slate-500 bg-white border border-slate-200 rounded-xl px-4 py-3">
                Dispatch uses these details to create Delhivery B2B shipments (LR), print box labels and the LR copy, track and request pickups. The pickup location must be a warehouse already registered in Delhivery B2B.
              </p>
            )}

            {provider === "delhivery_b2b" && !loading && (
              <div className="bg-white border border-slate-200 rounded-2xl shadow-sm p-5 space-y-2">
                <h3 className="text-sm font-bold text-slate-800 flex items-center gap-2"><KeyRound size={15} className="text-indigo-600" /> Forgot the password?</h3>
                <p className="text-xs text-slate-500">
                  Asks Delhivery to send a password-reset mail to the email registered on the account (username: {form.username || meta.username?.value || "not set"}).
                  Set the new password from that mail, then type it in the Password box above and Save.
                </p>
                <button type="button" onClick={forgotPassword} disabled={resetting}
                  className="px-4 py-2 rounded-xl border border-slate-300 text-slate-700 hover:bg-slate-50 text-sm font-bold flex items-center gap-2 disabled:opacity-50">
                  {resetting ? <Loader2 size={15} className="animate-spin" /> : <KeyRound size={15} />} Send password reset request
                </button>
                {resetResult && (
                  <p className={`text-xs flex items-start gap-2 ${resetResult.ok ? "text-emerald-700" : "text-red-600"}`}>
                    {resetResult.ok ? <CheckCircle size={14} className="mt-0.5 shrink-0" /> : <AlertCircle size={14} className="mt-0.5 shrink-0" />}
                    <span className="break-words">{resetResult.message}</span>
                  </p>
                )}
              </div>
            )}

            {provider === "indiapost" && !loading && <IndiaPostLogPanel accountGuid={accountGuid} />}
          </>
        )}

        {testAll && (
          <div className="bg-white border border-slate-200 rounded-2xl shadow-sm p-4 space-y-1.5">
            <p className="text-sm font-bold text-slate-800">Connection test, all couriers</p>
            {testAll.map((r) => (
              <p key={r.label} className={`text-xs flex items-start gap-2 ${r.ok ? "text-emerald-700" : "text-red-600"}`}>
                {r.ok ? <CheckCircle size={14} className="mt-0.5 shrink-0" /> : <AlertCircle size={14} className="mt-0.5 shrink-0" />}
                <span className="break-words"><b>{r.label}</b>: {r.message}</span>
              </p>
            ))}
          </div>
        )}
      </div>

      {/* save bar */}
      <div className="sticky bottom-0 z-30 bg-white border-t border-slate-200 shadow-[0_-4px_12px_rgba(15,23,42,0.06)]">
        <div className="w-full px-4 md:px-6 py-3 flex flex-wrap items-center justify-end gap-3">
          <div className="flex-1 min-w-[200px] text-sm mr-auto">
            {testResult ? (
              <span className={`flex items-start gap-2 ${testResult.ok ? "text-emerald-700" : "text-red-600"}`}>
                {testResult.ok ? <CheckCircle size={16} className="mt-0.5 shrink-0" /> : <AlertCircle size={16} className="mt-0.5 shrink-0" />}
                <span className="break-words">{testResult.message}</span>
              </span>
            ) : dirty ? (
              <span className="text-amber-600 font-medium">You have unsaved changes</span>
            ) : (
              <span className="text-slate-400">{def ? def.label : "A Plus Digital Solutions"}</span>
            )}
          </div>
          <button onClick={testEverything} disabled={testingAll || testing || saving}
            title="Logs in to every courier that is set up, using the shared settings."
            className="px-5 py-2.5 rounded-xl border border-slate-300 text-slate-700 hover:bg-slate-50 text-sm font-bold flex items-center gap-2 disabled:opacity-50">
            {testingAll ? <Loader2 size={15} className="animate-spin" /> : <RefreshCw size={15} />} Test all connections
          </button>
          {def && !loading && (<>
            <button onClick={test} disabled={testing || saving}
              title="Logs in with the saved details. Save first if you changed anything."
              className="px-5 py-2.5 rounded-xl border border-slate-300 text-slate-700 hover:bg-slate-50 text-sm font-bold flex items-center gap-2 disabled:opacity-50">
              {testing ? <Loader2 size={15} className="animate-spin" /> : <PlugZap size={15} />} Test connection
            </button>
            <button onClick={save} disabled={saving || testing}
              className="px-6 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-bold flex items-center gap-2 disabled:opacity-50 shadow-lg shadow-indigo-200">
              {saving ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />} Save changes
            </button>
          </>)}
        </div>
      </div>
    </div>
  );
}
