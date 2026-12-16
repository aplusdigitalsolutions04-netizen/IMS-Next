"use client";
import React, { useEffect, useState } from "react";
import Swal from "sweetalert2";
import { PackagePlus, Loader2, Sparkles, X } from "lucide-react";
import { legacyApi } from "@/lib/client/http";
import api from "@/lib/client/apiClient";

const inputCls = "w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-800 outline-none transition focus:border-indigo-400 focus:ring-4 focus:ring-indigo-100";
const labelCls = "mb-1 block text-[11px] font-bold uppercase tracking-wide text-slate-500";

// Stock In > "Create item": makes the Item Master item and its first variant right here, then hands it back so it is added to the
// Stock In list. Uses the same save routes as Item Master, so it shows up there too.
export default function QuickCreateItem({ initialName = "", onClose, onCreated }) {
  const [categories, setCategories] = useState([]);
  const [brands, setBrands] = useState([]);
  const [units, setUnits] = useState([]);
  const [loadingLists, setLoadingLists] = useState(true);
  const [saving, setSaving] = useState(false);
  const [suggesting, setSuggesting] = useState(false);

  const [itemName, setItemName] = useState(initialName);
  const [categoryId, setCategoryId] = useState("");
  const [brandId, setBrandId] = useState("");
  const [unitId, setUnitId] = useState("");
  const [hsnCode, setHsnCode] = useState("");
  const [hsnNote, setHsnNote] = useState("");
  const [isTrackable, setIsTrackable] = useState(false);
  const [variantCode, setVariantCode] = useState(initialName);
  const [variantEdited, setVariantEdited] = useState(false);
  const [mrp, setMrp] = useState("");
  const [purchaseRate, setPurchaseRate] = useState("");
  // Quick add of a missing Category / Brand / Unit without leaving Stock In
  const [adding, setAdding] = useState(null); // 'category' | 'brand' | 'unit' | null
  const [newName, setNewName] = useState("");
  const [newBaseQty, setNewBaseQty] = useState("1");
  const [addBusy, setAddBusy] = useState(false);

  useEffect(() => {
    Promise.all([
      legacyApi.get("/Inventory/GetCategoryDropdown"),
      legacyApi.get("/Inventory/GetBrandDropdown"),
      legacyApi.get("/Inventory/GetUnitDropdown"),
    ])
      .then(([c, b, u]) => {
        setCategories(c.data?.data || []);
        setBrands(b.data?.data || []);
        const list = u.data?.data || [];
        setUnits(list);
        const pcs = list.find((x) => /^(pcs|pc|piece|nos)/i.test(x.unitName || "")) || list[0];
        if (pcs) setUnitId(pcs.unitId);
      })
      .catch((e) => Swal.fire("Error", e?.response?.data?.message || "Could not load categories, brands and units.", "error"))
      .finally(() => setLoadingLists(false));
  }, []);

  const brandName = brands.find((b) => b.Value === brandId)?.Text || "";

  const reloadLists = async () => {
    const [c, b, u] = await Promise.all([
      legacyApi.get("/Inventory/GetCategoryDropdown"),
      legacyApi.get("/Inventory/GetBrandDropdown"),
      legacyApi.get("/Inventory/GetUnitDropdown"),
    ]);
    setCategories(c.data?.data || []);
    setBrands(b.data?.data || []);
    setUnits(u.data?.data || []);
  };
  const openAdd = (kind) => { setAdding(adding === kind ? null : kind); setNewName(""); setNewBaseQty("1"); };
  const quickAdd = async () => {
    const name = newName.trim();
    if (!name) return;
    setAddBusy(true);
    try {
      if (adding === "category") {
        const r = await legacyApi.post("/Inventory/SaveOrUpdateCategory", { CategoryId: "0", CategoryName: name, ShowMrp: false });
        await reloadLists(); setCategoryId(r.data?.categoryId || "");
      } else if (adding === "brand") {
        const r = await legacyApi.post("/Inventory/SaveOrUpdateBrand", { BrandId: "0", BrandName: name, ShowInModels: false });
        await reloadLists(); setBrandId(r.data?.brandId || "");
      } else if (adding === "unit") {
        const r = await legacyApi.post("/Inventory/SaveOrUpdateUnit", { UnitId: "0", UnitName: name, UnitDesc: name, BaseUnitQty: Number(newBaseQty) || 1 });
        await reloadLists(); setUnitId(r.data?.unitId || "");
      }
      setAdding(null); setNewName("");
      Swal.fire({ toast: true, position: "top-end", icon: "success", title: "Added", showConfirmButton: false, timer: 1500 });
    } catch (e) {
      Swal.fire("Could not add", e?.response?.data?.message || e.message || "Please try again.", "error");
    } finally {
      setAddBusy(false);
    }
  };

  const suggestHsn = async (silent = false) => {
    if (itemName.trim().length < 3) { if (!silent) Swal.fire("Item name first", "Type the item name, then ask for the HSN.", "info"); return; }
    setSuggesting(true);
    try {
      const res = await api.post("/inventory-hsn", { productName: itemName.trim(), brand: brandName });
      if (res.data?.hsnCode) { setHsnCode(res.data.hsnCode); setHsnNote(res.data.note || ""); }
      else if (!silent) setHsnNote("No HSN found - enter it by hand.");
    } catch (e) {
      if (!silent) Swal.fire("Could not suggest", e?.response?.data?.message || "Try again, or enter the HSN by hand.", "error");
    } finally {
      setSuggesting(false);
    }
  };

  // fill the HSN by itself once the name is known (remembered code / Item Master / AI)
  useEffect(() => {
    if (initialName.trim().length >= 3) suggestHsn(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const save = async () => {
    if (!itemName.trim() || !categoryId || !brandId || !unitId) {
      Swal.fire("Missing details", "Item name, category, brand and unit are required.", "warning");
      return;
    }
    setSaving(true);
    try {
      const itemRes = await legacyApi.post("/Inventory/SaveOrUpdateItem", {
        ItemId: "0", CategoryId: categoryId, BrandId: brandId, ItemName: itemName.trim(), ItemCode: "",
        HsnCode: hsnCode.trim(), UnitId: unitId, IsTrackable: isTrackable, UseSerialTab: false,
      });
      const itemId = itemRes.data?.itemId;
      if (itemRes.data?.message !== "Success" || !itemId) throw new Error(itemRes.data?.message || "Could not create the item.");

      // keep the Category-Brand mapping in step: a brand used under a category gets mapped (best effort, never blocks the item)
      try {
        const chk = await legacyApi.get("/Inventory/CheckCategoryBrandMapping", { params: { categoryId, brandId } });
        if (!chk.data?.exists) await legacyApi.post("/Inventory/SaveCategoryBrandMapping", { categoryId, brandId });
      } catch { /* the person may not have Mapping rights; the item is still created */ }

      const varRes = await legacyApi.post("/Inventory/SaveOrUpdateItemVariant", {
        ItemVariantId: "0", ItemId: itemId, VariantCode: (variantCode || itemName).trim(),
        Mrp: mrp === "" ? null : Number(mrp), PurchaseRate: purchaseRate === "" ? null : Number(purchaseRate), Specs: {},
      });
      const itemVariantId = varRes.data?.itemVariantId;
      if (varRes.data?.message !== "Success" || !itemVariantId) throw new Error(varRes.data?.message || "The item was created but its variant could not be.");

      Swal.fire({ toast: true, position: "top-end", icon: "success", title: "Item created", showConfirmButton: false, timer: 1800 });
      onCreated({
        itemVariantId, itemName: itemName.trim(), variantCode: (variantCode || itemName).trim(),
        unitName: units.find((u) => u.unitId === unitId)?.unitName || "", hasSerialNumber: isTrackable ? 1 : 0,
        lastPurchaseRate: Number(purchaseRate) || 0, modelGuid: null, isModelItem: 0, variantPackBarcodeId: null,
      });
    } catch (e) {
      Swal.fire("Could not create the item", e?.response?.data?.message || e.message || "Please try again.", "error");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-sm" onMouseDown={() => !saving && onClose()}>
      <div className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl" onMouseDown={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-3 bg-gradient-to-r from-indigo-600 to-violet-500 px-6 py-4 text-white">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/20"><PackagePlus size={20} /></span>
          <div className="flex-1">
            <div className="text-lg font-bold leading-tight">Create item</div>
            <div className="text-xs text-white/80">Added to Item Master and to this Stock In</div>
          </div>
          <button onClick={onClose} disabled={saving} className="rounded-lg p-1.5 text-white/80 hover:bg-white/20" aria-label="Close"><X size={18} /></button>
        </div>

        {loadingLists ? (
          <div className="flex h-56 items-center justify-center"><Loader2 className="animate-spin text-indigo-600" size={28} /></div>
        ) : (
          <div className="space-y-4 overflow-y-auto px-6 py-5">
            <div>
              <label className={labelCls}>Item name *</label>
              <input autoFocus value={itemName} onChange={(e) => { setItemName(e.target.value); if (!variantEdited) setVariantCode(e.target.value); }} className={inputCls} placeholder="e.g. HP LaserJet 1008A" />
            </div>
            <div className="grid gap-4 sm:grid-cols-3">
              <div>
                <div className="flex items-center justify-between"><label className={labelCls}>Category *</label><button type="button" onClick={() => openAdd("category")} className="mb-1 text-[11px] font-bold text-emerald-700 hover:underline">+ New</button></div>
                <select value={categoryId} onChange={(e) => setCategoryId(e.target.value)} className={inputCls}>
                  <option value="">Select...</option>
                  {categories.map((c) => <option key={c.Value} value={c.Value}>{c.Text}</option>)}
                </select>
              </div>
              <div>
                <div className="flex items-center justify-between"><label className={labelCls}>Brand *</label><button type="button" onClick={() => openAdd("brand")} className="mb-1 text-[11px] font-bold text-emerald-700 hover:underline">+ New</button></div>
                <select value={brandId} onChange={(e) => setBrandId(e.target.value)} className={inputCls}>
                  <option value="">Select...</option>
                  {brands.map((b) => <option key={b.Value} value={b.Value}>{b.Text}</option>)}
                </select>
              </div>
              <div>
                <div className="flex items-center justify-between"><label className={labelCls}>Unit *</label><button type="button" onClick={() => openAdd("unit")} className="mb-1 text-[11px] font-bold text-emerald-700 hover:underline">+ New</button></div>
                <select value={unitId} onChange={(e) => setUnitId(e.target.value)} className={inputCls}>
                  <option value="">Select...</option>
                  {units.map((u) => <option key={u.unitId} value={u.unitId}>{u.unitName}</option>)}
                </select>
              </div>
            </div>
            {adding && (
              <div className="flex flex-wrap items-end gap-2 rounded-xl border border-emerald-200 bg-emerald-50/60 p-3">
                <div className="min-w-[12rem] flex-1">
                  <label className={labelCls}>New {adding} name</label>
                  <input autoFocus value={newName} onChange={(e) => setNewName(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); quickAdd(); } }} className={inputCls} placeholder={adding === "unit" ? "e.g. Box of 10" : `Type the ${adding} name`} />
                </div>
                {adding === "unit" && (
                  <div className="w-32">
                    <label className={labelCls}>Pieces in it</label>
                    <input type="number" min="1" value={newBaseQty} onChange={(e) => setNewBaseQty(e.target.value)} className={inputCls} />
                  </div>
                )}
                <button type="button" onClick={quickAdd} disabled={addBusy || !newName.trim()} className="rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-60">{addBusy ? "Adding..." : "Add"}</button>
                <button type="button" onClick={() => setAdding(null)} className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-600 hover:bg-slate-50">Cancel</button>
              </div>
            )}

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className={labelCls}>HSN code</label>
                <div className="flex gap-2">
                  <input value={hsnCode} onChange={(e) => { setHsnCode(e.target.value); setHsnNote(""); }} className={inputCls} placeholder="e.g. 84433219" />
                  <button type="button" onClick={() => suggestHsn(false)} disabled={suggesting}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-violet-50 px-3 text-xs font-bold text-violet-700 ring-1 ring-violet-200 hover:bg-violet-100 disabled:opacity-60">
                    {suggesting ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />} Auto
                  </button>
                </div>
                {hsnNote && <p className="mt-1 text-[11px] font-semibold text-amber-700">{hsnNote}</p>}
              </div>
              <div>
                <label className={labelCls}>Variant name</label>
                <input value={variantCode} onChange={(e) => { setVariantCode(e.target.value); setVariantEdited(true); }} className={inputCls} placeholder="Same as the item name" />
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className={labelCls}>MRP (optional)</label>
                <input type="number" min="0" value={mrp} onChange={(e) => setMrp(e.target.value)} className={inputCls} />
              </div>
              <div>
                <label className={labelCls}>Purchase rate (optional)</label>
                <input type="number" min="0" value={purchaseRate} onChange={(e) => setPurchaseRate(e.target.value)} className={inputCls} />
              </div>
            </div>

            <label className="flex cursor-pointer items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm font-semibold text-slate-700">
              <input type="checkbox" checked={isTrackable} onChange={(e) => setIsTrackable(e.target.checked)} className="h-4 w-4 accent-indigo-600" />
              Has serial numbers (track every piece)
            </label>
          </div>
        )}

        <div className="flex justify-end gap-2 border-t border-slate-100 bg-slate-50 px-6 py-4">
          <button type="button" onClick={onClose} disabled={saving} className="rounded-xl border border-slate-200 bg-white px-5 py-2.5 text-sm font-semibold text-slate-600 hover:bg-slate-50">Cancel</button>
          <button type="button" onClick={save} disabled={saving || loadingLists} className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-6 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-indigo-700 disabled:opacity-60">
            {saving ? <Loader2 size={16} className="animate-spin" /> : <PackagePlus size={16} />} Create and add
          </button>
        </div>
      </div>
    </div>
  );
}
