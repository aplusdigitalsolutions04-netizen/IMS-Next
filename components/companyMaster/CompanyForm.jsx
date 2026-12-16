"use client";
import LetterheadCard from "@/components/common/LetterheadCard";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, Building2, Check, CheckCircle, Globe, Loader2, X } from "lucide-react";
import Swal from "sweetalert2";
import api from "@/lib/client/apiClient";
import { platformsService } from "@/lib/services/platformsService";
import { PLATFORM_ICONS, THEME_CLASSES, DEFAULT_THEME } from "./platformTheme";

const EMPTY = { name: "", gstNumber: "", additionalGstNumbers: [], allowedPlatforms: [], isActive: true, dueBillEnabled: false,
  // Challan letterhead (printed on this company's challans)
  address: "", panNumber: "", phone: "", email: "", bankDetails: "", challanTerms: "", challanDeclaration: "", jurisdiction: "", challanPrefix: "", defaultGstRate: "", challanLogoFilename: "" };

const splitGst = (raw) =>
  String(raw || "")
    .split(/[,;\n]+/)
    // A trailing "(B)"/"(R)"/"(G)"-style branch note is never part of the GSTIN
    // itself — keeping it is what breaks the contract-match check.
    .map((piece) => piece.replace(/\([^)]*\)/g, "").trim().toUpperCase())
    .filter(Boolean);

