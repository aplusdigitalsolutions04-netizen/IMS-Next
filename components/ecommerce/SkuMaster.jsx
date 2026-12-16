"use client";
import React, { useCallback, useEffect, useState } from "react";
import { Tags, Plus, Loader2, Trash2, Pencil, Link2, Unlink, Search, X, AlertTriangle, CheckCircle2 } from "lucide-react";
import Swal from "sweetalert2";
import { confirmSoftDelete, runAction, DeletedToggle, RestoreButton, deletedNote } from "./softDelete";
import { ecomSkuService } from "@/lib/services/ecomSkuService";
import { platformsService } from "@/lib/services/platformsService";
import { getStoredUser } from "@/lib/client/auth";
import VariantPicker from "./VariantPicker";
import Pagination from "@/components/common/Pagination";

const errMsg = (err, fallback) => err?.response?.data?.message || err?.message || fallback;

const LINK_FILTERS = [
  { key: "", label: "All" },
  { key: "unlinked", label: "Needs item link" },
  { key: "linked", label: "Linked" },
];

function SkuForm({ initial, platforms, onClose, onSaved }) {
  const isEdit = !!initial;
  const [form, setForm] = useState({
    platform: initial?.platform || "Amazon",
    sku: initial?.sku || "",
    productName: initial?.productName || "",
    asin: initial?.asin || "",
    pickNote: initial?.pickNote || "",
  });
  const [variant, setVariant] = useState(
    initial?.itemVariantId ? { itemVariantId: initial.itemVariantId, itemName: initial.itemName, variantName: initial.variantName, isSerialized: initial.isSerialized } : null
  );
  const [saving, setSaving] = useState(false);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  const submit = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      const payload = { ...form, itemVariantId: variant?.itemVariantId || null };
      if (isEdit) await ecomSkuService.update(initial.guid, payload);
      else await ecomSkuService.add(payload);
      onSaved();
    } catch (err) {
      Swal.fire("Error", errMsg(err, "Failed to save SKU"), "error");
    } finally {
      setSaving(false);
    }
  };

  const inp = "w-full px-3 py-2 text-sm border border-slate-300 rounded-lg outline-none focus:ring-2 focus:ring-indigo-500";
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <form onSubmit={submit} className="bg-white rounded-2xl shadow-xl w-full max-w-lg p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-base font-bold text-slate-800">{isEdit ? "Edit SKU" : "Add SKU"}</h3>
          <button type="button" onClick={onClose} className="p-1 text-slate-400 hover:text-slate-600"><X size={18} /></button>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <label className="text-xs font-semibold text-slate-600">Platform
            <select value={form.platform} onChange={(e) => set("platform", e.target.value)} disabled={isEdit} className={`${inp} mt-1`}>
              {platforms.map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
          </label>
          <label className="text-xs font-semibold text-slate-600">ASIN (optional)
            <input value={form.asin} onChange={(e) => set("asin", e.target.value)} className={`${inp} mt-1 font-mono uppercase`} />
          </label>
        </div>
        <label className="block text-xs font-semibold text-slate-600">SKU
          <input value={form.sku} onChange={(e) => set("sku", e.target.value)} required className={`${inp} mt-1 font-mono`} />
        </label>
        <label className="block text-xs font-semibold text-slate-600">Product name on the marketplace
          <input value={form.productName} onChange={(e) => set("productName", e.target.value)} required className={`${inp} mt-1`} />
        </label>
        <label className="block text-xs font-semibold text-slate-600">Pick note (optional)
          <input value={form.pickNote} onChange={(e) => set("pickNote", e.target.value)} maxLength={255} placeholder="e.g. 2 packs go out per ordered unit" className={`${inp} mt-1`} />
          <span className="block text-[11px] font-normal text-slate-500 mt-1">Shown beside this SKU on the Pick List and on the Stock Out screen, so the right quantity is picked and sent.</span>
        </label>
        <div>
          <div className="text-xs font-semibold text-slate-600 mb-1">Linked Item Master item</div>
          {variant ? (
            <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-emerald-200 bg-emerald-50">
              <div className="min-w-0">
                <div className="text-sm font-semibold text-emerald-800 truncate">{variant.itemName}</div>
                <div className="text-xs text-emerald-700 truncate">{variant.variantName} · {variant.isSerialized ? "Serialized" : "Non-serialized"}</div>
              </div>
              <button type="button" onClick={() => setVariant(null)} className="p-1 text-emerald-700 hover:text-red-600" title="Unlink"><Unlink size={15} /></button>
            </div>
          ) : (
            <VariantPicker onPick={setVariant} />
          )}
          <p className="text-[11px] text-slate-500 mt-1">An order can reach Stock Out only after its SKU is linked to an item.</p>
        </div>
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className="px-4 py-2 text-sm font-semibold text-slate-600 bg-slate-100 rounded-lg hover:bg-slate-200">Cancel</button>
          <button type="submit" disabled={saving} className="px-4 py-2 text-sm font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-50 flex items-center gap-1.5">
            {saving && <Loader2 size={14} className="animate-spin" />}{isEdit ? "Save" : "Add SKU"}
          </button>
        </div>
      </form>
    </div>
  );
}

