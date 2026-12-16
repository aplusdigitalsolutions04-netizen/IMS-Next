"use client";

import React, { useState, useEffect, useMemo, useRef } from "react";
import { useRouter } from "next/navigation";
import {
  Plus, Pencil, Trash2, Loader2, Building2, Search, Globe, ImageUp, FileText, ArrowUpDown, SlidersHorizontal, X,
} from "lucide-react";
import Swal from "sweetalert2";
import api from "@/lib/client/apiClient";
import { useCompany } from "@/lib/client/CompanyContext";
import { platformsService } from "@/lib/services/platformsService";

import { PLATFORM_ICONS, THEME_CLASSES, DEFAULT_THEME } from "@/components/companyMaster/platformTheme";
import { useCanDelete } from "@/lib/client/useCanDelete";

// Deterministic accent color per company name: used for the letter avatar of a company that has no logo.
const ACCENTS = [
  "from-indigo-500 to-violet-600",
  "from-emerald-500 to-teal-600",
  "from-amber-500 to-orange-600",
  "from-sky-500 to-blue-600",
  "from-rose-500 to-pink-600",
];
const accentFor = (name) => {
  let h = 0;
  for (const ch of String(name || "")) h = (h * 31 + ch.charCodeAt(0)) % 997;
  return ACCENTS[h % ACCENTS.length];
};

const SORTS = [
  { value: "name_asc", label: "Name A to Z" },
  { value: "name_desc", label: "Name Z to A" },
  { value: "status", label: "Active first" },
];
const isOn = (c) => c.isActive === 1 || c.isActive === true;
const locationOf = (c) => c.jurisdiction || String(c.address || "").split(/[\n,]/).map((x) => x.trim()).filter(Boolean).slice(-2).join(", ");
const selectCls = "px-3 py-2 text-sm font-medium rounded-xl border border-slate-200 bg-white outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-400";

