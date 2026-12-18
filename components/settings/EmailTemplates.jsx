"use client";
import React, { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { FileText, Plus, Pencil, Trash2, X, Loader2, Save, Eye, EyeOff, Tags, Lock, ArrowLeft, Paperclip } from "lucide-react";
import Swal from "sweetalert2";
import api from "@/lib/client/apiClient";
import { useCompany } from "@/lib/client/CompanyContext";
import LogoText from "@/components/common/LogoText";
import RichTextEditor from "@/components/settings/RichTextEditor";
import EmailHtmlPreview from "@/components/common/EmailHtmlPreview";
import { bodyAsHtml, htmlIsEmpty } from "@/lib/emailHtml";
import { useCanDelete } from "@/lib/client/useCanDelete";

const EMPTY_FORM = {
  guid: null,
  companyGuids: [], // empty = all companies
  purpose: "general",
  templateName: "",
  emailSubject: "",
  emailBody: "",
  emailCc: "",
  emailBcc: "",
  isActive: true,
  emailAccountGuid: "",
  attachments: [],
};

// Mirrors the fixed set app/api/warranty/email-preview/[orderGuid]/route.js
// auto-fills from the order. Anything typed that isn't one of these still
// works — the compose screen prompts the sender to fill it in manually
// (see EmailComposeTab.jsx's pendingVars) — this list is just what's
// auto-filled for you, so it's worth knowing before inventing a new one.
const VARIABLE_GROUPS = [
  { title: "Company", vars: [
    { name: "COMPANY_NAME", label: "Company name (the order's company)" },
    { name: "COMPANY_LOGO", label: "Company Logo (image)" },
  ] },
  { title: "Sender", vars: [
    { name: "USER_NAME", label: "Name of the user sending the mail" },
    { name: "USERNAME", label: "Username of the sender (same as the name)" },
    { name: "FROM_EMAIL", label: "Email address the mail is sent from" },
  ] },
  { title: "Reminder (purpose: Reminder)", vars: [
    { name: "ORIGINAL_SUBJECT", label: "Subject of the mail being reminded" },
    { name: "SENT_DATE", label: "Date that mail was sent" },
    { name: "TO_EMAIL", label: "Who it was sent to" },
  ] },
  { title: "Order & Invoice", vars: [
    { name: "ORDER_ID", label: "Order No." },
    { name: "ORDER_DATE", label: "Order Date" },
    { name: "INVOICE_NUMBER", label: "Invoice No." },
    { name: "INVOICE_DATE", label: "Invoice Date" },
    { name: "GEM_NUMBER", label: "GeM / Bid No." },
    { name: "AMOUNT", label: "Amount (whole order)" },
    { name: "UNIT_PRICE", label: "Unit Price (1 unit)" },
    { name: "PLATFORM", label: "Platform" },
    { name: "ORDER_STATUS", label: "Order Status" },
    { name: "GEM_ORDER_TYPE", label: "GeM Order Type" },
    { name: "GST_NUMBER", label: "GST Number" },
    { name: "GSTIN", label: "Buyer GSTIN" },
  ] },
  { title: "Customer", vars: [
    { name: "CUSTOMER_NAME", label: "Customer Name" },
    { name: "CONSIGNEE_NAME", label: "Consignee Name" },
    { name: "CONTACT_NUMBER", label: "Contact Number" },
    { name: "ALT_CONTACT_NUMBER", label: "Alt. Contact" },
    { name: "BUYER_EMAIL", label: "Buyer Email" },
    { name: "CONSIGNEE_EMAIL", label: "Consignee Email" },
    { name: "PAYMENT_AUTHORITY_EMAIL", label: "Payment Authority Email" },
  ] },
  { title: "Address", vars: [
    { name: "ADDRESS", label: "Address (auto)" },
    { name: "SHIPPING_ADDRESS", label: "Shipping Address" },
    { name: "BILLING_ADDRESS", label: "Billing Address" },
    { name: "BUYER_ADDRESS", label: "Buyer Address" },
  ] },
  { title: "Product", vars: [
    { name: "PRODUCT_NAME", label: "Product / Model" },
    { name: "SERIAL_NUMBER", label: "Serial No." },
    { name: "SERIAL_NUMBERS", label: "All Serial Nos." },
    { name: "QUANTITY", label: "Quantity" },
    { name: "ITEM_REMARKS", label: "Item Remarks" },
  ] },
  { title: "Dispatch & Delivery", vars: [
    { name: "DISPATCH_DATE", label: "Dispatch Date" },
    { name: "COURIER_PARTNER", label: "Courier" },
    { name: "TRACKING_ID", label: "Tracking ID" },
    { name: "LOGISTICS_STATUS", label: "Logistics Status" },
    { name: "LOGISTICS_DISPATCH_DATE", label: "Logistics Dispatch Date" },
    { name: "LAST_DELIVERY_DATE", label: "Last Delivery Date" },
    { name: "EWAY_BILL_NUMBER", label: "E-way Bill No." },
    { name: "FREIGHT_CHARGES", label: "Freight Charges" },
    { name: "PACKAGING_COST", label: "Packaging Cost" },
  ] },
  { title: "Warranty", vars: [
    { name: "WARRANTY_PERIOD", label: "Warranty Period" },
    { name: "WARRANTY_START_DATE", label: "Warranty Start" },
    { name: "WARRANTY_EXPIRY", label: "Warranty Expiry" },
    { name: "CERT_NUMBER", label: "Certificate No." },
    { name: "PURCHASE_DATE", label: "Purchase Date" },
  ] },
  { title: "Company & Other", vars: [
    { name: "COMMISSION", label: "Commission" },
    { name: "ORDER_REMARKS", label: "Order Remarks" },
  ] },
];

function insertAtCursor(ref, text) {
  const el = ref.current;
  if (!el) return null;
  const start = el.selectionStart ?? el.value.length;
  const end = el.selectionEnd ?? el.value.length;
  const newVal = el.value.slice(0, start) + text + el.value.slice(end);
  const newPos = start + text.length;
  requestAnimationFrame(() => {
    el.focus();
    el.setSelectionRange(newPos, newPos);
  });
  return newVal;
}

// formFor: undefined = the list, "new" = full-page new-template form, <guid> = full-page edit form.
// `attachments` comes back from the API as a JSON string.
const parseAttachments = (raw) => {
  try {
    const list = typeof raw === "string" ? JSON.parse(raw) : raw;
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
};

export default function EmailTemplates({ formFor } = {}) {
  const canDelete = useCanDelete("emailTemplates");
  const router = useRouter();
  const [formReady, setFormReady] = useState(false);
  const [formMissing, setFormMissing] = useState(false);
  const [templates, setTemplates] = useState([]);
  const [companies, setCompanies] = useState([]);
  const [companySearch, setCompanySearch] = useState("");
  const [purposes, setPurposes] = useState([]);
  const [accounts, setAccounts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showPurposes, setShowPurposes] = useState(false);
  const [preview, setPreview] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [customVarName, setCustomVarName] = useState("");
  const [varSearch, setVarSearch] = useState("");
  const [openGroups, setOpenGroups] = useState(() => new Set(["Order & Invoice"]));

  const subjectRef = useRef(null);
  const lastFocus = useRef("body"); // 'subject' | 'body'

  const load = async () => {
    setLoading(true);
    try {
      // /companies is Admin-only (used for the Company scope dropdown below)
      // — a role with just Email Templates access legitimately can't call
      // it. allSettled + a per-call fallback keeps templates/purposes
      // loading even when that one 403s, instead of failing the whole page.
      // /email-accounts needs the "emailAccounts" permission too — a role
      // with just Email Templates access may not have it, same reasoning
      // as /companies above.
      const [tplRes, compRes, purpRes, acctRes] = await Promise.allSettled([
        api.get("/email-templates"),
        api.get("/companies"),
        api.get("/email-purposes"),
        api.get("/email-accounts"),
      ]);
      if (tplRes.status === "fulfilled") setTemplates(tplRes.value.data?.data || []);
      else console.error("Failed to load email templates:", tplRes.reason);
      if (compRes.status === "fulfilled") setCompanies(compRes.value.data || []);
      else setCompanies([]);
      if (purpRes.status === "fulfilled") setPurposes(purpRes.value.data?.data || []);
      else console.error("Failed to load email purposes:", purpRes.reason);
      if (acctRes.status === "fulfilled") setAccounts(acctRes.value.data?.data || []);
      else setAccounts([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const openNew = () => router.push("/emailTemplates/new");
  const openEdit = (tpl) => router.push(`/emailTemplates/${tpl.guid}`);

  const initNew = () => {
    const defaultPurpose = purposes.find((p) => p.purposeKey === "general" && p.isActive) || purposes.find((p) => p.isActive);
    // /api/email-accounts already only returns accounts this user (or
    // everyone, for Admin) can see — one account means there's no real
    // choice to make, so just default to it instead of making them pick.
    const activeAccounts = accounts.filter((a) => a.isActive);
    const soleAccountGuid = activeAccounts.length === 1 ? activeAccounts[0].guid : "";
    setForm({ ...EMPTY_FORM, purpose: defaultPurpose?.purposeKey || "general", emailAccountGuid: soleAccountGuid });
    setPreview(false);
  };

  const initEdit = (tpl) => {
    setForm({
      guid: tpl.guid,
      companyGuids: tpl.companyGuids || (tpl.companyGuid ? [tpl.companyGuid] : []),
      purpose: tpl.purpose,
      templateName: tpl.templateName,
      emailSubject: tpl.emailSubject,
      emailBody: bodyAsHtml(tpl.emailBody),
      emailCc: tpl.emailCc || "",
      emailBcc: tpl.emailBcc || "",
      isActive: !!tpl.isActive,
      emailAccountGuid: tpl.emailAccountGuid || "",
      attachments: parseAttachments(tpl.attachments),
    });
    setPreview(false);
  };

  // Full-page form: fill it as soon as the templates / purposes / accounts have loaded.
  useEffect(() => {
    if (!formFor || loading || formReady) return;
    if (formFor === "new") {
      initNew();
      setFormReady(true);
      return;
    }
    const tpl = templates.find((t) => t.guid === formFor);
    if (tpl) { initEdit(tpl); setFormReady(true); } else setFormMissing(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [formFor, loading, templates]);

  const { activeCompany } = useCompany();
  const logoSrc = activeCompany?.logoFilename ? `/uploads/${activeCompany.logoFilename}` : null;

  const handleField = (key, value) => setForm((prev) => ({ ...prev, [key]: value }));

  // The body is a rich-text editor (bold, italic, lists, links, images, emoji); variables are put at its caret.
  const [boldVars, setBoldVars] = useState(false);
  const editorApi = useRef(null);

  const insertVariable = (name) => {
    const token = `{{${name}}}`;
    if (lastFocus.current !== "subject" && editorApi.current) {
      if (boldVars && name !== "COMPANY_LOGO") editorApi.current.insertHtml(`<b>${token}</b>`);
      else editorApi.current.insertText(token);
      return;
    }
    const targetKey = lastFocus.current === "subject" ? "emailSubject" : "emailBody";
    // the body is the rich editor (handled above); only the subject box is a plain input here
    if (lastFocus.current !== "subject") return;
    const targetRef = subjectRef;
    const newVal = insertAtCursor(targetRef, token);
    if (newVal !== null) handleField(targetKey, newVal);
  };

  const insertCustomVariable = () => {
    // Same {{A-Z0-9_}} shape the compose screen looks for (see
    // email-preview route's unresolvedVariables regex) — normalize so a
    // sloppily-typed name still gets picked up as a fillable variable
    // there instead of silently not matching.
    const name = customVarName.trim().toUpperCase().replace(/[^A-Z0-9_]+/g, "_").replace(/^_+|_+$/g, "");
    if (!name) return;
    insertVariable(name);
    setCustomVarName("");
  };

  const [uploadingFiles, setUploadingFiles] = useState(false);
  // Files uploaded during this edit. Each upload goes to Drive straight away, so one that is removed again (or
  // abandoned with Cancel) before Save is deleted from Drive instead of being left behind.
  const newUploads = useRef([]);
  const dropUpload = (filename) => {
    newUploads.current = newUploads.current.filter((f) => f !== filename);
    api.delete("/email-templates/attachment", { data: { filename } }).catch(() => {});
  };
  const addAttachments = async (fileList) => {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    setUploadingFiles(true);
    try {
      const added = [];
      for (const file of files) {
        // the same file picked twice must not be stored twice
        if ((form.attachments || []).concat(added).some((a) => a.name === file.name && a.size === file.size)) continue;
        const fd = new FormData();
        fd.append("file", file);
        const res = await api.post("/email-templates/attachment", fd, { headers: { "Content-Type": "multipart/form-data" } });
        if (res.data?.data) { added.push(res.data.data); newUploads.current.push(res.data.data.filename); }
      }
      setForm((prev) => ({ ...prev, attachments: [...(prev.attachments || []), ...added] }));
    } catch (err) {
      Swal.fire("Error", err?.response?.data?.message || "Failed to upload file", "error");
    } finally {
      setUploadingFiles(false);
    }
  };
  const removeAttachment = (filename) => {
    if (newUploads.current.includes(filename)) dropUpload(filename);
    setForm((prev) => ({ ...prev, attachments: (prev.attachments || []).filter((a) => a.filename !== filename) }));
  };

  const handleSave = async () => {
    if (!form.emailAccountGuid) {
      Swal.fire("Email Account required", "Pick which email account this template sends from.", "warning");
      return;
    }
    if (htmlIsEmpty(form.emailBody)) {
      Swal.fire("Body required", "Write the email body first.", "warning");
      return;
    }
    setSaving(true);
    try {
      const payload = { ...form, companyGuids: form.companyGuids, companyGuid: form.companyGuids[0] || null };
      if (form.guid) {
        await api.put(`/email-templates/${form.guid}`, payload);
      } else {
        await api.post("/email-templates", payload);
      }
      newUploads.current = [];
      Swal.fire({ toast: true, position: "top-end", icon: "success", title: "Saved", timer: 1500, showConfirmButton: false });
      router.push("/emailTemplates");
    } catch (err) {
      Swal.fire("Error", err?.response?.data?.message || "Failed to save template", "error");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (tpl) => {
    const confirm = await Swal.fire({
      title: `Delete "${tpl.templateName}"?`,
      text: "This cannot be undone.",
      icon: "warning",
      showCancelButton: true,
      confirmButtonText: "Delete",
    });
    if (!confirm.isConfirmed) return;
    try {
      await api.delete(`/email-templates/${tpl.guid}`);
      await load();
    } catch (err) {
      Swal.fire("Error", err?.response?.data?.message || "Failed to delete", "error");
    }
  };

  const purposeLabel = (key) => purposes.find((p) => p.purposeKey === key)?.label || key;

  const SAMPLE_DATA = {
    USER_NAME: "Himanshi",
    USERNAME: "Himanshi",
    SENDER_NAME: "Himanshi",
    FROM_EMAIL: "sales@yourcompany.com",
    SENDER_EMAIL: "sales@yourcompany.com",
    CUSTOMER_NAME: "Ministry of Finance",
    CONSIGNEE_NAME: "Ministry of Finance",
    ORDER_ID: "GEMC-511687780612696",
    ORDER_NO: "GEMC-511687780612696",
    ORDER_DATE: "12/09/2026",
    PURCHASE_DATE: "12/09/2026",
    INVOICE_NUMBER: "INV/25-26/0142",
    INVOICE_NO: "INV/25-26/0142",
    INVOICE_DATE: "14/09/2026",
    DISPATCH_DATE: "15/09/2026",
    PRODUCT_NAME: "HP 4104dw",
    QUANTITY: "2",
    AMOUNT: "45,000.00",
    COURIER_PARTNER: "Delhivery",
    TRACKING_ID: "DL123456789",
    COMPANY_NAME: "A Plus Digital Solutions",
  };
  const renderPreview = (text) =>
    Object.entries(SAMPLE_DATA).reduce((acc, [k, v]) => acc.split(`{{${k}}}`).join(v), text || "");

  if (formFor) {
    if (formMissing) {
      return (
        <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center">
          <p className="text-slate-500 mb-4">This email template was not found.</p>
          <button onClick={() => router.push("/emailTemplates")} className="px-5 py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-bold">Back to templates</button>
        </div>
      );
    }
    if (loading || !formReady) {
      return <div className="flex justify-center py-16"><Loader2 className="animate-spin text-indigo-600" size={28} /></div>;
    }
    return (
        <div className="w-full">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm">
            <div className="sticky top-0 z-20 bg-white rounded-t-2xl flex items-center justify-between gap-3 px-5 py-3 border-b border-slate-200">
              <div className="flex items-center gap-3 min-w-0">
                <button onClick={() => router.push("/emailTemplates")} className="flex items-center gap-1.5 text-sm font-semibold text-slate-500 hover:text-slate-900">
                  <ArrowLeft size={16} /> Back
                </button>
                <h3 className="text-lg font-black text-slate-800 flex items-center gap-2 truncate">
                  <FileText size={18} className="text-indigo-600" /> {form.guid ? "Edit" : "New"} Email Template
                </h3>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setPreview((p) => !p)}
                  className="flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-indigo-600 border border-slate-200 hover:border-indigo-300 px-3 py-1.5 rounded-lg transition"
                >
                  {preview ? <EyeOff size={13} /> : <Eye size={13} />} {preview ? "Edit" : "Preview"}
                </button>
              </div>
            </div>

            <div className={preview ? "p-5 space-y-4 max-w-4xl" : "p-5 grid grid-cols-1 xl:grid-cols-[340px_minmax(0,1fr)] gap-6 items-start"}>
              {!preview && (
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-2.5 xl:sticky xl:top-20">
                  <p className="text-[10px] font-bold text-slate-500 uppercase tracking-wide">
                    Click to insert into Subject/Body at your cursor — auto-filled from the order when sent
                  </p>
                  <label className="flex items-center gap-1.5 text-[11px] font-bold text-slate-600 cursor-pointer select-none">
                    <input type="checkbox" checked={boldVars} onChange={(e) => setBoldVars(e.target.checked)} />
                    Insert variables in <b>bold</b>
                  </label>
                  <input
                    value={varSearch}
                    onChange={(e) => setVarSearch(e.target.value)}
                    placeholder="Search variable (e.g. invoice, order date)..."
                    className="w-full bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs outline-none focus:ring-2 focus:ring-indigo-100"
                  />
                  <div className="space-y-1.5 max-h-52 xl:max-h-[55vh] overflow-y-auto pr-1">
                    {VARIABLE_GROUPS.map((g) => {
                      const q = varSearch.trim().toLowerCase();
                      const vars = q ? g.vars.filter((v) => `${v.label} ${v.name}`.toLowerCase().includes(q)) : g.vars;
                      if (vars.length === 0) return null;
                      const open = q ? true : openGroups.has(g.title);
                      return (
                        <div key={g.title} className="bg-white border border-slate-200 rounded-lg">
                          <button
                            type="button"
                            onClick={() => setOpenGroups((prev) => { const n = new Set(prev); n.has(g.title) ? n.delete(g.title) : n.add(g.title); return n; })}
                            className="w-full flex items-center justify-between px-2.5 py-1.5 text-[11px] font-black text-slate-600 uppercase tracking-wide"
                          >
                            <span>{g.title} <span className="text-slate-400 font-bold">({vars.length})</span></span>
                            <span className="text-slate-400">{open ? "−" : "+"}</span>
                          </button>
                          {open && (
                            <div className="flex flex-wrap gap-1.5 px-2.5 pb-2">
                              {vars.map((v) => (
                                <button
                                  key={v.name}
                                  type="button"
                                  title={`{{${v.name}}}`}
                                  onMouseDown={(e) => e.preventDefault()}
                                  onClick={() => insertVariable(v.name)}
                                  className="text-[11px] font-bold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 px-2 py-1 rounded-lg transition-colors"
                                >
                                  {v.label}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                  <div className="flex items-center gap-2 pt-1 border-t border-slate-200">
                    <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wide shrink-0">New variable</span>
                    <input
                      value={customVarName}
                      onChange={(e) => setCustomVarName(e.target.value)}
                      onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); insertCustomVariable(); } }}
                      placeholder="e.g. Alternate Contact"
                      className="flex-1 bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs outline-none focus:ring-2 focus:ring-indigo-100"
                    />
                    <button
                      type="button"
                      onClick={insertCustomVariable}
                      disabled={!customVarName.trim()}
                      className="shrink-0 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 px-3 py-1.5 rounded-lg transition"
                    >
                      Insert
                    </button>
                  </div>
                  <p className="text-[10px] text-slate-400">
                    Not on the list above and not sent by the feature automatically — whoever sends this template gets asked to fill it in by hand.
                  </p>
                </div>
              )}

              <div className="space-y-4 min-w-0">
              <div>
                <label className="block text-xs font-bold text-slate-500 uppercase tracking-wide mb-1">Template Name</label>
                <input
                  value={form.templateName}
                  onChange={(e) => handleField("templateName", e.target.value)}
                  placeholder="e.g. Dispatch Confirmation"
                  className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-indigo-100"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-500 uppercase tracking-wide mb-1">Purpose</label>
                  <select
                    value={form.purpose}
                    onChange={(e) => handleField("purpose", e.target.value)}
                    className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-indigo-100"
                  >
                    {purposes.filter((p) => p.isActive).map((p) => (
                      <option key={p.purposeKey} value={p.purposeKey}>{p.label}</option>
                    ))}
                  </select>
                </div>
                <div className="col-span-2">
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="block text-xs font-bold text-slate-500 uppercase tracking-wide">Companies</label>
                    {companies.length > 0 && (
                      <div className="flex items-center gap-3 text-[11px] font-semibold">
                        <button type="button" onClick={() => handleField("companyGuids", companies.map((c) => c.guid))} className="text-indigo-600 hover:underline">Select all</button>
                        <button type="button" onClick={() => handleField("companyGuids", [])} className="text-slate-500 hover:underline">Clear</button>
                      </div>
                    )}
                  </div>

                  {/* All companies is its own choice: nothing ticked below = every company */}
                  <button
                    type="button"
                    onClick={() => handleField("companyGuids", [])}
                    className={`w-full flex items-center gap-2 text-left rounded-xl border px-3 py-2 text-sm font-semibold transition-colors ${form.companyGuids.length === 0 ? "bg-indigo-50 border-indigo-300 text-indigo-700" : "bg-white border-slate-200 text-slate-600 hover:bg-slate-50"}`}
                  >
                    <span className={`w-4 h-4 rounded border flex items-center justify-center text-[10px] ${form.companyGuids.length === 0 ? "bg-indigo-600 border-indigo-600 text-white" : "border-slate-300"}`}>{form.companyGuids.length === 0 ? "✓" : ""}</span>
                    All companies
                    <span className="ml-auto text-[11px] font-normal text-slate-400">shown in every company</span>
                  </button>

                  {companies.length > 6 && (
                    <input
                      value={companySearch}
                      onChange={(e) => setCompanySearch(e.target.value)}
                      placeholder="Search companies…"
                      className="w-full mt-2 bg-white border border-slate-200 rounded-xl px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-indigo-100"
                    />
                  )}
                  <div className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-60 overflow-y-auto pr-1">
                    {companies.filter((c) => c.name.toLowerCase().includes(companySearch.trim().toLowerCase())).map((c) => {
                      const on = form.companyGuids.includes(c.guid);
                      return (
                        <label key={c.guid} className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-sm cursor-pointer transition-colors ${on ? "bg-indigo-50 border-indigo-300 text-indigo-700 font-semibold" : "bg-white border-slate-200 text-slate-600 hover:bg-slate-50"}`}>
                          <input
                            type="checkbox"
                            checked={on}
                            onChange={(e) => handleField("companyGuids", e.target.checked ? [...form.companyGuids, c.guid] : form.companyGuids.filter((g) => g !== c.guid))}
                            className="accent-indigo-600 shrink-0"
                          />
                          <span className="truncate" title={c.name}>{c.name}</span>
                        </label>
                      );
                    })}
                  </div>
                  <p className="text-[11px] text-slate-400 mt-1.5">
                    {form.companyGuids.length === 0 ? "Shown in every company." : `Shown only in the ${form.companyGuids.length} selected compan${form.companyGuids.length === 1 ? "y" : "ies"}.`}
                  </p>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-500 uppercase tracking-wide mb-1">Email Account</label>
                <select
                  value={form.emailAccountGuid}
                  onChange={(e) => handleField("emailAccountGuid", e.target.value)}
                  className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-indigo-100"
                >
                  <option value="" disabled>
                    {accounts.filter((a) => a.isActive).length === 0 ? "No email accounts available" : "Select an email account…"}
                  </option>
                  {accounts.filter((a) => a.isActive).map((a) => (
                    <option key={a.guid} value={a.guid}>{a.accountName} ({a.fromEmail})</option>
                  ))}
                </select>
                {accounts.filter((a) => a.isActive).length === 0 && (
                  <p className="text-xs font-semibold text-amber-700 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2 mt-1.5">
                    No active email accounts yet — add one under Settings &gt; Email Accounts first.
                  </p>
                )}
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-500 uppercase tracking-wide mb-1">Email Subject</label>
                {preview ? (
                  <div className="border border-slate-200 rounded-xl px-3 py-2 text-sm bg-slate-50 text-slate-800 min-h-[38px]">
                    {renderPreview(form.emailSubject) || <span className="text-slate-400 italic">No subject set</span>}
                  </div>
                ) : (
                  <input
                    ref={subjectRef}
                    value={form.emailSubject}
                    onChange={(e) => handleField("emailSubject", e.target.value)}
                    onFocus={() => { lastFocus.current = "subject"; }}
                    placeholder="e.g. Your order {{ORDER_ID}} has been dispatched"
                    className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-indigo-100"
                  />
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-500 uppercase tracking-wide mb-1">CC <span className="normal-case font-medium text-slate-400">(optional)</span></label>
                  <input
                    value={form.emailCc}
                    onChange={(e) => handleField("emailCc", e.target.value)}
                    placeholder="cc@example.com, another@example.com"
                    className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-indigo-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-500 uppercase tracking-wide mb-1">BCC <span className="normal-case font-medium text-slate-400">(optional)</span></label>
                  <input
                    value={form.emailBcc}
                    onChange={(e) => handleField("emailBcc", e.target.value)}
                    placeholder="bcc@example.com"
                    className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-indigo-100"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-500 uppercase tracking-wide mb-1">Files sent with every mail <span className="normal-case font-medium text-slate-400">(optional)</span></label>
                <div className="bg-white border border-slate-200 rounded-xl p-3">
                  {(form.attachments || []).length > 0 && (
                    <div className="flex flex-wrap gap-2 mb-2">
                      {form.attachments.map((a) => (
                        <span key={a.filename} className="flex items-center gap-1.5 bg-slate-100 text-slate-700 text-xs px-2.5 py-1 rounded-full border border-slate-200">
                          <Paperclip size={11} className="text-slate-400" />
                          <a href={`/uploads/${encodeURIComponent(a.filename)}`} target="_blank" rel="noreferrer" className="hover:text-indigo-600 hover:underline max-w-[220px] truncate" title="Open this file">{a.name}</a>
                          <button type="button" onClick={() => removeAttachment(a.filename)} title="Remove" className="text-red-400 hover:text-red-600"><X size={12} /></button>
                        </span>
                      ))}
                    </div>
                  )}
                  <label className={`inline-flex items-center gap-1.5 text-xs font-bold px-3 py-1.5 rounded-lg border border-dashed border-indigo-300 text-indigo-600 hover:bg-indigo-50 cursor-pointer ${uploadingFiles ? "opacity-60 pointer-events-none" : ""}`}>
                    {uploadingFiles ? <Loader2 size={13} className="animate-spin" /> : <Plus size={13} />}
                    {uploadingFiles ? "Uploading..." : "Add files"}
                    <input type="file" multiple className="hidden" onChange={(e) => { addAttachments(e.target.files); e.target.value = ""; }} />
                  </label>
                  <p className="text-[11px] text-slate-400 mt-2">Added once here, attached automatically to every mail written from this template (they can still be removed while composing). Max 15 MB each. Save the template to keep them.</p>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs font-bold text-slate-500 uppercase tracking-wide">Email Body</label>
                  {!preview && (
                    <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => { lastFocus.current = "body"; insertVariable("COMPANY_LOGO"); }}
                      className="text-[11px] font-bold text-indigo-600 hover:text-indigo-800 bg-indigo-50 hover:bg-indigo-100 px-2.5 py-1 rounded-lg"
                      title="Puts {{COMPANY_LOGO}} where the cursor is — the logo from Company Master is embedded when the mail is sent"
                    >
                      + Insert company logo
                    </button>
                    </div>
                  )}
                </div>
                {preview ? (
                  <div className="border border-slate-200 rounded-xl px-3 py-3 bg-slate-50 min-h-[220px]">
                    {!htmlIsEmpty(form.emailBody)
                      ? <EmailHtmlPreview html={renderPreview(form.emailBody)} logoSrc={logoSrc} />
                      : <span className="text-slate-400 italic text-sm">No body set</span>}
                  </div>
                ) : (
                  <RichTextEditor
                    value={form.emailBody}
                    onChange={(html) => handleField("emailBody", html)}
                    apiRef={editorApi}
                    onFocus={() => { lastFocus.current = "body"; }}
                    placeholder="Write the mail. Use the toolbar for bold, italic, lists, links, images, emoji. Pick variables from the left panel."
                    minHeight={360}
                  />
                )}
              </div>


              <label className="flex items-center gap-2 text-sm font-semibold text-slate-600 cursor-pointer">
                <input type="checkbox" checked={form.isActive} onChange={(e) => handleField("isActive", e.target.checked)} />
                Active
              </label>
              </div>
            </div>

            <div className="sticky bottom-0 z-20 bg-white/95 backdrop-blur rounded-b-2xl p-4 border-t border-slate-200 flex justify-end gap-2">
              <button onClick={() => { [...newUploads.current].forEach(dropUpload); router.push("/emailTemplates"); }} className="px-5 py-2.5 rounded-xl text-sm font-bold text-slate-600 border border-slate-200 hover:bg-slate-50">Cancel</button>
              <button
                onClick={handleSave}
                disabled={saving || !form.emailAccountGuid}
                title={!form.emailAccountGuid ? "Pick an Email Account first" : undefined}
                className="bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 disabled:opacity-50 text-white px-6 py-2.5 rounded-xl font-bold flex items-center gap-2 shadow-md transition-all"
              >
                {saving ? <Loader2 className="animate-spin" size={18} /> : <Save size={18} />}
                {saving ? "Saving..." : "Save Template"}
              </button>
            </div>
          </div>
        </div>
    );
  }

  return (
    <div className="rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden">
      <style>{`@keyframes tplRise{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}@keyframes tplFade{from{opacity:0}to{opacity:1}}@keyframes tplPop{from{opacity:0;transform:translateY(20px) scale(.98)}to{opacity:1;transform:none}}`}</style>
      <div className="flex flex-wrap items-center gap-3 px-5 py-4 border-b border-slate-200">
        <div className="flex items-center gap-3 min-w-0">
          <span className="grid h-10 w-10 place-items-center rounded-xl bg-indigo-600 text-white shrink-0"><FileText size={18} /></span>
          <div className="min-w-0">
            <h2 className="text-lg font-bold text-slate-900 leading-tight">Email templates</h2>
            <p className="text-xs text-slate-500">Subject and body per company and purpose, with {"{{PLACEHOLDER}}"} values filled in when a mail is sent.</p>
          </div>
        </div>
        <div className="flex-1" />
        <button
          onClick={() => setShowPurposes(true)}
          className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-50"
        >
          <Tags size={15} /> Manage purposes
        </button>
        <button
          onClick={openNew}
          className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700 active:scale-[.98]"
        >
          <Plus size={16} /> New template
        </button>
      </div>

      <div className="p-5 bg-slate-50/60">
        {loading ? (
          <div className="space-y-2">
            {[0, 1, 2, 3].map((i) => <div key={i} className="h-16 animate-pulse rounded-xl border border-slate-200 bg-white" />)}
          </div>
        ) : templates.length === 0 ? (
          <div className="grid place-items-center py-16 text-center">
            <div>
              <FileText size={34} className="mx-auto mb-3 text-slate-300" />
              <p className="text-sm font-semibold text-slate-700">No templates yet</p>
              <p className="mt-1 text-xs text-slate-400 max-w-sm">Features that send email will build their own subject and body until a template is set here.</p>
            </div>
          </div>
        ) : (
          <div className="space-y-2">
            {templates.map((tpl, i) => (
              <div
                key={tpl.guid}
                onClick={() => openEdit(tpl)}
                style={{ animation: "tplRise .35s ease both", animationDelay: `${Math.min(i, 12) * 35}ms` }}
                className="group flex cursor-pointer items-center gap-4 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm transition hover:border-indigo-300 hover:shadow-md"
              >
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-indigo-50 text-indigo-600"><FileText size={18} /></span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="truncate text-sm font-semibold text-slate-900">{tpl.templateName}</p>
                    <span className="rounded-md bg-indigo-50 px-1.5 py-0.5 text-[11px] font-medium text-indigo-700">{purposeLabel(tpl.purpose)}</span>
                    <span className={"inline-flex items-center gap-1.5 rounded-md px-1.5 py-0.5 text-[11px] font-medium " + (tpl.isActive ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500")}>
                      <span className={"h-1.5 w-1.5 rounded-full " + (tpl.isActive ? "bg-emerald-500" : "bg-slate-400")} />
                      {tpl.isActive ? "Active" : "Inactive"}
                    </span>
                  </div>
                  <p className="mt-0.5 truncate text-xs text-slate-500" title={tpl.emailSubject}>{tpl.emailSubject || "(no subject)"}</p>
                  <p className="mt-0.5 truncate text-[11px] text-slate-400">{tpl.companyNames?.length ? tpl.companyNames.join(", ") : "All companies"}</p>
                </div>
                <div className="flex shrink-0 items-center gap-1" onClick={(e) => e.stopPropagation()}>
                  <button onClick={() => openEdit(tpl)} className="inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-medium text-slate-600 transition hover:bg-slate-100 hover:text-indigo-700" title="Edit">
                    <Pencil size={13} /> Edit
                  </button>
                  {canDelete && (
                    <button onClick={() => handleDelete(tpl)} className="rounded-md p-1.5 text-slate-400 transition hover:bg-rose-50 hover:text-rose-600" title="Delete">
                      <Trash2 size={14} />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {showPurposes && (
        <ManagePurposesModal purposes={purposes} onClose={() => setShowPurposes(false)} onChanged={load} />
      )}
    </div>
  );
}

function ManagePurposesModal({ purposes, onClose, onChanged }) {
  const [label, setLabel] = useState("");
  const [saving, setSaving] = useState(false);

  const handleAdd = async () => {
    if (!label.trim()) return;
    setSaving(true);
    try {
      await api.post("/email-purposes", { purposeKey: label.trim(), label: label.trim() });
      setLabel("");
      await onChanged();
    } catch (err) {
      Swal.fire("Error", err?.response?.data?.message || "Failed to add purpose", "error");
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async (p) => {
    try {
      await api.put(`/email-purposes/${p.guid}`, { label: p.label, isActive: !p.isActive });
      await onChanged();
    } catch (err) {
      Swal.fire("Error", err?.response?.data?.message || "Failed to update purpose", "error");
    }
  };

  const handleDelete = async (p) => {
    const confirm = await Swal.fire({
      title: `Delete "${p.label}"?`,
      text: "This cannot be undone.",
      icon: "warning",
      showCancelButton: true,
      confirmButtonText: "Delete",
    });
    if (!confirm.isConfirmed) return;
    try {
      await api.delete(`/email-purposes/${p.guid}`);
      await onChanged();
    } catch (err) {
      Swal.fire("Error", err?.response?.data?.message || "Failed to delete purpose", "error");
    }
  };

  return (
    <div className="fixed inset-0 z-[110] flex items-center justify-center bg-slate-900/50 backdrop-blur-[2px] p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md overflow-hidden max-h-[85vh] flex flex-col">
        <div className="flex items-center justify-between p-4 border-b border-slate-200 shrink-0">
          <h3 className="text-lg font-black text-slate-800 flex items-center gap-2">
            <Tags size={18} className="text-indigo-600" /> Manage Purposes
          </h3>
          <button onClick={onClose} className="p-1.5 hover:bg-slate-100 rounded-lg text-slate-500">
            <X size={18} />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-3">
          <div className="flex gap-2">
            <input
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="e.g. Installation, Returns, OTP"
              className="flex-1 bg-white border border-slate-200 rounded-xl px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-indigo-100"
            />
            <button
              onClick={handleAdd}
              disabled={saving || !label.trim()}
              className="bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white px-4 py-2 rounded-xl font-bold text-sm flex items-center gap-1.5"
            >
              {saving ? <Loader2 className="animate-spin" size={14} /> : <Plus size={14} />} Add
            </button>
          </div>

          <div className="space-y-1.5 max-h-64 overflow-y-auto">
            {purposes.map((p) => (
              <div key={p.guid} className="flex items-center justify-between px-3 py-2 rounded-xl border border-slate-100 bg-slate-50">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-bold text-slate-700">{p.label}</span>
                  {p.isSystem && (
                    <span className="flex items-center gap-1 text-[10px] font-bold text-slate-400 bg-white border border-slate-200 rounded-full px-1.5 py-0.5">
                      <Lock size={9} /> system
                    </span>
                  )}
                  {!p.isActive && (
                    <span className="text-[10px] font-bold text-slate-400 bg-slate-100 rounded-full px-1.5 py-0.5">inactive</span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  {!p.isSystem && (
                    <button onClick={() => toggleActive(p)} className="text-xs font-bold text-indigo-600 hover:text-indigo-800">
                      {p.isActive ? "Deactivate" : "Activate"}
                    </button>
                  )}
                  {!p.isSystem && (
                    <button onClick={() => handleDelete(p)} className="text-rose-500 hover:text-rose-700">
                      <Trash2 size={14} />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