export default function SkuMaster() {
  const currentUser = getStoredUser();
  const isAdmin = currentUser?.role?.toLowerCase() === "admin";
  const canDelete = isAdmin || !!currentUser?.allow_delete_ecomSkuMaster;

  const [rows, setRows] = useState([]);
  const [counts, setCounts] = useState({ total: 0, unlinked: 0, deleted: 0 });
  const [showDeleted, setShowDeleted] = useState(false);
  const [platforms, setPlatforms] = useState(["Amazon"]);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState("");
  const [link, setLink] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [total, setTotal] = useState(0);
  const [form, setForm] = useState(null); // null | { initial?: row }

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await ecomSkuService.list({ q, link, page, pageSize, deleted: showDeleted });
      setRows(res.data);
      setCounts(res.counts);
      setTotal(res.total);
    } catch (err) {
      Swal.fire("Error", errMsg(err, "Failed to load SKUs"), "error");
    } finally {
      setLoading(false);
    }
  }, [q, link, page, pageSize, showDeleted]);

  useEffect(() => {
    const t = setTimeout(load, 250);
    return () => clearTimeout(t);
  }, [load]);

  useEffect(() => {
    platformsService.getPlatforms().then((list) => {
      const names = list.map((p) => p.name).filter(Boolean);
      if (names.length) setPlatforms(names);
    });
  }, []);

  const remove = async (row) => {
    if (!(await confirmSoftDelete({ title: `Delete SKU ${row.sku}?`, text: "It is hidden from the list and the pickers. Orders that already use it keep showing it, and you can restore it from Deleted." }))) return;
    if (await runAction(() => ecomSkuService.remove(row.guid), { ok: "SKU deleted", failTitle: "Could not delete SKU" })) load();
  };

  const restore = async (row) => {
    if (await runAction(() => ecomSkuService.restore(row.guid), { ok: "SKU restored", failTitle: "Could not restore SKU" })) load();
  };

  return (
    <div className="p-4 md:p-6 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-indigo-100 flex items-center justify-center"><Tags size={20} className="text-indigo-600" /></div>
          <div>
            <h1 className="text-2xl font-extrabold tracking-tight text-slate-800">E-commerce SKU Master</h1>
            <p className="text-xs text-slate-500">Link each marketplace SKU to an Item Master item. Orders reach Stock Out only after their SKU is linked.</p>
          </div>
        </div>
        <button onClick={() => setForm({})} className="flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700">
          <Plus size={16} /> Add SKU
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative w-full sm:w-72">
          <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
          <input value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} placeholder="Search SKU, ASIN, product or item"
            className="w-full pl-8 pr-3 py-2 text-sm border border-slate-300 rounded-lg outline-none focus:ring-2 focus:ring-indigo-500" />
        </div>
        <div className="flex gap-1.5">
          {LINK_FILTERS.map((f) => (
            <button key={f.key} onClick={() => { setLink(f.key); setPage(1); }}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors ${link === f.key ? "bg-indigo-600 text-white border-indigo-600" : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50"}`}>
              {f.label}{f.key === "unlinked" && counts.unlinked > 0 ? ` (${counts.unlinked})` : ""}
            </button>
          ))}
        </div>
        {(canDelete || counts.deleted > 0) && <DeletedToggle active={showDeleted} count={counts.deleted} onChange={(v) => { setShowDeleted(v); setPage(1); }} />}
        <span className="text-xs text-slate-500 ml-auto">{showDeleted ? `${total} deleted` : `${counts.total} SKU${counts.total === 1 ? "" : "s"}`}</span>
      </div>

      <div className="border border-slate-200 rounded-2xl overflow-hidden bg-white shadow-sm">
        <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-xs text-slate-500 uppercase">
            <tr>
              <th className="py-2.5 px-3 text-xs font-bold text-slate-500 uppercase tracking-wider text-center w-14">#</th>
              <th className="text-left px-3 py-2.5">SKU</th>
              <th className="text-left px-3 py-2.5">Platform</th>
              <th className="text-left px-3 py-2.5">Marketplace product</th>
              <th className="text-left px-3 py-2.5">ASIN</th>
              <th className="text-left px-3 py-2.5">Linked item</th>
              <th className="text-right px-3 py-2.5">Actions</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={7} className="px-3 py-10 text-center text-slate-400"><Loader2 className="inline animate-spin" size={18} /></td></tr>
            ) : rows.length === 0 ? (
              <tr><td colSpan={7} className="px-3 py-10 text-center text-slate-400">No SKUs found. Add one, or they will appear here when label PDFs are read.</td></tr>
            ) : rows.map((r, idx) => (
              <tr key={r.guid} className="border-t border-slate-100 hover:bg-slate-50/60">
                <td className="px-3 py-2.5 text-xs font-semibold text-slate-400 text-center">{(page - 1) * pageSize + idx + 1}</td>
                <td className="px-3 py-2.5 font-mono text-xs font-semibold text-slate-700">{r.sku}</td>
                <td className="px-3 py-2.5 text-slate-600">{r.platform}</td>
                <td className="px-3 py-2.5 text-slate-600 max-w-xs truncate" title={r.productName}>{r.productName}{r.pickNote && <div className="text-[11px] text-indigo-600 italic truncate">{r.pickNote}</div>}</td>
                <td className="px-3 py-2.5 font-mono text-xs text-slate-500">{r.asin || "-"}</td>
                <td className="px-3 py-2.5">
                  {r.itemVariantId ? (
                    <div className="flex items-start gap-1.5">
                      <CheckCircle2 size={14} className="text-emerald-600 mt-0.5 shrink-0" />
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-700 truncate">{r.itemName}</div>
                        <div className="text-[11px] text-slate-500 truncate">{r.variantName} · {r.isSerialized ? "Serialized" : "Non-serialized"}</div>
                      </div>
                    </div>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-700 bg-amber-50 border border-amber-200 rounded-full px-2 py-0.5">
                      <AlertTriangle size={12} /> SKU needed
                    </span>
                  )}
                </td>
                <td className="px-3 py-2.5">
                  {showDeleted ? (
                    <div className="flex justify-end items-center gap-2">
                      <span className="text-[11px] text-slate-400">{deletedNote(r)}</span>
                      {canDelete && <RestoreButton onClick={() => restore(r)} />}
                    </div>
                  ) : (
                  <div className="flex justify-end gap-1">
                    <button onClick={() => setForm({ initial: r })} title={r.itemVariantId ? "Edit" : "Link item"} className="p-1.5 rounded-lg text-slate-500 hover:bg-indigo-50 hover:text-indigo-600">
                      {r.itemVariantId ? <Pencil size={15} /> : <Link2 size={15} />}
                    </button>
                    {canDelete && (
                      <button onClick={() => remove(r)} title="Delete" className="p-1.5 rounded-lg text-slate-500 hover:bg-red-50 hover:text-red-600"><Trash2 size={15} /></button>
                    )}
                  </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
        <Pagination currentPage={page} pageSize={pageSize} totalRecords={total} onPageChange={setPage} onPageSizeChange={(n) => { setPageSize(n); setPage(1); }} />
      </div>

      {form && (
        <SkuForm initial={form.initial} platforms={platforms} onClose={() => setForm(null)} onSaved={() => { setForm(null); load(); }} />
      )}
    </div>
  );
}