export default function CompanyMasterPage() {
  const canDelete = useCanDelete("companyMaster");
  const router = useRouter();
  const [companies, setCompanies] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [tab, setTab] = useState("all"); // all | active | inactive
  const [sort, setSort] = useState("name_asc");
  const [showFilters, setShowFilters] = useState(false);
  const [platformFilter, setPlatformFilter] = useState("");
  const [quotationFilter, setQuotationFilter] = useState(""); // "" | on | off
  const [qFirmGuids, setQFirmGuids] = useState([]); // the companies that have Quotations switched on
  const [uploadingLogoGuid, setUploadingLogoGuid] = useState(null);
  const logoInputRef = useRef(null);
  const logoTargetGuid = useRef(null);
  const { setAvailableCompanies, syncActiveCompany } = useCompany();
  const [platforms, setPlatforms] = useState([]);

  useEffect(() => { platformsService.getPlatforms().then(setPlatforms); }, []);
  const platformOptions = useMemo(
    () => platforms.map((p) => ({ value: p.name, icon: PLATFORM_ICONS[p.name] || Globe, ...(THEME_CLASSES[p.colorTheme] || DEFAULT_THEME) })),
    [platforms]
  );
  const platformStyleMap = useMemo(() => new Map(platformOptions.map((p) => [p.value, p])), [platformOptions]);
  // A company can have a platform recorded (allowedPlatforms, or historical order data) that was later deactivated/removed
  // from Platform Master: still render something sensible for it instead of crashing on a lookup miss.
  const platformStyle = (name) => platformStyleMap.get(name) || { icon: Globe, ...DEFAULT_THEME };

  const fetchCompanies = async () => {
    try {
      const res = await api.get("/companies");
      if (Array.isArray(res.data)) {
        setCompanies(res.data);
        // Keep the topbar switcher / dashboard filter in sync immediately: otherwise a newly created (or reactivated)
        // company only shows up there after the user logs out and back in. Mirrors the shape login returns.
        const active = res.data
          .filter(isOn)
          .map((c) => ({ guid: c.guid, name: c.name, gstNumber: c.gstNumber, additionalGstNumbers: c.additionalGstNumbers, allowedPlatforms: c.allowedPlatforms, logoFilename: c.logoFilename }));
        setAvailableCompanies(active);
        syncActiveCompany(active);
        window.sessionStorage.setItem("pt_companies", JSON.stringify(active));
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { fetchCompanies(); }, []);
  useEffect(() => { api.get("/quotations/firm").then((r) => setQFirmGuids(r.data.firmGuids || [])).catch(() => {}); }, []);

  const stats = useMemo(() => ({
    all: companies.length,
    active: companies.filter(isOn).length,
    inactive: companies.filter((c) => !isOn(c)).length,
  }), [companies]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = companies.filter((c) => {
      if (tab === "active" && !isOn(c)) return false;
      if (tab === "inactive" && isOn(c)) return false;
      if (platformFilter) {
        const allowed = Array.isArray(c.allowedPlatforms) ? c.allowedPlatforms : [];
        if (platformFilter === "__all" ? allowed.length > 0 : !allowed.includes(platformFilter)) return false;
      }
      if (quotationFilter === "on" && !qFirmGuids.includes(c.guid)) return false;
      if (quotationFilter === "off" && qFirmGuids.includes(c.guid)) return false;
      return !q || c.name?.toLowerCase().includes(q) || String(c.gstNumber || "").toLowerCase().includes(q) || String(locationOf(c)).toLowerCase().includes(q);
    });
    const byName = (a, b) => String(a.name || "").localeCompare(String(b.name || ""), undefined, { sensitivity: "base" });
    return [...list].sort(sort === "name_desc" ? (a, b) => byName(b, a) : sort === "status" ? (a, b) => (isOn(b) - isOn(a)) || byName(a, b) : byName);
  }, [companies, search, tab, sort, platformFilter, quotationFilter, qFirmGuids]);

  const filtersActive = !!platformFilter || !!quotationFilter;
  const openCreate = () => router.push("/companyMaster/new");
  const openEdit = (c) => router.push(`/companyMaster/${c.guid}`);

  const openLogoPicker = (company) => {
    logoTargetGuid.current = company.guid;
    if (logoInputRef.current) logoInputRef.current.click();
  };

  const handleLogoChange = async (e) => {
    const file = e.target.files?.[0];
    const guid = logoTargetGuid.current;
    e.target.value = "";
    if (!file || !guid) return;
    setUploadingLogoGuid(guid);
    try {
      const fd = new FormData();
      fd.append("file", file);
      await api.post(`/companies/${guid}/logo`, fd, { headers: { "Content-Type": "multipart/form-data" } });
      await fetchCompanies();
    } catch (err) {
      Swal.fire({ title: "Couldn't upload logo", text: err.response?.data?.message || err.message, icon: "error", customClass: { popup: "rounded-2xl", confirmButton: "rounded-xl font-semibold" } });
    } finally {
      setUploadingLogoGuid(null);
    }
  };

  const handleDelete = async (company) => {
    const result = await Swal.fire({
      title: `Deactivate "${company.name}"?`,
      text: "Its data stays intact — this just stops it appearing as a login option.",
      icon: "warning",
      showCancelButton: true,
      confirmButtonText: "Deactivate",
      cancelButtonText: "Cancel",
      confirmButtonColor: "#dc2626",
      cancelButtonColor: "#64748b",
      customClass: { popup: "rounded-2xl", confirmButton: "rounded-xl font-semibold", cancelButton: "rounded-xl font-semibold" },
    });
    if (!result.isConfirmed) return;
    try {
      await api.delete(`/companies/${company.guid}`);
      await fetchCompanies();
    } catch (err) {
      Swal.fire({ title: "Couldn't deactivate company", text: err.response?.data?.message || err.message, icon: "error", customClass: { popup: "rounded-2xl", confirmButton: "rounded-xl font-semibold" } });
    }
  };

  const TABS = [
    { id: "all", label: "All Companies", count: stats.all },
    { id: "active", label: "Active", count: stats.active },
    { id: "inactive", label: "Inactive", count: stats.inactive },
  ];

  return (
    <div className="w-full">
      <input ref={logoInputRef} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={handleLogoChange} />

      <div className="bg-white rounded-3xl border border-slate-200/70 shadow-sm overflow-hidden">
        {/* Title */}
        <div className="px-6 pt-5 pb-3 flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-indigo-50 border border-indigo-100 flex items-center justify-center"><Building2 size={18} className="text-indigo-600" /></div>
          <div>
            <h1 className="text-lg font-extrabold tracking-tight text-slate-900 leading-tight">Company Master</h1>
            <p className="text-xs font-medium text-slate-400">Sister concerns &amp; platform access</p>
          </div>
        </div>

        {/* Tabs */}
        <div className="px-6 border-b border-slate-100 flex items-center gap-1 overflow-x-auto" role="tablist" aria-label="Company status">
          {TABS.map((t) => (
            <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)}
              className={`px-3 py-2.5 text-sm font-bold whitespace-nowrap border-b-2 -mb-px transition-colors ${tab === t.id ? "border-indigo-600 text-indigo-700" : "border-transparent text-slate-500 hover:text-slate-800"}`}>
              {t.label} <span className={`ml-1 text-xs font-bold ${tab === t.id ? "text-indigo-500" : "text-slate-400"}`}>{t.count}</span>
            </button>
          ))}
        </div>

        {/* Toolbar */}
        <div className="px-6 py-3.5 flex flex-wrap items-center gap-2.5 border-b border-slate-100">
          <div className="relative w-full sm:w-64">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input type="text" placeholder="Search name, GST, location…" aria-label="Search companies" value={search} onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-9 pr-3 py-2 text-sm rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:border-indigo-400 focus:ring-2 focus:ring-indigo-500/10 outline-none transition-all font-medium" />
          </div>
          <label className="relative inline-flex items-center">
            <ArrowUpDown size={14} className="absolute left-3 text-slate-400 pointer-events-none" />
            <select aria-label="Sort" value={sort} onChange={(e) => setSort(e.target.value)} className={`${selectCls} pl-8`}>
              {SORTS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
            </select>
          </label>
          <button type="button" onClick={() => setShowFilters((v) => !v)} aria-expanded={showFilters}
            className={`inline-flex items-center gap-2 px-3.5 py-2 text-sm font-bold rounded-xl border transition-colors ${filtersActive ? "border-indigo-300 bg-indigo-50 text-indigo-700" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"}`}>
            <SlidersHorizontal size={14} /> Filter{filtersActive ? " •" : ""}
          </button>
          <span className="text-xs font-semibold text-slate-400 ml-1">{filtered.length} of {companies.length}</span>
          <button onClick={openCreate} className="ml-auto inline-flex items-center gap-2 px-4 py-2.5 bg-indigo-600 text-white rounded-xl font-bold text-sm shadow-sm hover:bg-indigo-700 transition-all">
            <Plus size={16} /> Add Company
          </button>
        </div>

        {showFilters && (
          <div className="px-6 py-3 flex flex-wrap items-center gap-3 bg-slate-50/70 border-b border-slate-100">
            <label className="flex items-center gap-2 text-xs font-bold text-slate-500">Selling platform
              <select value={platformFilter} onChange={(e) => setPlatformFilter(e.target.value)} className={selectCls}>
                <option value="">Any</option>
                <option value="__all">All platforms (no limit)</option>
                {platformOptions.map((p) => <option key={p.value} value={p.value}>{p.value}</option>)}
              </select>
            </label>
            <label className="flex items-center gap-2 text-xs font-bold text-slate-500">Quotations
              <select value={quotationFilter} onChange={(e) => setQuotationFilter(e.target.value)} className={selectCls}>
                <option value="">Any</option>
                <option value="on">On</option>
                <option value="off">Off</option>
              </select>
            </label>
            {filtersActive && <button type="button" onClick={() => { setPlatformFilter(""); setQuotationFilter(""); }} className="inline-flex items-center gap-1 text-xs font-bold text-slate-500 hover:text-slate-800"><X size={13} /> Clear filters</button>}
          </div>
        )}

        {/* Table */}
        {loading ? (
          <div className="p-16 flex flex-col items-center justify-center gap-3 text-slate-400">
            <Loader2 size={32} className="animate-spin text-indigo-500" />
            <p className="font-semibold">Loading companies…</p>
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-16 text-center">
            <div className="w-20 h-20 bg-slate-50 rounded-full flex items-center justify-center mx-auto mb-4"><Building2 size={32} className="text-slate-300" /></div>
            <h3 className="text-lg font-bold text-slate-700">{search || tab !== "all" || filtersActive ? "No companies match" : "No companies yet"}</h3>
            <p className="text-sm text-slate-500 mt-1">{search || tab !== "all" || filtersActive ? "Try a different search or clear the filters." : "Click 'Add Company' to create your first company."}</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                  <th className="pl-6 pr-3 py-3 w-12 font-bold">#</th>
                  <th className="px-4 py-3 font-bold">Company Name</th>
                  <th className="px-4 py-3 font-bold">GST Number</th>
                  <th className="px-4 py-3 font-bold">Location</th>
                  <th className="px-4 py-3 font-bold">Selling Platforms</th>
                  <th className="px-4 py-3 font-bold">Status</th>
                  <th className="px-4 py-3 font-bold">Features</th>
                  <th className="pl-4 pr-6 py-3 font-bold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((c, i) => {
                  const active = isOn(c);
                  const platformsList = Array.isArray(c.allowedPlatforms) ? c.allowedPlatforms : [];
                  const accent = accentFor(c.name);
                  const loc = locationOf(c);
                  return (
                    <tr key={c.guid} className={`hover:bg-slate-50/70 transition-colors ${!active ? "opacity-70" : ""}`}>
                      <td className="pl-6 pr-3 py-3 text-xs font-bold text-slate-400 tabular-nums">{i + 1}</td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-3 min-w-[200px]">
                          <button type="button" onClick={() => openLogoPicker(c)} title="Change company logo" aria-label={`Change logo of ${c.name}`}
                            className={`relative w-9 h-9 rounded-xl overflow-hidden flex items-center justify-center text-white text-sm font-black shrink-0 group/logo ${c.logoFilename ? "bg-white border border-slate-200" : `bg-gradient-to-br ${accent}`}`}>
                            {uploadingLogoGuid === c.guid ? (
                              <Loader2 size={15} className="animate-spin text-slate-400" />
                            ) : c.logoFilename ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img src={`/uploads/${c.logoFilename}`} alt="" className="w-full h-full object-contain p-0.5" />
                            ) : (
                              String(c.name || "?").trim().charAt(0).toUpperCase()
                            )}
                            <span className="absolute inset-0 bg-black/50 opacity-0 group-hover/logo:opacity-100 transition-opacity flex items-center justify-center"><ImageUp size={14} className="text-white" /></span>
                          </button>
                          <span className="font-bold text-slate-800 leading-tight" title={c.name}>{c.name}</span>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-xs font-semibold text-slate-500 whitespace-nowrap">{c.gstNumber || <span className="text-slate-300">-</span>}</td>
                      <td className="px-4 py-3 text-slate-600 max-w-[200px]"><span className="line-clamp-2">{loc || <span className="text-slate-300">-</span>}</span></td>
                      <td className="px-4 py-3">
                        {platformsList.length > 0 ? (
                          <div className="flex gap-1.5 flex-wrap max-w-[260px]">
                            {platformsList.slice(0, 3).map((p) => {
                              const st = platformStyle(p);
                              const Icon = st.icon;
                              return <span key={p} className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold border ${st.bg} ${st.color} ${st.border}`}><Icon size={10} /> {p}</span>;
                            })}
                            {platformsList.length > 3 && <span className="px-2 py-0.5 rounded-md text-[11px] font-bold bg-slate-100 text-slate-500 border border-slate-200" title={platformsList.slice(3).join(", ")}>+{platformsList.length - 3}</span>}
                          </div>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200"><Globe size={10} /> All Platforms</span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <span className={`px-2.5 py-1 rounded-md text-[11px] font-bold ${active ? "bg-emerald-50 text-emerald-700 border border-emerald-200" : "bg-slate-100 text-slate-500 border border-slate-200"}`}>{active ? "Active" : "Inactive"}</span>
                      </td>
                      <td className="px-4 py-3">
                        {qFirmGuids.includes(c.guid)
                          ? <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-violet-50 border border-violet-200 text-violet-700 text-[11px] font-bold"><FileText size={10} /> Quotations</span>
                          : <span className="text-slate-300">-</span>}
                      </td>
                      <td className="pl-4 pr-6 py-3 text-right whitespace-nowrap">
                        <button onClick={() => openEdit(c)} title="Edit company" aria-label={`Edit ${c.name}`}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-bold text-slate-500 hover:text-indigo-600 hover:bg-indigo-50 transition-colors"><Pencil size={13} /> Edit</button>
                        {active && canDelete && (
                          <button onClick={() => handleDelete(c)} title="Deactivate company" aria-label={`Deactivate ${c.name}`}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors"><Trash2 size={14} /></button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
