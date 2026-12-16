"use client";
import React, { useEffect, useState, useRef, useMemo } from "react";
import api from "@/lib/client/apiClient";
import { FileText, Loader2, Trash2, X, ListOrdered, Pencil, Ban, Plus, Save, PackagePlus, Search, ArrowUpDown, Columns3, ChevronLeft, ChevronRight, UploadCloud, FileDown, FileSpreadsheet, Tags } from "lucide-react";
import Swal from "sweetalert2";
import { contractsService } from "@/lib/services/contractsService";
import { printerService } from "@/lib/services/api";
import { useCompany } from "@/lib/client/CompanyContext";
import { useAppData } from "@/lib/client/AppDataContext";
import AddProductWizard from "./AddProductWizard";
import { linkProductsForDraft } from "./linkProductsForDraft";
import { promptDeleteRemarks } from "@/lib/client/promptRemarks";
import { resolveDisplayStatus, statusChipClass } from "@/components/orderTracking/helpers";
import FilterChips from "@/components/common/FilterChips";
import EmptyState from "@/components/common/EmptyState";
import { SkeletonRows } from "@/components/common/Skeleton";
import { usePersistedColumns } from "@/lib/client/usePersistedColumns";
import Pagination from "@/components/common/Pagination";

const parseProducts = (val) => {
  if (!val) return [];
  if (Array.isArray(val)) return val;
  try {
    const parsed = JSON.parse(val);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

const toNum = (v) => {
  const n = Number(v);
  return Number.isNaN(n) ? 0 : n;
};

const EMPTY_PRODUCT = {
  productName: "", brand: "", model: "", categoryQuadrant: "", hsnCode: "", quantity: "", unitPrice: "", totalValue: "",
};

const EDIT_FIELDS = [
  { key: "bidNumber", label: "Bid Number" },
  { key: "contractNumber", label: "Contract Number" },
  { key: "generatedDate", label: "Generated Date", type: "date" },
  { key: "buyerContact", label: "Buyer Contact Number" },
  { key: "buyerEmail", label: "Buyer Email ID" },
  { key: "paymentAuthorityEmail", label: "Payment Authority Email ID" },
  { key: "buyerGstin", label: "Buyer GSTIN" },
  { key: "buyerAddress", label: "Buyer Address" },
  { key: "ministry", label: "Ministry" },
  { key: "department", label: "Department" },
  { key: "organisation", label: "Organisation Name" },
  { key: "officeZone", label: "Office Zone" },
  { key: "sellerCompany", label: "Seller Company Name" },
  { key: "sellerContact", label: "Seller Contact Number" },
  { key: "sellerGstin", label: "Seller GSTIN" },
  { key: "consigneeDesignation", label: "Consignee Designation" },
  { key: "consigneeEmail", label: "Consignee Email ID" },
  { key: "consigneeContact", label: "Consignee Contact" },
  { key: "consigneeAddress", label: "Consignee Address" },
  { key: "deliveryStartAfter", label: "Delivery Start After", type: "date" },
  { key: "deliveryCompletedBy", label: "Delivery To Be Completed By", type: "date" },
];

// MySQL DATE columns come back from the API as a full ISO datetime string
// (e.g. "2026-06-23T18:30:00.000Z") — <input type="date"> needs "yyyy-MM-dd",
// so trim it down for both the input's display and what gets saved back.
const toDateInputValue = (val) => {
  if (!val) return "";
  return String(val).slice(0, 10);
};

function EditContractModal({ contract, onClose, onSaved }) {
  const [form, setForm] = useState(() => {
    const initial = {};
    EDIT_FIELDS.forEach((f) => {
      const raw = contract[f.key] || "";
      initial[f.key] = f.type === "date" ? toDateInputValue(raw) : raw;
    });
    return initial;
  });
  const [products, setProducts] = useState(() => parseProducts(contract.products).map((p) => ({ ...EMPTY_PRODUCT, ...p })));
  const [saving, setSaving] = useState(false);

  const handleFieldChange = (key, value) => setForm((prev) => ({ ...prev, [key]: value }));
  const handleProductChange = (idx, key, value) => setProducts((prev) => prev.map((p, i) => (i === idx ? { ...p, [key]: value } : p)));
  const addProductRow = () => setProducts((prev) => [...prev, { ...EMPTY_PRODUCT }]);
  const removeProductRow = (idx) => setProducts((prev) => prev.filter((_, i) => i !== idx));
  const totalOrderValue = products.reduce((sum, p) => sum + toNum(p.totalValue), 0);

  const handleSave = async () => {
    if (!form.contractNumber?.trim()) {
      Swal.fire("Contract Number required", "Please enter a Contract Number.", "warning");
      return;
    }
    setSaving(true);
    try {
      await contractsService.updateContract(contract.guid, { ...form, products: JSON.stringify(products) });
      Swal.fire("Saved", "Contract updated successfully.", "success");
      onSaved();
      onClose();
    } catch (error) {
      console.error("Update contract failed:", error);
      Swal.fire("Error", error?.response?.data?.message || "Failed to update contract", "error");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-6xl overflow-hidden max-h-[90vh] flex flex-col">
        <div className="flex items-center justify-between p-4 border-b border-slate-200 shrink-0">
          <h3 className="text-lg font-black text-slate-800 flex items-center gap-2">
            <Pencil size={18} className="text-indigo-600" /> Edit Contract
          </h3>
          <button onClick={onClose} className="p-1.5 hover:bg-slate-100 rounded-lg text-slate-500">
            <X size={18} />
          </button>
        </div>

        <div className="p-5 overflow-y-auto">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-6">
            {EDIT_FIELDS.map((f) => (
              <div key={f.key}>
                <label className="block text-xs font-bold text-slate-500 uppercase tracking-wide mb-1">{f.label}</label>
                <input
                  type={f.type || "text"}
                  value={form[f.key] || ""}
                  onChange={(e) => handleFieldChange(f.key, e.target.value)}
                  className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-indigo-100"
                />
              </div>
            ))}
          </div>

          <div>
            <div className="flex items-center justify-between mb-2">
              <label className="text-xs font-bold text-slate-500 uppercase tracking-wide">Products</label>
              <button onClick={addProductRow} className="text-xs font-bold text-indigo-600 hover:text-indigo-800 flex items-center gap-1 bg-indigo-50 hover:bg-indigo-100 px-3 py-1.5 rounded-lg transition-colors">
                <Plus size={14} /> Add Row
              </button>
            </div>
            <div className="overflow-x-auto rounded-xl border border-slate-200">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="bg-slate-100 border-b border-slate-200">
                    <th className="p-2 text-xs font-black text-slate-500 uppercase min-w-[200px]">Product Name</th>
                    <th className="p-2 text-xs font-black text-slate-500 uppercase min-w-[100px]">Brand</th>
                    <th className="p-2 text-xs font-black text-slate-500 uppercase min-w-[160px]">Model</th>
                    <th className="p-2 text-xs font-black text-slate-500 uppercase min-w-[160px]">Category &amp; Quadrant</th>
                    <th className="p-2 text-xs font-black text-slate-500 uppercase min-w-[120px]">HSN Code</th>
                    <th className="p-2 text-xs font-black text-slate-500 uppercase min-w-[90px]">Qty</th>
                    <th className="p-2 text-xs font-black text-slate-500 uppercase min-w-[100px]">Unit Price</th>
                    <th className="p-2 text-xs font-black text-slate-500 uppercase min-w-[100px]">Total Value</th>
                    <th className="p-2"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {products.length === 0 ? (
                    <tr><td colSpan={9} className="p-4 text-center text-slate-400">No products</td></tr>
                  ) : (
                    products.map((p, idx) => (
                      <tr key={idx}>
                        {["productName", "brand", "model", "categoryQuadrant", "hsnCode"].map((key) => (
                          <td key={key} className="p-1.5">
                            <input value={p[key] || ""} onChange={(e) => handleProductChange(idx, key, e.target.value)}
                              className="w-full bg-white border border-slate-200 rounded-lg px-2 py-1.5 text-sm outline-none focus:ring-2 focus:ring-indigo-100" />
                          </td>
                        ))}
                        {["quantity", "unitPrice", "totalValue"].map((key) => (
                          <td key={key} className="p-1.5">
                            <input type="number" value={p[key] ?? ""} onChange={(e) => handleProductChange(idx, key, e.target.value)}
                              className="w-full bg-white border border-slate-200 rounded-lg px-2 py-1.5 text-sm outline-none focus:ring-2 focus:ring-indigo-100" />
                          </td>
                        ))}
                        <td className="p-1.5 text-center">
                          <button onClick={() => removeProductRow(idx)} className="p-1.5 text-rose-500 hover:text-white hover:bg-rose-500 rounded-lg transition-colors">
                            <Trash2 size={15} />
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
                {products.length > 0 && (
                  <tfoot>
                    <tr className="bg-emerald-50 border-t-2 border-emerald-100">
                      <td colSpan={7} className="p-2 text-right font-black text-slate-600 text-xs uppercase">Total Order Value</td>
                      <td className="p-2 font-black text-emerald-700">₹{totalOrderValue.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                      <td></td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </div>
        </div>

        <div className="p-4 border-t border-slate-200 flex justify-end shrink-0">
          <button
            onClick={handleSave}
            disabled={saving}
            className="bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 disabled:opacity-50 text-white px-6 py-2.5 rounded-xl font-bold flex items-center gap-2 shadow-md transition-all"
          >
            {saving ? <Loader2 className="animate-spin" size={18} /> : <Save size={18} />}
            {saving ? "Saving..." : "Save Changes"}
          </button>
        </div>
      </div>
    </div>
  );
}

// Sr No, Actions, Bid Number and Contract Number are always shown; everything
// else is toggleable via the "Columns" picker. Order here drives both the
// header and each row's cells.
const TOGGLABLE_COLUMNS = [
  { key: "status", label: "Status" },
  { key: "generatedDate", label: "Generated Date" },
  { key: "buyerContact", label: "Buyer Contact" },
  { key: "products", label: "Products" },
  { key: "buyerEmail", label: "Buyer Email" },
  { key: "paymentAuthorityEmail", label: "Payment Authority Email" },
  { key: "buyerGstin", label: "Buyer GSTIN" },
  { key: "buyerAddress", label: "Buyer Address" },
  { key: "deliveryStartAfter", label: "Delivery Start After" },
  { key: "deliveryCompletedBy", label: "Delivery To Be Completed By" },
  { key: "ministry", label: "Ministry" },
  { key: "department", label: "Department" },
  { key: "organisation", label: "Organisation" },
  { key: "officeZone", label: "Office Zone" },
  { key: "sellerCompany", label: "Seller Company" },
  { key: "sellerContact", label: "Seller Contact" },
  { key: "sellerGstin", label: "Seller GSTIN" },
  { key: "consigneeDesignation", label: "Consignee Designation" },
  { key: "consigneeEmail", label: "Consignee Email" },
  { key: "consigneeContact", label: "Consignee Contact" },
  { key: "consigneeAddress", label: "Consignee Address" },
  { key: "createdAt", label: "Created Date" },
  { key: "createdBy", label: "Created By" },
  { key: "modifiedAt", label: "Modified Date" },
  { key: "modifiedBy", label: "Modified By" },
];

const CANCEL_COLUMNS = [
  { key: "cancelReason", label: "Cancel Reason" },
  { key: "cancelRemarks", label: "Cancel Remarks" },
];

function ColumnPicker({ columns, visibleCols, onToggle, onSelectAll, onClearAll }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="shrink-0">
      <button
        onClick={() => setOpen(true)}
        className="flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold bg-white border border-slate-200 text-slate-600 hover:bg-slate-50 transition-colors"
      >
        <Columns3 size={15} />
        Columns ({visibleCols.size})
      </button>
      {open && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4" onClick={() => setOpen(false)}>
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-3xl overflow-hidden max-h-[80vh] flex flex-col" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between p-4 border-b border-slate-200 shrink-0">
              <h3 className="text-lg font-black text-slate-800 flex items-center gap-2">
                <Columns3 size={18} className="text-indigo-600" /> Choose Columns
              </h3>
              <button onClick={() => setOpen(false)} className="p-1.5 hover:bg-slate-100 rounded-lg text-slate-500">
                <X size={18} />
              </button>
            </div>
            <div className="flex items-center gap-3 px-4 py-2.5 border-b border-slate-100 shrink-0 text-xs font-bold">
              <button onClick={onSelectAll} className="text-indigo-600 hover:text-indigo-800">Select All</button>
              <span className="text-slate-300">|</span>
              <button onClick={onClearAll} className="text-rose-500 hover:text-rose-700">Clear All</button>
            </div>
            <div className="p-4 overflow-y-auto grid grid-cols-1 sm:grid-cols-3 gap-1">
              {columns.map((col) => (
                <label key={col.key} className="flex items-center gap-2 px-2 py-1.5 rounded-lg hover:bg-slate-50 text-sm text-slate-600 cursor-pointer">
                  <input type="checkbox" checked={visibleCols.has(col.key)} onChange={() => onToggle(col.key)} className="rounded accent-indigo-600" />
                  {col.label}
                </label>
              ))}
            </div>
            <div className="p-4 border-t border-slate-200 flex justify-end shrink-0">
              <button
                onClick={() => setOpen(false)}
                className="bg-gradient-to-r from-indigo-600 to-purple-600 hover:from-indigo-700 hover:to-purple-700 text-white px-6 py-2.5 rounded-xl font-bold shadow-md transition-all"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function ImportResultsModal({ results, onClose }) {
  const rows = [
    ...results.success.map((r) => ({ ...r, status: "Created", color: "#047857", bg: "#ecfdf5" })),
    ...results.skipped.map((r) => ({ ...r, status: "Skipped", color: "#b45309", bg: "#fffbeb" })),
    ...results.failed.map((r) => ({ ...r, status: "Failed", color: "#be123c", bg: "#fff1f2" })),
  ];
  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4" onClick={onClose}>
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl overflow-hidden max-h-[80vh] flex flex-col" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between p-4 border-b border-slate-200 shrink-0">
          <h3 className="text-lg font-black text-slate-800 flex items-center gap-2">
            <FileSpreadsheet size={18} className="text-indigo-600" /> Import Results
          </h3>
          <button onClick={onClose} className="p-1.5 hover:bg-slate-100 rounded-lg text-slate-500">
            <X size={18} />
          </button>
        </div>
        <div className="px-4 py-3 border-b border-slate-100 flex gap-3 text-xs font-bold shrink-0">
          <span className="text-emerald-700">Created: {results.success.length}</span>
          <span className="text-amber-700">Skipped: {results.skipped.length}</span>
          <span className="text-rose-700">Failed: {results.failed.length}</span>
        </div>
        <div className="flex-1 overflow-y-auto p-4">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200">
                <th className="p-2 font-bold text-slate-500 uppercase">Row</th>
                <th className="p-2 font-bold text-slate-500 uppercase">Contract Number</th>
                <th className="p-2 font-bold text-slate-500 uppercase">Status</th>
                <th className="p-2 font-bold text-slate-500 uppercase">Detail</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((r, i) => (
                <tr key={i}>
                  <td className="p-2 text-slate-500">{r.row}</td>
                  <td className="p-2 font-semibold text-slate-700">{r.contractNumber}</td>
                  <td className="p-2">
                    <span style={{ background: r.bg, color: r.color }} className="px-2 py-0.5 rounded-full font-bold">{r.status}</span>
                  </td>
                  <td className="p-2 text-slate-500">{r.reason || (r.products !== undefined ? `${r.products} product(s)` : "")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="p-4 border-t border-slate-200 flex justify-end shrink-0">
          <button onClick={onClose} className="bg-gradient-to-r from-indigo-600 to-purple-600 hover:from-indigo-700 hover:to-purple-700 text-white px-6 py-2.5 rounded-xl font-bold shadow-md transition-all">
            Done
          </button>
        </div>
      </div>
    </div>
  );
}

const FALLBACK_CANCEL_REASONS = ["Mutual Cancellation", "Buyer not accepting", "Other reason"];
const isOtherReason = (r) => /^other/i.test(String(r || "").trim());

function CancelContractModal({ contract, onClose, onCancelled }) {
  const [reason, setReason] = useState("");
  const [remarks, setRemarks] = useState("");
  const [reasons, setReasons] = useState(FALLBACK_CANCEL_REASONS);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  // the reasons come from the "Contract Cancel Reason" master (Dropdown Masters), where they can be added or changed
  useEffect(() => {
    let alive = true;
    api.get("/dropdown/CONTRACT_CANCEL_REASON").then((r) => {
      const list = (r.data?.data || []).map((o) => o.label).filter(Boolean);
      if (alive && list.length) setReasons(list);
    }).catch(() => {});
    return () => { alive = false; };
  }, []);

  const needsRemarks = isOtherReason(reason);

  const handleConfirm = async () => {
    if (!reason) { setError("Select the reason for cancelling."); return; }
    if (needsRemarks && !remarks.trim()) { setError("You chose Other: please write the reason."); return; }
    setSubmitting(true); setError("");
    try {
      await contractsService.cancelContract(contract.guid, reason, remarks);
      onCancelled();
      onClose();
    } catch (err) {
      console.error("Cancel contract failed:", err);
      setError(err?.response?.data?.message || "Failed to cancel contract");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4" onClick={() => !submitting && onClose()}>
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md overflow-hidden" onClick={(e) => e.stopPropagation()}>
        <div className="bg-gradient-to-r from-rose-600 to-red-500 px-5 py-4 flex items-start justify-between gap-3">
          <div>
            <h3 className="text-lg font-black text-white">Cancel Contract</h3>
            <p className="text-xs text-white/80 mt-0.5">{contract.contractNumber}{contract.organisation ? ` · ${contract.organisation}` : ""}</p>
          </div>
          <button onClick={onClose} disabled={submitting} className="p-1.5 bg-white/10 hover:bg-white/20 rounded-lg transition-colors"><X size={16} className="text-white" /></button>
        </div>

        <div className="p-5 space-y-4">
          <p className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs font-semibold text-amber-800">The contract moves to Cancelled Contracts, and the draft order made from it (if any) is cancelled too.</p>
          <div>
            <label className="block text-xs font-black uppercase tracking-wide text-slate-500 mb-1.5">Reason <span className="text-rose-500">*</span></label>
            <select value={reason} onChange={(e) => { setReason(e.target.value); setError(""); }} className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2.5 text-sm outline-none focus:border-rose-400 focus:ring-4 focus:ring-rose-100">
              <option value="">-- Select reason --</option>
              {reasons.map((r) => <option key={r} value={r}>{r}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-xs font-black uppercase tracking-wide text-slate-500 mb-1.5">{needsRemarks ? <>Write the reason <span className="text-rose-500">*</span></> : "Remarks (optional)"}</label>
            <textarea value={remarks} onChange={(e) => { setRemarks(e.target.value); setError(""); }} rows={3}
              placeholder={needsRemarks ? "Why is the contract being cancelled?" : "Anything to note about this cancellation"}
              className={`w-full bg-white border rounded-xl px-3 py-2 text-sm outline-none focus:ring-4 ${needsRemarks && !remarks.trim() ? "border-rose-300 focus:border-rose-400 focus:ring-rose-100" : "border-slate-200 focus:border-indigo-400 focus:ring-indigo-100"}`} />
          </div>
          {error && <p className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-bold text-rose-700">{error}</p>}
        </div>

        <div className="px-5 py-4 border-t border-slate-100 flex justify-end gap-3">
          <button onClick={onClose} disabled={submitting} className="px-5 py-2.5 rounded-xl font-bold text-sm text-slate-600 hover:bg-slate-100">Keep contract</button>
          <button onClick={handleConfirm} disabled={submitting} className="px-5 py-2.5 rounded-xl font-bold text-sm bg-gradient-to-r from-rose-600 to-red-500 text-white shadow-md hover:from-rose-700 hover:to-red-600 disabled:opacity-50 transition-all flex items-center gap-2">
            {submitting ? <Loader2 size={15} className="animate-spin" /> : null} Confirm cancel
          </button>
        </div>
      </div>
    </div>
  );
}

export default function ContractsList({ statusFilter = "Active", currentUser }) {
  const { activeCompany } = useCompany();
  const { subscribeRealtime, refreshData, orders, dataStatus, loadOrdersData } = useAppData();
  // AppDataContext's `orders` only ever populates once something asks for it
  // (see app/(app)/orderTracking/page.jsx's identical guard) — arriving at
  // Contracts directly, without having visited Order Processing first this
  // session, would otherwise leave `orders` permanently empty here and never
  // hide the button below.
  useEffect(() => {
    if (!dataStatus.orders) loadOrdersData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // An order already exists for this contract the moment ANY order shares
  // its contractNumber as orderid — draft or already confirmed, doesn't
  // matter (app/api/orders/draft/route.js blocks on any match, regardless
  // of status). Building this once per orders-array change instead of
  // re-scanning `orders` inside every row's render.
  const contractNumbersWithOrder = useMemo(
    () => new Set(orders.map((o) => String(o.orderid || "").trim()).filter(Boolean)),
    [orders]
  );
  // Delete is Admin-only by default, delegable via the "Delete Contracts"
  // Manage Roles checkbox (allow_delete_contracts) — see app/api/contracts/route.js.
  const canDelete = currentUser?.role === 'Admin' || !!currentUser?.allow_delete_contracts;
  const [contracts, setContracts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [expandedContractId, setExpandedContractId] = useState(null);
  const [editingContract, setEditingContract] = useState(null);
  const [cancellingContract, setCancellingContract] = useState(null);
  const [searchTerm, setSearchTerm] = useState("");
  const [sortOrder, setSortOrder] = useState("desc"); // by Generated Date
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [visibleCols, setVisibleCols, resetCols] = usePersistedColumns("contracts", TOGGLABLE_COLUMNS.map((c) => c.key), [...TOGGLABLE_COLUMNS, ...CANCEL_COLUMNS].map((c) => c.key));
  const [wizardProduct, setWizardProduct] = useState(null);
  const wizardResolveRef = React.useRef(null);
  const [creatingDraftFor, setCreatingDraftFor] = useState(null);
  const [uploadingPdfFor, setUploadingPdfFor] = useState(null);
  const pdfUploadTargetRef = useRef(null);
  const pdfUploadInputRef = useRef(null);
  const [bulkUploading, setBulkUploading] = useState(false);
  const bulkPdfInputRef = useRef(null);
  const [exporting, setExporting] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importResults, setImportResults] = useState(null);
  const importInputRef = useRef(null);
  const [categoryFilter, setCategoryFilter] = useState("All");
  // More filters of the Saved Contracts list: its Contract Group, whether an order exists, whether the PDF is on file, and a date range
  const [groupFilter, setGroupFilter] = useState("All"); // All | __any__ | __none__ | a group's id
  const [orderFilter, setOrderFilter] = useState("All"); // All | the status the order is at ("No Order Yet" for a contract without one)
  const [pdfFilter, setPdfFilter] = useState("All"); // All | yes | no
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const toggleCol = (key) =>
    setVisibleCols((prev) => {
      const next = new Set(prev);
      next.has(key) ? next.delete(key) : next.add(key);
      return next;
    });
  const selectAllCols = () => setVisibleCols(new Set([...TOGGLABLE_COLUMNS, ...CANCEL_COLUMNS].map((c) => c.key)));
  const clearAllCols = () => setVisibleCols(new Set());

  // `silent` skips the full-table spinner — used for the background poll
  // refresh (every few seconds via subscribeRealtime) so an unchanged list
  // doesn't visibly blank out and "flicker" on its own; the spinner still
  // shows for the real initial load and company switches below, where
  // there's genuinely nothing on screen yet.
  // `loading` already starts true (see useState above), so the mount call
  // doesn't need to set it again — only a later company-switch call does,
  // to blank the table while the new company's contracts load instead of
  // leaving the old company's rows on screen.
  const hasLoadedOnceRef = useRef(false);
  const loadContracts = async (silent = false) => {
    if (!silent && hasLoadedOnceRef.current) setLoading(true);
    hasLoadedOnceRef.current = true;
    try {
      const data = await contractsService.getContracts();
      setContracts(Array.isArray(data) ? data : []);
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    loadContracts();
  }, [activeCompany?.guid]);

  // Real-time sync — rides the single app-wide SSE connection already opened
  // in AppDataContext (see [[realtime-sync]]) instead of opening its own, so
  // this stays in sync with every other user in the same company the same
  // way models/serials/dispatches/returns do everywhere else in the app.
  useEffect(() => {
    return subscribeRealtime("contracts", () => loadContracts(true));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleDelete = async (id) => {
    if (!canDelete) {
      Swal.fire("Access Denied", "You do not have permission to delete contracts.", "error");
      return;
    }
    const remarks = await promptDeleteRemarks({
      title: "Delete contract?",
      text: "This cannot be undone.",
    });
    if (!remarks) return;
    try {
      await contractsService.deleteContract(id, remarks);
      await loadContracts();
    } catch (error) {
      console.error("Delete contract failed:", error);
      Swal.fire("Error", error.response?.data?.message || error.message || "Failed to delete contract", "error");
    }
  };


  // Waits for the user to either finish the AddProductWizard (resolves with
  // the new itemVariantId) or dismiss it without linking (resolves null).
  const promptAddProduct = (product) =>
    new Promise((resolve) => {
      wizardResolveRef.current = resolve;
      setWizardProduct(product);
    });

  const handleWizardLinked = (itemVariantId) => {
    wizardResolveRef.current?.(itemVariantId);
    wizardResolveRef.current = null;
    setWizardProduct(null);
  };

  const handleWizardClose = () => {
    wizardResolveRef.current?.(null);
    wizardResolveRef.current = null;
    setWizardProduct(null);
  };

  // Same "product missing from inventory" check used after Contract Save,
  // but here it's blocking — a draft order can only be created once every
  // product on the contract is actually linked to inventory. If a product
  // was skipped at save time, this is where it gets caught again.
  const handleCreateDraftOrder = async (c) => {
    // Guards against a double-click (or a slow request + a second click)
    // firing this twice — that created two separate Draft orders from the
    // same contract, both with the same orderid, which then merged into one
    // confusing batch showing double the actual quantity.
    if (creatingDraftFor) return;
    setCreatingDraftFor(c.guid);
    try {
      await createDraftOrderForContract(c);
    } finally {
      setCreatingDraftFor(null);
    }
  };

  // Contracts entered directly into the DB (skipping Upload Contract) have
  // no pdfFilename and nothing on Drive to open — this lets someone attach
  // the actual PDF after the fact without needing to recreate the row.
  const openPdfUpload = (c) => {
    pdfUploadTargetRef.current = c;
    pdfUploadInputRef.current?.click();
  };

  const handlePdfFileChosen = async (e) => {
    const file = e.target.files?.[0];
    const contract = pdfUploadTargetRef.current;
    e.target.value = "";
    if (!file || !contract) return;
    setUploadingPdfFor(contract.guid);
    try {
      await contractsService.uploadContractPdf(contract.guid, file);
      await loadContracts(true);
    } catch (err) {
      Swal.fire("Couldn't upload PDF", err.response?.data?.message || err.message, "error");
    } finally {
      setUploadingPdfFor(null);
    }
  };

  // GeM contract numbers carry a long unique numeric order ID (e.g.
  // "GEMC-511687700880541") — real downloaded filenames wrap that same ID
  // in all kinds of formatting a plain exact-match would miss: a trailing
  // date ("GEMC-511687700880541-24062026.pdf"), a "GEM" vs "GEMC" prefix
  // typo, extra dashes/spaces. Concatenating every digit run and checking
  // "does the file's digit string contain the contract's digit string"
  // ignores all of that formatting noise while still being effectively
  // unique — no two contracts share a 12+ digit order ID.
  const digitId = (s) => (String(s || "").match(/\d+/g) || []).join("");

  // Matches each selected PDF to a contract by its embedded numeric ID —
  // the only piece of information a plain multi-file picker gives us to go
  // on. Only contracts missing a real Drive file are eligible targets, same
  // as the single-contract upload button.
  const handleBulkPdfFilesChosen = async (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = "";
    if (files.length === 0) return;

    setBulkUploading(true);
    // Rows accumulate in file-processing order — {label, status, detail}
    // where label is the contract number (or, for an unmatched file, its
    // filename since there's no contract to name it by).
    const rows = [];
    let uploadedCount = 0;
    try {
      for (const file of files) {
        const baseName = file.name.replace(/\.pdf$/i, "").trim();
        const fileDigits = digitId(baseName);
        const match = visibleContracts.find((c) => {
          const cDigits = digitId(c.contractNumber);
          return cDigits.length >= 6 && fileDigits.includes(cDigits);
        });
        if (!match) {
          rows.push({ label: file.name, status: "No match", detail: "", color: "#64748b", bg: "#f1f5f9" });
          continue;
        }
        if (match.hasDrivePdf) {
          rows.push({ label: match.contractNumber, status: "Skipped", detail: "already has a PDF", color: "#b45309", bg: "#fffbeb" });
          continue;
        }
        try {
          await contractsService.uploadContractPdf(match.guid, file);
          rows.push({ label: match.contractNumber, status: "Uploaded", detail: "", color: "#047857", bg: "#ecfdf5" });
          uploadedCount += 1;
        } catch (err) {
          rows.push({ label: match.contractNumber, status: "Failed", detail: err.response?.data?.message || err.message, color: "#be123c", bg: "#fff1f2" });
        }
      }
      await loadContracts(true);
    } finally {
      setBulkUploading(false);
    }

    const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (m) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m]));
    const tableRows = rows
      .map(
        (r) => `<tr>
          <td style="padding:6px 10px;border-bottom:1px solid #f1f5f9;text-align:left;word-break:break-all">${esc(r.label)}</td>
          <td style="padding:6px 10px;border-bottom:1px solid #f1f5f9;text-align:left">
            <span style="background:${r.bg};color:${r.color};padding:2px 8px;border-radius:9999px;font-weight:700;font-size:11px;white-space:nowrap">${esc(r.status)}</span>
          </td>
          <td style="padding:6px 10px;border-bottom:1px solid #f1f5f9;text-align:left;color:#64748b">${esc(r.detail)}</td>
        </tr>`
      )
      .join("");
    Swal.fire({
      title: "Bulk upload finished",
      html: `<div style="text-align:left;font-size:13px;max-height:60vh;overflow-y:auto;border:1px solid #e2e8f0;border-radius:12px">
        <table style="width:100%;border-collapse:collapse">
          <thead>
            <tr style="background:#f8fafc">
              <th style="padding:8px 10px;text-align:left;font-size:11px;text-transform:uppercase;color:#64748b">Contract / File</th>
              <th style="padding:8px 10px;text-align:left;font-size:11px;text-transform:uppercase;color:#64748b">Result</th>
              <th style="padding:8px 10px;text-align:left;font-size:11px;text-transform:uppercase;color:#64748b">Detail</th>
            </tr>
          </thead>
          <tbody>${tableRows}</tbody>
        </table>
      </div>`,
      icon: uploadedCount === rows.length ? "success" : "warning",
      width: 750,
      customClass: { popup: "rounded-2xl" },
    });
  };

  const handleExport = async () => {
    setExporting(true);
    try {
      // exactly what the list shows (its tab and filters), not every contract of the company
      const r = await contractsService.exportContracts(visibleContracts.map((c) => c.guid));
      Swal.fire({
        icon: "success", title: "Excel downloaded",
        html: `<div style="font-size:14px"><b>${r.contracts}</b> contract${r.contracts === 1 ? "" : "s"} in the file.<br>Sheet "Contracts" has <b>${r.rows}</b> rows, one per product (a contract with several products takes several rows).<br>Sheet "Contract list" has one row per contract.</div>`,
        timer: 6000, timerProgressBar: true,
      });
    } catch (error) {
      console.error("Export contracts failed:", error);
      Swal.fire("Error", error?.response?.data?.message || "Failed to export contracts", "error");
    } finally {
      setExporting(false);
    }
  };

  const handleImportFileChosen = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setImporting(true);
    try {
      const data = await contractsService.importContracts(file);
      setImportResults(data.results);
      if (data.results.success.length > 0) await loadContracts(true);
    } catch (error) {
      console.error("Import contracts failed:", error);
      Swal.fire("Error", error?.response?.data?.message || "Failed to import contracts", "error");
    } finally {
      setImporting(false);
    }
  };

  const createDraftOrderForContract = async (c) => {
    const products = parseProducts(c.products);
    if (products.length === 0) {
      Swal.fire("No products", "This contract has no products to create a draft order from.", "warning");
      return;
    }

    // Checks every product against Item Master and asks to add / reuse what is missing (shared with the Contract Workflow).
    const updated = await linkProductsForDraft(products, promptAddProduct);
    if (!updated) return;

    try {
      if (updated.some((p, i) => p.itemVariantId && p.itemVariantId !== products[i]?.itemVariantId)) {
        await contractsService.updateContract(c.guid, { products: JSON.stringify(updated) });
      }
      await printerService.createOrderDraft({ ...c, products: updated, pdfFilename: c.pdfFilename });
      // Order Tracking's Draft tab reads orders from the shared AppDataContext
      // cache, which was last loaded before this draft existed — without this,
      // the new draft is invisible there until some other action happens to
      // reload the orders cache (e.g. a full page reload).
      await refreshData({ includeOrders: true });
      Swal.fire("Draft created", "Order draft created — check the Draft tab in Order Processing.", "success");
    } catch (error) {
      console.error("Create order draft failed:", error);
      Swal.fire("Error", error?.response?.data?.message || "Failed to create order draft", "error");
    }
  };

  const formatDate = (val) => {
    if (!val) return "-";
    const d = new Date(val);
    if (Number.isNaN(d.getTime())) return "-";
    return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
  };

  // Contracts don't carry a single category of their own — each one can
  // bundle products across several GeM "Category & Quadrant" values — so the
  // filter option list and the match below both work off that per-product
  // field instead of a contract-level column.
  const categoryOptions = useMemo(() => {
    const set = new Set();
    contracts.forEach((c) => parseProducts(c.products).forEach((p) => { if (p.categoryQuadrant) set.add(p.categoryQuadrant); }));
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [contracts]);

  const groupOptions = useMemo(() => {
    const m = new Map();
    contracts.forEach((c) => { if (c.groupGuid) m.set(c.groupGuid, c.groupName || "Group"); });
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [contracts]);
  const extraFiltersOn = groupFilter !== "All" || orderFilter !== "All" || pdfFilter !== "All" || !!dateFrom || !!dateTo;
  const clearExtraFilters = () => { setGroupFilter("All"); setOrderFilter("All"); setPdfFilter("All"); setDateFrom(""); setDateTo(""); };
  const clearEveryFilter = () => { clearExtraFilters(); setCategoryFilter("All"); setSearchTerm(""); };

  const showingCancelled = statusFilter === "Cancelled";
  // The status shown in the list for a contract: where its order stands, or "No Order Yet".
  const displayStatusOf = (c) => (c.status === "Cancelled" ? "Cancelled" : c.orderStatus ? resolveDisplayStatus(c.orderStatus) : "No Order Yet");
  // The statuses that actually exist among the contracts of this list, with how many contracts are at each.
  const statusOptions = useMemo(() => {
    const counts = new Map();
    contracts.filter((c) => (showingCancelled ? c.status === "Cancelled" : c.status !== "Cancelled")).forEach((c) => {
      const k = displayStatusOf(c);
      counts.set(k, (counts.get(k) || 0) + 1);
    });
    return [...counts.entries()].sort((a, b) => (a[0] === "No Order Yet" ? -1 : b[0] === "No Order Yet" ? 1 : a[0].localeCompare(b[0])));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contracts, showingCancelled]);
  const visibleContracts = contracts
    .filter((c) => (showingCancelled ? c.status === "Cancelled" : c.status !== "Cancelled"))
    .filter((c) => categoryFilter === "All" || parseProducts(c.products).some((p) => p.categoryQuadrant === categoryFilter))
    .filter((c) => groupFilter === "All" || (groupFilter === "__any__" ? !!c.groupGuid : groupFilter === "__none__" ? !c.groupGuid : c.groupGuid === groupFilter))
    .filter((c) => orderFilter === "All" || displayStatusOf(c) === orderFilter)
    .filter((c) => pdfFilter === "All" || (pdfFilter === "yes" ? !!c.hasDrivePdf : !c.hasDrivePdf))
    .filter((c) => {
      if (!dateFrom && !dateTo) return true;
      const t = new Date(c.generatedDate).getTime();
      if (!t) return false;
      if (dateFrom && t < new Date(`${dateFrom}T00:00:00`).getTime()) return false;
      if (dateTo && t > new Date(`${dateTo}T23:59:59`).getTime()) return false;
      return true;
    })
    .filter((c) => {
      const q = searchTerm.trim().toLowerCase();
      if (!q) return true;
      const matchesText = [c.bidNumber, c.contractNumber, c.buyerContact, c.buyerEmail, c.organisation, c.ministry, c.department, c.sellerCompany, c.buyerGstin, c.sellerGstin]
        .some((field) => String(field || "").toLowerCase().includes(q));
      if (matchesText) return true;
      // GSTINs are often stored with spaces/brackets (e.g. "06ABC... (R)") —
      // compare them with punctuation stripped so a pasted GSTIN still hits.
      const qAlnum = q.replace(/[^a-z0-9]/g, "");
      return qAlnum.length >= 4 && [c.buyerGstin, c.sellerGstin].some((g) => String(g || "").toLowerCase().replace(/[^a-z0-9]/g, "").includes(qAlnum));
    })
    .sort((a, b) => {
      const dateA = new Date(a.generatedDate).getTime() || 0;
      const dateB = new Date(b.generatedDate).getTime() || 0;
      return sortOrder === "asc" ? dateA - dateB : dateB - dateA;
    });

  const totalPages = Math.max(1, Math.ceil(visibleContracts.length / pageSize));
  const paginatedContracts = visibleContracts.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  // Resetting to page 1 when the filter/search/sort/page-size changes is
  // "adjusting state when a prop changes" — React's own guidance is to do
  // that during render rather than in an effect (avoids an extra render
  // pass): https://react.dev/learn/you-might-not-need-an-effect
  const pageResetKey = `${statusFilter}|${searchTerm}|${sortOrder}|${pageSize}|${categoryFilter}|${groupFilter}|${orderFilter}|${pdfFilter}|${dateFrom}|${dateTo}`;
  const [prevPageResetKey, setPrevPageResetKey] = useState(pageResetKey);
  if (pageResetKey !== prevPageResetKey) {
    setPrevPageResetKey(pageResetKey);
    setCurrentPage(1);
  }

  const totalCols =
    4 +
    TOGGLABLE_COLUMNS.filter((c) => visibleCols.has(c.key)).length +
    (showingCancelled ? CANCEL_COLUMNS.filter((c) => visibleCols.has(c.key)).length : 0);

  return (
    <div className="bg-white rounded-3xl shadow-sm border border-slate-200 p-6">
      <input
        ref={pdfUploadInputRef}
        type="file"
        accept="application/pdf"
        className="hidden"
        onChange={handlePdfFileChosen}
      />
      <input
        ref={bulkPdfInputRef}
        type="file"
        accept="application/pdf"
        multiple
        className="hidden"
        onChange={handleBulkPdfFilesChosen}
      />
      <input
        ref={importInputRef}
        type="file"
        accept=".xlsx,.xls"
        className="hidden"
        onChange={handleImportFileChosen}
      />
      <h2 className="text-2xl font-black text-slate-800 flex items-center gap-3 mb-6">
        <FileText className={showingCancelled ? "text-rose-600" : "text-indigo-600"} size={28} />
        {showingCancelled ? "Cancelled Contracts" : "Saved Contracts"} ({visibleContracts.length})
      </h2>

      <div className="flex flex-col sm:flex-row sm:flex-wrap gap-3 mb-4">
        <div className="relative flex-1 min-w-[200px] max-w-sm">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search by Bid No, Contract No, Buyer, GSTIN, Ministry..."
            className="w-full bg-white border border-slate-200 rounded-xl pl-9 pr-3 py-2.5 text-sm outline-none focus:ring-2 focus:ring-indigo-100"
          />
        </div>
        {categoryOptions.length > 0 && (
          <div className="relative shrink-0">
            <Tags size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="bg-white border border-slate-200 rounded-xl pl-9 pr-8 py-2.5 text-sm font-semibold text-slate-600 outline-none focus:ring-2 focus:ring-indigo-100 appearance-none"
              title="Filter by Category & Quadrant"
            >
              <option value="All">All Categories</option>
              {categoryOptions.map((cat) => (
                <option key={cat} value={cat}>{cat}</option>
              ))}
            </select>
          </div>
        )}
        <select value={groupFilter} onChange={(e) => setGroupFilter(e.target.value)} title="Filter by Contract Group"
          className="shrink-0 bg-white border border-slate-200 rounded-xl px-3 py-2.5 text-sm font-semibold text-slate-600 outline-none focus:ring-2 focus:ring-indigo-100">
          <option value="All">All groups</option>
          <option value="__any__">In a group</option>
          <option value="__none__">Not in any group</option>
          {groupOptions.map(([guid, name]) => <option key={guid} value={guid}>{name}</option>)}
        </select>
        <select value={orderFilter} onChange={(e) => setOrderFilter(e.target.value)} title="Filter by the status of the contract's order"
          className="shrink-0 bg-white border border-slate-200 rounded-xl px-3 py-2.5 text-sm font-semibold text-slate-600 outline-none focus:ring-2 focus:ring-indigo-100">
          <option value="All">Any status</option>
          {statusOptions.map(([label, n]) => <option key={label} value={label}>{label} ({n})</option>)}
        </select>
        <select value={pdfFilter} onChange={(e) => setPdfFilter(e.target.value)} title="Filter by PDF"
          className="shrink-0 bg-white border border-slate-200 rounded-xl px-3 py-2.5 text-sm font-semibold text-slate-600 outline-none focus:ring-2 focus:ring-indigo-100">
          <option value="All">PDF: any</option>
          <option value="yes">PDF attached</option>
          <option value="no">PDF missing</option>
        </select>
        <div className="flex shrink-0 items-center gap-1.5 text-xs font-semibold text-slate-500" title="Generated date from - to">
          <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} max={dateTo || undefined} className="bg-white border border-slate-200 rounded-xl px-2.5 py-2.5 text-sm text-slate-600 outline-none focus:ring-2 focus:ring-indigo-100" />
          to
          <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} min={dateFrom || undefined} className="bg-white border border-slate-200 rounded-xl px-2.5 py-2.5 text-sm text-slate-600 outline-none focus:ring-2 focus:ring-indigo-100" />
        </div>
        {extraFiltersOn && (
          <button onClick={clearExtraFilters} className="shrink-0 rounded-xl border border-rose-200 bg-white px-3 py-2.5 text-sm font-semibold text-rose-600 hover:bg-rose-50">Clear filters</button>
        )}
        <button
          onClick={() => setSortOrder((prev) => (prev === "desc" ? "asc" : "desc"))}
          className="flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold bg-white border border-slate-200 text-slate-600 hover:bg-slate-50 transition-colors shrink-0"
          title="Sort by Generated Date"
        >
          <ArrowUpDown size={15} />
          Generated Date: {sortOrder === "desc" ? "Newest first" : "Oldest first"}
        </button>
        <ColumnPicker
          columns={showingCancelled ? [...TOGGLABLE_COLUMNS, ...CANCEL_COLUMNS] : TOGGLABLE_COLUMNS}
          visibleCols={visibleCols}
          onToggle={toggleCol}
          onSelectAll={selectAllCols}
          onClearAll={clearAllCols}
          onReset={resetCols}
        />
        {!showingCancelled && (
          <button
            onClick={() => bulkPdfInputRef.current?.click()}
            disabled={bulkUploading}
            className="flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold bg-white border border-slate-200 text-violet-600 hover:bg-violet-50 transition-colors shrink-0 disabled:opacity-50 disabled:cursor-wait"
            title="Select multiple PDFs, named exactly like each contract's Contract Number, to upload them to Drive in one go"
          >
            {bulkUploading ? <Loader2 size={15} className="animate-spin" /> : <UploadCloud size={15} />}
            Bulk Upload PDFs
          </button>
        )}
        <button
          onClick={handleExport}
          disabled={exporting}
          className="flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold bg-white border border-slate-200 text-emerald-600 hover:bg-emerald-50 transition-colors shrink-0 disabled:opacity-50 disabled:cursor-wait"
          title="Export contracts to Excel"
        >
          {exporting ? <Loader2 size={15} className="animate-spin" /> : <FileDown size={15} />}
          Export
        </button>
        {!showingCancelled && (
          <button
            onClick={() => importInputRef.current?.click()}
            disabled={importing}
            className="flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold bg-white border border-slate-200 text-indigo-600 hover:bg-indigo-50 transition-colors shrink-0 disabled:opacity-50 disabled:cursor-wait"
            title="Import contracts from an Excel file in the same format as Export"
          >
            {importing ? <Loader2 size={15} className="animate-spin" /> : <FileSpreadsheet size={15} />}
            Import
          </button>
        )}
      </div>

      <FilterChips
        className="mb-3"
        onClearAll={clearEveryFilter}
        chips={[
          categoryFilter !== "All" && { key: "category", label: "Category", value: categoryFilter, onClear: () => setCategoryFilter("All") },
          groupFilter !== "All" && { key: "group", label: "Group", value: groupFilter === "__any__" ? "In a group" : groupFilter === "__none__" ? "Not in any group" : (groupOptions.find(([g]) => g === groupFilter)?.[1] || "Group"), onClear: () => setGroupFilter("All") },
          orderFilter !== "All" && { key: "order", label: "Status", value: orderFilter, onClear: () => setOrderFilter("All") },
          pdfFilter !== "All" && { key: "pdf", label: "PDF", value: pdfFilter === "yes" ? "Attached" : "Missing", onClear: () => setPdfFilter("All") },
          (dateFrom || dateTo) && { key: "date", label: "Generated", value: [dateFrom, dateTo].filter(Boolean).join(" to "), onClear: () => { setDateFrom(""); setDateTo(""); } },
        ].filter(Boolean)}
      />

      <div className="overflow-x-auto rounded-2xl border border-slate-200">
        <table className="w-full text-left border-collapse text-sm">
          <thead>
            <tr className="bg-slate-50 border-b border-slate-200">
              <th className="p-3 text-xs font-black text-slate-500 uppercase whitespace-nowrap">Sr No</th>
              <th className="p-3 text-xs font-black text-slate-500 uppercase whitespace-nowrap">Actions</th>
              <th className="p-3 text-xs font-black text-slate-500 uppercase whitespace-nowrap">Bid Number</th>
              <th className="p-3 text-xs font-black text-slate-500 uppercase whitespace-nowrap">Contract Number</th>
              {TOGGLABLE_COLUMNS.map((col) => visibleCols.has(col.key) && (
                <th key={col.key} className="p-3 text-xs font-black text-slate-500 uppercase whitespace-nowrap">{col.label}</th>
              ))}
              {showingCancelled && CANCEL_COLUMNS.map((col) => visibleCols.has(col.key) && (
                <th key={col.key} className="p-3 text-xs font-black text-slate-500 uppercase whitespace-nowrap">{col.label}</th>
              ))}
            </tr>
          </thead>
          <tbody key={statusFilter} className="ims-fade divide-y divide-slate-100">
            {loading ? (
              <SkeletonRows rows={8} cols={Math.min(totalCols || 6, 8)} />
            ) : visibleContracts.length === 0 ? (
              <tr>
                <td colSpan={totalCols} className="p-4">
                  <EmptyState
                    icon={FileText}
                    title={showingCancelled ? "No cancelled contracts" : "No contracts found"}
                    hint={(searchTerm || categoryFilter !== "All" || extraFiltersOn) ? "Try different search criteria" : showingCancelled ? "" : "Upload a contract to get started"}
                    actionLabel={searchTerm || categoryFilter !== "All" || extraFiltersOn ? "Clear filters and search" : undefined}
                    onAction={clearEveryFilter}
                  />
                </td>
              </tr>
            ) : (
              paginatedContracts.map((c, idx) => {
                const isCancelled = c.status === "Cancelled";
                // The contract's own status column is only ever "Cancelled" or
                // empty — the actual state (Draft / Payment Pending / Completed /
                // Order Cancelled / no order yet) comes from the order it created.
                const displayStatus = isCancelled ? "Cancelled" : (c.orderStatus ? resolveDisplayStatus(c.orderStatus) : "No Order Yet");
                // Same colours as the Order Processing page (one colour per status).
                const statusStyle = displayStatus === "No Order Yet" ? "bg-slate-100 border-slate-300 text-slate-600" : statusChipClass(isCancelled ? "Order Cancelled" : displayStatus);
                const orderAlreadyExists = contractNumbersWithOrder.has(String(c.contractNumber || "").trim());
                return (
                  <React.Fragment key={c.guid}>
                  <tr className={`hover:bg-slate-50 ${isCancelled ? "opacity-60" : ""}`}>
                    <td className="p-3 whitespace-nowrap">{(currentPage - 1) * pageSize + idx + 1}</td>
                    <td className="p-3 whitespace-nowrap">
                      <div className="flex items-center gap-2">
                        <button onClick={() => setEditingContract(c)} className="text-indigo-500 hover:text-indigo-700" title="Edit">
                          <Pencil size={16} />
                        </button>
                        {!c.hasDrivePdf && (
                          <button
                            onClick={() => openPdfUpload(c)}
                            disabled={uploadingPdfFor === c.guid}
                            className="text-violet-600 hover:text-violet-800 disabled:opacity-40 disabled:cursor-wait"
                            title="Upload contract PDF to Drive"
                          >
                            {uploadingPdfFor === c.guid ? <Loader2 size={16} className="animate-spin" /> : <UploadCloud size={16} />}
                          </button>
                        )}
                        {!isCancelled && (
                          <>
                            {!orderAlreadyExists && (
                              <button onClick={() => handleCreateDraftOrder(c)} disabled={creatingDraftFor === c.guid} className="text-teal-600 hover:text-teal-800 disabled:opacity-40 disabled:cursor-wait" title="Create Order Draft">
                                {creatingDraftFor === c.guid ? <Loader2 size={16} className="animate-spin" /> : <PackagePlus size={16} />}
                              </button>
                            )}
                            <button onClick={() => setCancellingContract(c)} className="text-amber-500 hover:text-amber-700" title="Cancel Contract">
                              <Ban size={16} />
                            </button>
                          </>
                        )}
                        {canDelete && (
                        <button onClick={() => handleDelete(c.guid)} className="text-rose-500 hover:text-rose-700" title="Delete">
                          <Trash2 size={16} />
                        </button>
                        )}
                      </div>
                    </td>
                    <td className="p-3 whitespace-nowrap">
                      {c.hasDrivePdf ? (
                        <a href={`/uploads/${c.pdfFilename}`} target="_blank" rel="noopener noreferrer" className="text-indigo-600 hover:text-indigo-800 hover:underline font-semibold" title="Open contract PDF">
                          {c.bidNumber || "-"}
                        </a>
                      ) : (
                        c.bidNumber || "-"
                      )}
                    </td>
                    <td className="p-3 whitespace-nowrap">
                      {c.hasDrivePdf ? (
                        <a href={`/uploads/${c.pdfFilename}`} target="_blank" rel="noopener noreferrer" className="text-indigo-600 hover:text-indigo-800 hover:underline font-semibold" title="Open contract PDF">
                          {c.contractNumber || "-"}
                        </a>
                      ) : (
                        <button onClick={() => setEditingContract(c)} className="text-indigo-600 hover:text-indigo-800 hover:underline font-semibold text-left" title="No PDF on file — open contract details">
                          {c.contractNumber || "-"}
                        </button>
                      )}
                    </td>
                    {visibleCols.has("status") && (
                      <td className="p-3 whitespace-nowrap">
                        <span className={`px-2 py-1 rounded-full text-xs font-bold border ${statusStyle}`}>
                          {displayStatus}
                        </span>
                      </td>
                    )}
                    {visibleCols.has("generatedDate") && <td className="p-3 whitespace-nowrap">{formatDate(c.generatedDate)}</td>}
                    {visibleCols.has("buyerContact") && <td className="p-3 whitespace-nowrap">{c.buyerContact || "-"}</td>}
                    {visibleCols.has("products") && (
                      <td className="p-3 whitespace-nowrap">
                        {parseProducts(c.products).length > 0 ? (
                          <button
                            onClick={() => setExpandedContractId((prev) => (prev === c.guid ? null : c.guid))}
                            className="text-indigo-600 hover:text-indigo-800 flex items-center gap-1 font-semibold"
                          >
                            <ListOrdered size={14} /> View ({parseProducts(c.products).length})
                          </button>
                        ) : (
                          "-"
                        )}
                      </td>
                    )}
                    {visibleCols.has("buyerEmail") && <td className="p-3 whitespace-nowrap">{c.buyerEmail || "-"}</td>}
                    {visibleCols.has("paymentAuthorityEmail") && <td className="p-3 whitespace-nowrap">{c.paymentAuthorityEmail || "-"}</td>}
                    {visibleCols.has("buyerGstin") && <td className="p-3 whitespace-nowrap">{c.buyerGstin || "-"}</td>}
                    {visibleCols.has("buyerAddress") && <td className="p-3 max-w-[200px] truncate" title={c.buyerAddress}>{c.buyerAddress || "-"}</td>}
                    {visibleCols.has("deliveryStartAfter") && <td className="p-3 whitespace-nowrap">{formatDate(c.deliveryStartAfter)}</td>}
                    {visibleCols.has("deliveryCompletedBy") && <td className="p-3 whitespace-nowrap">{formatDate(c.deliveryCompletedBy)}</td>}
                    {visibleCols.has("ministry") && <td className="p-3 whitespace-nowrap">{c.ministry || "-"}</td>}
                    {visibleCols.has("department") && <td className="p-3 whitespace-nowrap">{c.department || "-"}</td>}
                    {visibleCols.has("organisation") && <td className="p-3 max-w-[180px] truncate" title={c.organisation}>{c.organisation || "-"}</td>}
                    {visibleCols.has("officeZone") && <td className="p-3 whitespace-nowrap">{c.officeZone || "-"}</td>}
                    {visibleCols.has("sellerCompany") && <td className="p-3 max-w-[180px] truncate" title={c.sellerCompany}>{c.sellerCompany || "-"}</td>}
                    {visibleCols.has("sellerContact") && <td className="p-3 whitespace-nowrap">{c.sellerContact || "-"}</td>}
                    {visibleCols.has("sellerGstin") && <td className="p-3 whitespace-nowrap">{c.sellerGstin || "-"}</td>}
                    {visibleCols.has("consigneeDesignation") && <td className="p-3 whitespace-nowrap">{c.consigneeDesignation || "-"}</td>}
                    {visibleCols.has("consigneeEmail") && <td className="p-3 max-w-[180px] truncate" title={c.consigneeEmail}>{c.consigneeEmail || "-"}</td>}
                    {visibleCols.has("consigneeContact") && <td className="p-3 whitespace-nowrap">{c.consigneeContact || "-"}</td>}
                    {visibleCols.has("consigneeAddress") && <td className="p-3 max-w-[200px] truncate" title={c.consigneeAddress}>{c.consigneeAddress || "-"}</td>}
                    {visibleCols.has("createdAt") && <td className="p-3 whitespace-nowrap">{formatDate(c.createdAt)}</td>}
                    {visibleCols.has("createdBy") && <td className="p-3 whitespace-nowrap">{c.createdBy || "-"}</td>}
                    {visibleCols.has("modifiedAt") && <td className="p-3 whitespace-nowrap">{formatDate(c.modifiedAt)}</td>}
                    {visibleCols.has("modifiedBy") && <td className="p-3 whitespace-nowrap">{c.modifiedBy || "-"}</td>}
                    {showingCancelled && visibleCols.has("cancelReason") && <td className="p-3 whitespace-nowrap">{c.cancelReason || "-"}</td>}
                    {showingCancelled && visibleCols.has("cancelRemarks") && <td className="p-3 max-w-[220px] truncate" title={c.cancelRemarks}>{c.cancelRemarks || "-"}</td>}
                  </tr>
                  {expandedContractId === c.guid && (() => {
                    const contractProducts = parseProducts(c.products);
                    return (
                      <tr key={`${c.guid}-products`} className="bg-slate-50">
                        <td colSpan={totalCols} className="p-0">
                          <div className="sticky left-0 w-[calc(100vw-4rem)] max-w-[1100px] p-4">
                            <table className="w-full text-left border-collapse text-xs border border-slate-200 rounded-xl overflow-hidden bg-white table-fixed">
                              <thead>
                                <tr className="bg-slate-100 border-b border-slate-200">
                                  <th className="p-2 font-bold text-slate-700 truncate">Product Name</th>
                                  <th className="p-2 font-bold text-slate-700 truncate">Brand</th>
                                  <th className="p-2 font-bold text-slate-700 truncate">Model</th>
                                  <th className="p-2 font-bold text-slate-700 truncate">Category &amp; Quadrant</th>
                                  <th className="p-2 font-bold text-slate-700 truncate">HSN Code</th>
                                  <th className="p-2 font-bold text-slate-700 truncate">Qty</th>
                                  <th className="p-2 font-bold text-slate-700 truncate">Unit Price</th>
                                  <th className="p-2 font-bold text-slate-700 truncate">Total Value</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-100">
                                {contractProducts.map((p, pIdx) => (
                                  <tr key={pIdx}>
                                    <td className="p-2 text-indigo-700 font-medium truncate" title={p.productName}>{p.productName || "-"}</td>
                                    <td className="p-2 truncate" title={p.brand}>{p.brand || "-"}</td>
                                    <td className="p-2 text-indigo-700 truncate" title={p.model}>{p.model || "-"}</td>
                                    <td className="p-2 truncate" title={p.categoryQuadrant}>{p.categoryQuadrant || "-"}</td>
                                    <td className="p-2 truncate" title={p.hsnCode}>{p.hsnCode || "-"}</td>
                                    <td className="p-2">{p.quantity ?? "-"}</td>
                                    <td className="p-2">{p.unitPrice ?? "-"}</td>
                                    <td className="p-2">{toNum(p.totalValue).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                                  </tr>
                                ))}
                                <tr className="bg-slate-50">
                                  <td colSpan={7} className="p-2 text-right font-bold text-slate-600">Total Order Value</td>
                                  <td className="p-2 font-bold text-slate-800">
                                    {contractProducts.reduce((sum, p) => sum + toNum(p.totalValue), 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                  </td>
                                </tr>
                              </tbody>
                            </table>
                          </div>
                        </td>
                      </tr>
                    );
                  })()}
                  </React.Fragment>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {visibleContracts.length > 0 && (
        <Pagination currentPage={currentPage} pageSize={pageSize} totalRecords={visibleContracts.length} onPageChange={setCurrentPage} onPageSizeChange={(n) => { setPageSize(n); setCurrentPage(1); }} />
      )}

      {editingContract && (
        <EditContractModal
          contract={editingContract}
          onClose={() => setEditingContract(null)}
          onSaved={loadContracts}
        />
      )}

      {cancellingContract && (
        <CancelContractModal
          contract={cancellingContract}
          onClose={() => setCancellingContract(null)}
          onCancelled={loadContracts}
        />
      )}

      {wizardProduct && (
        <AddProductWizard product={wizardProduct} onClose={handleWizardClose} onLinked={handleWizardLinked} />
      )}

      {importResults && (
        <ImportResultsModal results={importResults} onClose={() => setImportResults(null)} />
      )}
    </div>
  );
}