// Full-page replacement for the old Create / Edit Company popup. `companyGuid`
// is null for "New Company". Same fields, same save calls; the list page
// refreshes the company switcher when you land back on it.
const Toggle = ({ on, onClick, color }) => (
  <button type="button" onClick={onClick} className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 transition-colors duration-200 focus:outline-none ${on ? `${color}` : "bg-slate-200 border-slate-200"}`}>
    <span className={`inline-block h-5 w-5 rounded-full bg-white shadow-md transition-transform duration-200 ${on ? "translate-x-5" : "translate-x-0"}`} />
  </button>
);
export default function CompanyForm({ companyGuid = null }) {
  const router = useRouter();
  const isEdit = !!companyGuid;
  const [form, setForm] = useState(EMPTY);
  const [loading, setLoading] = useState(isEdit);
  const [notFound, setNotFound] = useState(false);
  const [saving, setSaving] = useState(false);
  const [newExtraGst, setNewExtraGst] = useState("");
  const [platforms, setPlatforms] = useState([]);
  const nameRef = useRef(null);
  // Quotations can be switched on for any company, each one independent (an Admin decides here)
  const [qOn, setQOn] = useState(undefined); // undefined = loading, true | false
  const [qBusy, setQBusy] = useState(false);
  const isAdminUser = (() => { try { return String(JSON.parse(window.sessionStorage.getItem("pt_user") || "{}").role || "").toLowerCase() === "admin"; } catch { return false; } })();
  useEffect(() => {
    if (!companyGuid) return;
    api.get("/quotations/firm").then((r) => setQOn((r.data.firmGuids || []).includes(companyGuid))).catch(() => setQOn(false));
  }, [companyGuid]);
  // Shopify: switched on per company in the same way
  const [shOn, setShOn] = useState(undefined);
  const [shBusy, setShBusy] = useState(false);
  useEffect(() => {
    if (!companyGuid) return;
    api.get("/shopify/firm").then((r) => setShOn((r.data.firmGuids || []).includes(companyGuid))).catch(() => setShOn(false));
  }, [companyGuid]);
  const toggleShopify = async () => {
    setShBusy(true);
    try {
      const r = await api.put("/shopify/firm", { companyGuid, enabled: !shOn });
      setShOn((r.data.firmGuids || []).includes(companyGuid));
      window.dispatchEvent(new Event("shopify-firm-changed"));
    } catch (err) {
      Swal.fire({ title: "Could not change", text: err.response?.data?.message || err.message, icon: "error", customClass: { popup: "rounded-2xl", confirmButton: "rounded-xl font-semibold" } });
    } finally { setShBusy(false); }
  };
  const toggleQuotations = async () => {
    setQBusy(true);
    try {
      const r = await api.put("/quotations/firm", { companyGuid, enabled: !qOn });
      setQOn((r.data.firmGuids || []).includes(companyGuid));
      window.dispatchEvent(new Event("quotation-firm-changed"));
    } catch (err) {
      Swal.fire({ title: "Could not change", text: err.response?.data?.message || err.message, icon: "error", customClass: { popup: "rounded-2xl", confirmButton: "rounded-xl font-semibold" } });
    } finally { setQBusy(false); }
  };

  useEffect(() => { platformsService.getPlatforms().then(setPlatforms).catch(() => setPlatforms([])); }, []);

  useEffect(() => {
    if (!isEdit) return;
    api.get("/companies")
      .then((res) => {
        const c = (Array.isArray(res.data) ? res.data : []).find((x) => x.guid === companyGuid);
        if (!c) { setNotFound(true); return; }
        setForm({
          name: c.name,
          gstNumber: c.gstNumber || "",
          additionalGstNumbers: Array.isArray(c.additionalGstNumbers) ? c.additionalGstNumbers : [],
          allowedPlatforms: Array.isArray(c.allowedPlatforms) ? c.allowedPlatforms : [],
          isActive: c.isActive === 1 || c.isActive === true,
          dueBillEnabled: c.dueBillEnabled === 1 || c.dueBillEnabled === true,
          address: c.address || "", panNumber: c.panNumber || "", phone: c.phone || "", email: c.email || "",
          bankDetails: c.bankDetails || "", challanTerms: c.challanTerms || "", challanDeclaration: c.challanDeclaration || "",
          jurisdiction: c.jurisdiction || "", challanPrefix: c.challanPrefix || "", defaultGstRate: c.defaultGstRate ?? "", challanLogoFilename: c.challanLogoFilename || "",
        });
      })
      .catch(() => setNotFound(true))
      .finally(() => setLoading(false));
  }, [isEdit, companyGuid]);

  useEffect(() => { if (!loading && nameRef.current) nameRef.current.focus(); }, [loading]);

  const platformOptions = useMemo(
    () => platforms.map((p) => ({ value: p.name, icon: PLATFORM_ICONS[p.name] || Globe, ...(THEME_CLASSES[p.colorTheme] || DEFAULT_THEME) })),
    [platforms]
  );
  const strayPlatforms = form.allowedPlatforms.filter((p) => !platformOptions.some((opt) => opt.value === p));

  const addExtraGst = () => {
    const pieces = splitGst(newExtraGst);
    if (!pieces.length) return;
    setForm((prev) => {
      const existing = new Set([...prev.additionalGstNumbers, prev.gstNumber.trim().toUpperCase()]);
      const toAdd = [...new Set(pieces)].filter((p) => !existing.has(p));
      return toAdd.length ? { ...prev, additionalGstNumbers: [...prev.additionalGstNumbers, ...toAdd] } : prev;
    });
    setNewExtraGst("");
  };
  const removeExtraGst = (gst) => setForm((prev) => ({ ...prev, additionalGstNumbers: prev.additionalGstNumbers.filter((g) => g !== gst) }));
  const togglePlatform = (p) =>
    setForm((prev) => ({ ...prev, allowedPlatforms: prev.allowedPlatforms.includes(p) ? prev.allowedPlatforms.filter((x) => x !== p) : [...prev.allowedPlatforms, p] }));

  // Logo printed on this company's challans - saved straight away (needs the company to exist, i.e. edit mode)
  const [logoBusy, setLogoBusy] = useState(false);
  const pickChallanLogo = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !companyGuid) return;
    setLogoBusy(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await api.post(`/companies/${companyGuid}/challan-logo`, fd, { headers: { "Content-Type": "multipart/form-data" } });
      setForm((prev) => ({ ...prev, challanLogoFilename: res.data.challanLogoFilename }));
    } catch (err) {
      Swal.fire({ title: "Could not upload logo", text: err.response?.data?.message || err.message, icon: "error", customClass: { popup: "rounded-2xl", confirmButton: "rounded-xl font-semibold" } });
    } finally {
      setLogoBusy(false);
    }
  };
  const removeChallanLogo = async () => {
    setLogoBusy(true);
    try {
      await api.delete(`/companies/${companyGuid}/challan-logo`);
      setForm((prev) => ({ ...prev, challanLogoFilename: "" }));
    } catch (err) {
      Swal.fire({ title: "Could not remove logo", text: err.response?.data?.message || err.message, icon: "error", customClass: { popup: "rounded-2xl", confirmButton: "rounded-xl font-semibold" } });
    } finally {
      setLogoBusy(false);
    }
  };

  const goBack = () => router.push("/companyMaster");

  const handleSave = async () => {
    if (!form.name.trim()) {
      Swal.fire({ title: "Missing name", text: "Company name is required.", icon: "warning", customClass: { popup: "rounded-2xl", confirmButton: "rounded-xl font-semibold" } });
      return;
    }
    setSaving(true);
    try {
      // GSTINs typed into the box but never added with Add/Enter would
      // otherwise be silently dropped on Save — fold them in.
      const knownGst = new Set([...form.additionalGstNumbers, form.gstNumber.trim().toUpperCase()]);
      const additionalGstNumbers = [...form.additionalGstNumbers, ...[...new Set(splitGst(newExtraGst))].filter((g) => !knownGst.has(g))];
      const payload = { ...form, additionalGstNumbers, allowedPlatforms: form.allowedPlatforms.length > 0 ? form.allowedPlatforms : null };
      if (isEdit) await api.put(`/companies/${companyGuid}`, payload);
      else await api.post("/companies", payload);
      await Swal.fire({ title: "Saved!", text: `"${form.name}" ${isEdit ? "updated" : "created"} successfully.`, icon: "success", timer: 1400, showConfirmButton: false, customClass: { popup: "rounded-2xl" } });
      goBack();
    } catch (err) {
      Swal.fire({ title: "Couldn't save company", text: err.response?.data?.message || err.message, icon: "error", customClass: { popup: "rounded-2xl", confirmButton: "rounded-xl font-semibold" } });
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <div className="p-16 flex justify-center"><Loader2 className="animate-spin text-indigo-600" size={26} /></div>;
  if (notFound) {
    return (
      <div className="space-y-4">
        <button onClick={goBack} className="flex items-center gap-2 text-sm font-semibold text-slate-500 hover:text-slate-900"><ArrowLeft size={16} /> Back to Companies</button>
        <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center text-slate-500 text-sm">This company was not found.</div>
      </div>
    );
  }

  const label = "text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5 block";
  const input = "w-full px-3 py-2.5 rounded-xl border border-slate-200 bg-white text-sm font-medium outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 transition-all";

  return (
    <div className="bg-slate-50 flex flex-col">
      {/* Top bar */}
      <div className="bg-white border-b border-slate-200 px-6 py-3.5 flex items-center gap-4 shrink-0 sticky top-0 z-10">
        <button onClick={goBack} className="flex items-center gap-2 text-sm font-semibold text-slate-500 hover:text-slate-900 transition-colors">
          <ArrowLeft size={16} /> Back to Companies
        </button>
        <div className="w-px h-5 bg-slate-200" />
        <div className="flex items-center gap-2.5">
          <div className="w-7 h-7 rounded-lg bg-indigo-100 border border-indigo-200 flex items-center justify-center"><Building2 size={13} className="text-indigo-700" /></div>
          <div>
            <h1 className="text-sm font-extrabold text-slate-900 leading-tight">{isEdit ? `Edit Company — ${form.name || ""}` : "New Company"}</h1>
            <p className="text-[11px] text-slate-500 font-medium leading-tight">{isEdit ? "Update details & platform access" : "Add a sister concern company"}</p>
          </div>
        </div>
        <div className="ml-auto flex items-center gap-3">
          <button onClick={goBack} className="px-4 py-2 rounded-xl border border-slate-200 text-slate-600 text-sm font-semibold hover:bg-slate-100 transition-all">Cancel</button>
          <button onClick={handleSave} disabled={saving} className="flex items-center gap-2 px-5 py-2 rounded-xl bg-slate-900 text-white text-sm font-bold hover:bg-slate-800 disabled:opacity-70 transition-all shadow-lg shadow-slate-900/20">
            {saving ? <Loader2 size={15} className="animate-spin" /> : <Check size={15} />}
            {isEdit ? "Save Changes" : "Create Company"}
          </button>
        </div>
      </div>

      <div className="flex-1 p-6 grid grid-cols-1 xl:grid-cols-2 gap-6 items-start">
        {/* Left: identity + GST */}
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-5">
          <h2 className="text-base font-black text-slate-900">Company details</h2>

          <div>
            <label className={label}>Company Name *</label>
            <div className="relative">
              <Building2 size={14} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input ref={nameRef} type="text" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} onKeyDown={(e) => { if (e.key === "Enter") handleSave(); }} className={`${input} pl-10`} placeholder="e.g. A Plus Digital Solutions" />
            </div>
          </div>

          <div>
            <label className={label}>GST Number</label>
            <p className="text-xs text-slate-400 mb-1.5">Used to auto-check that an uploaded contract&apos;s seller GST matches this company.</p>
            <input type="text" value={form.gstNumber} onChange={(e) => setForm({ ...form, gstNumber: e.target.value.toUpperCase() })} onKeyDown={(e) => { if (e.key === "Enter") handleSave(); }} className={input} placeholder="e.g. 27ABCDE1234F1Z5" />
          </div>

          <div>
            <label className={label}>Additional GST Numbers</label>
            <p className="text-xs text-slate-400 mb-2">For companies registered under more than one GSTIN (e.g. separate state registrations) — an uploaded contract naming any of these also counts as a match.</p>
            {form.additionalGstNumbers.length > 0 && (
              <div className="flex flex-wrap gap-1.5 mb-2">
                {form.additionalGstNumbers.map((gst) => (
                  <span key={gst} className="inline-flex items-center gap-1.5 pl-2.5 pr-1.5 py-1 rounded-lg bg-indigo-50 border border-indigo-100 text-indigo-700 text-xs font-bold">
                    {gst}
                    <button type="button" onClick={() => removeExtraGst(gst)} className="p-0.5 hover:bg-indigo-100 rounded"><X size={11} /></button>
                  </span>
                ))}
              </div>
            )}
            <div className="flex gap-2">
              <input type="text" value={newExtraGst} onChange={(e) => setNewExtraGst(e.target.value.toUpperCase())} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addExtraGst(); } }} className={`${input} flex-1`} placeholder="e.g. 07ABCDE1234F1Z5 — paste several separated by commas" />
              <button type="button" onClick={addExtraGst} disabled={!newExtraGst.trim()} className="px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 disabled:opacity-50 text-slate-700 text-sm font-bold transition-all shrink-0">Add</button>
            </div>
          </div>
        </div>


        {/* Challan letterhead - each company prints its own details on its challans */}
        <div className="xl:col-span-2 order-last">
          {isEdit && companyGuid
            ? <LetterheadCard companyGuid={companyGuid} />
            : <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6"><h2 className="text-base font-black text-slate-900">Company letterhead</h2><p className="text-xs text-slate-400 mt-1">Save the company first, then open it again to upload its letterhead (used on its Quotation, Warranty certificate and Challan).</p></div>}
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-4 xl:col-span-2 order-last">
          <div>
            <h2 className="text-base font-black text-slate-900">Challan details</h2>
            <p className="text-xs text-slate-400 mt-0.5">Printed on this company&apos;s challans (Dispatch &gt; Order Details &gt; Challan). Everything can still be edited on the challan itself.</p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="md:col-span-2">
              <label className={label}>Challan logo</label>
              {isEdit ? (
                <div className="flex items-center gap-4 flex-wrap">
                  <div className="h-16 w-44 rounded-xl border border-dashed border-slate-300 bg-slate-50 flex items-center justify-center overflow-hidden">
                    {form.challanLogoFilename
                      // eslint-disable-next-line @next/next/no-img-element
                      ? <img src={`/uploads/${form.challanLogoFilename}`} alt="Challan logo" className="max-h-full max-w-full object-contain p-1" />
                      : <span className="text-[11px] text-slate-400 px-2 text-center">No challan logo uploaded - challans print without a logo</span>}
                  </div>
                  <label className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-sm font-bold cursor-pointer transition-all">
                    {logoBusy ? "Please wait..." : form.challanLogoFilename ? "Change logo" : "Upload logo"}
                    <input type="file" accept="image/png,image/jpeg,image/webp" className="hidden" disabled={logoBusy} onChange={pickChallanLogo} />
                  </label>
                  {form.challanLogoFilename && (
                    <button type="button" disabled={logoBusy} onClick={removeChallanLogo} className="text-sm font-bold text-rose-500 hover:text-rose-700 disabled:opacity-50">Remove</button>
                  )}
                  <span className="text-[11px] text-slate-400">PNG / JPG / WEBP, max 2 MB. Saved as soon as you upload.</span>
                </div>
              ) : (
                <p className="text-xs text-slate-400">Save the company first, then open it again to upload its challan logo.</p>
              )}
            </div>
            <div className="md:col-span-2">
              <label className={label}>Address</label>
              <textarea rows={2} value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} className={input} placeholder="633/7, Rohtash Kataria, Ashok Vihar, Gurugram, Haryana - 122006" />
            </div>
            <div><label className={label}>PAN</label><input type="text" value={form.panNumber} onChange={(e) => setForm({ ...form, panNumber: e.target.value.toUpperCase() })} className={input} placeholder="Taken from GSTIN if left empty" /></div>
            <div><label className={label}>Phone</label><input type="text" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className={input} placeholder="+91 9310828922" /></div>
            <div><label className={label}>Email</label><input type="text" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className={input} placeholder="accounts@company.com" /></div>
            <div><label className={label}>Jurisdiction (state)</label><input type="text" value={form.jurisdiction} onChange={(e) => setForm({ ...form, jurisdiction: e.target.value })} className={input} placeholder="Haryana" /></div>
            <div><label className={label}>Challan number prefix</label><input type="text" value={form.challanPrefix} onChange={(e) => setForm({ ...form, challanPrefix: e.target.value })} className={input} placeholder="CHALLAN  ->  CHALLAN/26-27/1" /></div>
            <div><label className={label}>Default GST rate (%)</label><input type="number" min="0" step="0.01" value={form.defaultGstRate} onChange={(e) => setForm({ ...form, defaultGstRate: e.target.value })} className={input} placeholder="18" /></div>
            <div className="md:col-span-2">
              <label className={label}>Bank details</label>
              <textarea rows={2} value={form.bankDetails} onChange={(e) => setForm({ ...form, bankDetails: e.target.value })} className={input} placeholder={"Bank Details : Bank Name -HDFC BANK | A/C No- 50200052596154\nBranch and IFSC Code- New Railway Road, Gurugram & HDFC0004808"} />
            </div>
            <div>
              <label className={label}>Declaration</label>
              <textarea rows={3} value={form.challanDeclaration} onChange={(e) => setForm({ ...form, challanDeclaration: e.target.value })} className={input} placeholder="Leave empty for the standard declaration" />
            </div>
            <div>
              <label className={label}>Terms &amp; Conditions (one per line)</label>
              <textarea rows={3} value={form.challanTerms} onChange={(e) => setForm({ ...form, challanTerms: e.target.value })} className={input} placeholder="Leave empty for the standard terms. Use {jurisdiction} for the state." />
            </div>
          </div>
        </div>

        {/* Right: platforms + switches */}
        <div className="space-y-6">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6">
            <h2 className="text-base font-black text-slate-900 mb-1">Selling Platforms</h2>
            <p className="text-xs text-slate-400 mb-3">Leave all unselected to allow every platform.</p>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {platformOptions.map((p) => {
                const checked = form.allowedPlatforms.includes(p.value);
                const Icon = p.icon;
                return (
                  <button key={p.value} type="button" onClick={() => togglePlatform(p.value)}
                    className={`flex items-center gap-2 px-3 py-2 rounded-xl border-2 text-xs font-bold transition-all text-left ${checked ? `${p.bg} ${p.border} ${p.color} shadow-sm` : "border-slate-200 text-slate-500 hover:border-slate-300 hover:bg-slate-50 bg-white"}`}>
                    <Icon size={13} className="shrink-0" />
                    <span className="flex-1 truncate">{p.value}</span>
                    {checked && <CheckCircle size={13} className="shrink-0" />}
                  </button>
                );
              })}
            </div>
            {strayPlatforms.length > 0 && (
              <div className="mt-3">
                <p className="text-[11px] text-amber-600 font-semibold mb-1.5">Not in Selling Platforms — click to remove:</p>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {strayPlatforms.map((p) => (
                    <button key={p} type="button" onClick={() => togglePlatform(p)} className="flex items-center gap-2 px-3 py-2 rounded-xl border-2 border-amber-300 bg-amber-50 text-amber-700 text-xs font-bold transition-all text-left hover:bg-amber-100">
                      <Globe size={13} className="shrink-0" />
                      <span className="flex-1 truncate">{p}</span>
                      <X size={13} className="shrink-0" />
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-3">
            <h2 className="text-base font-black text-slate-900">Settings</h2>
            <div className="flex items-center justify-between gap-4 p-3.5 rounded-xl bg-slate-50 border border-slate-200">
              <div>
                <p className="text-sm font-bold text-slate-800">Active</p>
                <p className="text-xs text-slate-500 mt-0.5">Inactive companies can&apos;t be logged into.</p>
              </div>
              <Toggle on={form.isActive} color="bg-emerald-500 border-emerald-500" onClick={() => setForm((prev) => ({ ...prev, isActive: !prev.isActive }))} />
            </div>
            <div className="flex items-center justify-between gap-4 p-3.5 rounded-xl bg-slate-50 border border-slate-200">
              <div>
                <p className="text-sm font-bold text-slate-800">Due Purchase Bill (Stock In)</p>
                <p className="text-xs text-slate-500 mt-0.5">Allow stock in before the bill arrives; bill details added later.</p>
              </div>
              <Toggle on={form.dueBillEnabled} color="bg-amber-500 border-amber-500" onClick={() => setForm((prev) => ({ ...prev, dueBillEnabled: !prev.dueBillEnabled }))} />
            </div>
          </div>

          {isEdit && (
            <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-3">
              <h2 className="text-base font-black text-slate-900">Features</h2>
              <div className="flex items-center justify-between gap-4 p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                <div>
                  <p className="text-sm font-bold text-slate-800">Quotations</p>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {qOn === undefined ? "Checking..." : qOn ? "On: the Quotations menu shows in this company (for users who have the permission)." : "Off. Switch on to use Quotations in this company. Other companies are not affected."}
                  </p>
                  {!isAdminUser && <p className="text-[11px] text-slate-400 mt-1">Only an Admin can change this.</p>}
                </div>
                <div className={qBusy || !isAdminUser || qOn === undefined ? "opacity-50 pointer-events-none" : ""}>
                  <Toggle on={!!qOn} color="bg-indigo-500 border-indigo-500" onClick={toggleQuotations} />
                </div>
              </div>
              <div className="flex items-center justify-between gap-4 p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                <div>
                  <p className="text-sm font-bold text-slate-800">Shopify</p>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {shOn === undefined ? "Checking..." : shOn ? "On: the Shopify menu (orders, stock out, shipments, stores) shows in this company (for users who have the permission)." : "Off. Switch on to use Shopify in this company. Other companies are not affected."}
                  </p>
                  {!isAdminUser && <p className="text-[11px] text-slate-400 mt-1">Only an Admin can change this.</p>}
                </div>
                <div className={shBusy || !isAdminUser || shOn === undefined ? "opacity-50 pointer-events-none" : ""}>
                  <Toggle on={!!shOn} color="bg-emerald-500 border-emerald-500" onClick={toggleShopify} />
                </div>
              </div>
              <p className="text-[11px] text-slate-400">Applies at once; it is not part of &quot;Save Changes&quot;.</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
