"use client";
import React, { useState, useEffect } from 'react';
import Swal from 'sweetalert2';
import {
  Layers, Plus, Trash2, Save, Search,
  PackageOpen, Edit, Loader2, Minus
} from 'lucide-react';
import { inventoryService } from '@/lib/services/inventoryService';
import { legacyApi } from '@/lib/client/http';
import Pagination from '../common/Pagination';
import { useCanDelete } from "@/lib/client/useCanDelete";
import SideDrawer from '../common/SideDrawer';
import EmptyState from '../common/EmptyState';
import { SkeletonRows } from '../common/Skeleton';

const ComboMaster = () => {
  const canDelete = useCanDelete("combo");
  const [comboName, setComboName] = useState('');
  const [parentVariant, setParentVariant] = useState(null);
  const [components, setComponents] = useState([]);
  const [allVariants, setAllVariants] = useState([]);
  const [existingCombos, setExistingCombos] = useState([]);
  const [parentSearchTerm, setParentSearchTerm] = useState('');
  const [componentSearchTerm, setComponentSearchTerm] = useState('');
  const [loading, setLoading] = useState(false);
  const [tableLoading, setTableLoading] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [viewingCombo, setViewingCombo] = useState(null);
  const [viewingComponents, setViewingComponents] = useState([]);
  const [comboSearch, setComboSearch] = useState('');

  // Pagination states
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [totalRecords, setTotalRecords] = useState(0);
  const [filters] = useState({});

  useEffect(() => {
    fetchAllVariants();
    fetchComboList();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filters]);

  useEffect(() => {
    fetchComboList(currentPage, pageSize);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentPage, pageSize]);

  const fetchAllVariants = async () => {
    try {
       // Fetch a larger set for local filtering, or we could implement server-side search later
       const res = await legacyApi.get('/Inventory/GetCurrentStock', { params: { limit: 1000 } });
       setAllVariants(res.data?.data || []);
    } catch (e) { console.error(e); }
  };

  const fetchComboList = async (page = currentPage, limit = pageSize) => {
    setTableLoading(true);
    try {
      const response = await legacyApi.get('/Inventory/GetComboList', {
        params: { page, limit },
      });
      setExistingCombos(response.data?.data || []);
      setTotalRecords(response.data?.total || 0);
    } catch (e) { console.error(e); }
    finally { setTableLoading(false); }
  };

  const handleSelectParent = async (v) => {
    setParentVariant(v);
    setComboName(v.variantCode || v.variantName);
    setParentSearchTerm('');
    
    try {
      const existing = await inventoryService.getComboDetails(v.itemVariantId);
      setComponents(existing.map(x => ({
        childVariantId: x.childVariantId,
        variantCode: x.variantCode,
        itemName: x.itemName,
        quantity: x.quantity,
        unitName: x.unitName
      })));
    } catch (e) { console.error(e); }
  };

  const addComponent = (v) => {
    if (v.itemVariantId === parentVariant?.itemVariantId) {
      Swal.fire("Error", "Cannot add the combo itself as a component", "error");
      return;
    }
    if (components.find(x => x.childVariantId === v.itemVariantId)) {
       Swal.fire("Info", "Item already added", "info");
       return;
    }
    setComponents([...components, { 
      childVariantId: v.itemVariantId, 
      variantCode: v.variantCode || v.variantName, 
      itemName: v.itemName, 
      quantity: 1, 
      unitName: v.unitName || "PCS"
    }]);
    setComponentSearchTerm('');
  };

  const removeComponent = (id) => {
    setComponents(components.filter(x => x.childVariantId !== id));
  };

  const updateQty = (id, q) => {
    setComponents(components.map(x => x.childVariantId === id ? { ...x, quantity: Number(q) } : x));
  };

  const handleSave = async () => {
    if (!comboName.trim()) {
       Swal.fire("Warning", "Please enter a Combo Name", "warning");
       return;
    }
    if (components.length === 0) {
       Swal.fire("Warning", "Please add at least one component to the pack", "warning");
       return;
    }

    setLoading(true);
    try {
      const res = await inventoryService.saveComboMapping({
        parentVariantId: parentVariant?.itemVariantId || "NEW", // Send "NEW" if no parent selected
        comboName: comboName.trim(),
        components: components
      });
      
      if (res.message.toLowerCase().includes("success")) {
        Swal.fire("Success", "Combo saved successfully!", "success");
        setShowForm(false);
        setParentVariant(null);
        setComboName('');
        setComponents([]);
        fetchComboList();
      } else {
        Swal.fire("Error", res.message, "error");
      }
    } catch (e) {
      console.error(e);
      Swal.fire("Error", e.response?.data?.message || "Failed to save combo", "error");
    } finally {
      setLoading(false);
    }
  };

  const handleDeleteCombo = (pvId) => {
    Swal.fire({
      title: "Delete Combo?",
      text: "This will remove the combo mapping.",
      icon: "warning",
      showCancelButton: true, 
      confirmButtonText: "Yes, Delete",
      confirmButtonColor: "#ef4444"
    }).then(async (result) => {
      if (result.isConfirmed) {
        try {
          await inventoryService.deleteCombo(pvId);
          Swal.fire("Deleted", "Combo mapping removed", "success");
          fetchComboList();
        } catch (e) { console.error(e); }
      }
    });
  };

  const handleEdit = (combo) => {
    handleSelectParent(combo);
    setShowForm(true);
  };

  const handleViewComponents = async (combo) => {
    setViewingCombo(combo);
    try {
      const data = await inventoryService.getComboDetails(combo.itemVariantId);
      setViewingComponents(data);
    } catch (e) { 
      console.error(e);
      Swal.fire("Error", "Failed to fetch components", "error");
    }
  };

  const getFilteredVariants = (query) => {
    if (!query) return [];
    const lowerQuery = query.toLowerCase();
    
    // Filter and also ensure we don't show visually identical rows (same Name + Variant + SKU)
    const filtered = allVariants.filter(v => 
      (v.itemName?.toLowerCase().includes(lowerQuery) || 
       v.variantName?.toLowerCase().includes(lowerQuery) ||
       v.sku?.toLowerCase().includes(lowerQuery))
    );

    const uniqueVisual = [];
    const visualSeen = new Set();
    
    filtered.forEach(v => {
      const key = `${v.itemName}-${v.variantName}-${v.sku || ''}`.toLowerCase();
      if (!visualSeen.has(key)) {
        visualSeen.add(key);
        uniqueVisual.push(v);
      }
    });

    return uniqueVisual.slice(0, 15);
  };

  const filteredParentVariants = getFilteredVariants(parentSearchTerm);
  const filteredComponentVariants = getFilteredVariants(componentSearchTerm);

  const shownCombos = comboSearch.trim()
    ? existingCombos.filter((c) => `${c.variantCode || ''} ${c.itemName || ''}`.toLowerCase().includes(comboSearch.trim().toLowerCase()))
    : existingCombos;
  const totalQty = components.reduce((s, c) => s + (Number(c.quantity) || 0), 0);
  const openNew = () => { setShowForm(true); setParentVariant(null); setComboName(''); setComponents([]); setComponentSearchTerm(''); setParentSearchTerm(''); };
  const closePanel = () => { setShowForm(false); setParentVariant(null); setComboName(''); setComponents([]); setComponentSearchTerm(''); setParentSearchTerm(''); };

  return (
    <div className="min-h-screen rounded-2xl border border-slate-100 bg-white p-6 shadow-sm md:p-8">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <div className="rounded-xl bg-fuchsia-50 p-3"><Layers size={26} className="text-fuchsia-600" /></div>
          <div>
            <h2 className="text-2xl font-black tracking-tight text-slate-800">Combo &amp; Pack Master</h2>
            <p className="mt-0.5 text-sm font-medium text-slate-500">Create bundles, kits and &quot;Pack of X&quot; variants &middot; {totalRecords} total</p>
          </div>
        </div>
        <button onClick={openNew} className="flex items-center gap-2 rounded-xl bg-fuchsia-600 px-5 py-2.5 text-sm font-bold text-white shadow-md shadow-fuchsia-100 transition hover:bg-fuchsia-700">
          <Plus size={18} /> Create New Combo
        </button>
      </div>

      <div className="relative mb-4 max-w-md">
        <Search size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
        <input type="text" value={comboSearch} onChange={(e) => setComboSearch(e.target.value)} placeholder="Search combos on this page..."
          className="w-full rounded-xl border border-slate-300 bg-white py-2.5 pl-10 pr-4 text-sm text-slate-800 shadow-sm outline-none focus:border-fuchsia-400" />
      </div>

      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <table className="w-full text-left">
          <thead className="border-b border-slate-200 bg-slate-50">
            <tr>
              <th className="w-16 px-6 py-3.5 text-[11px] font-black uppercase tracking-wider text-slate-500">Sr. No.</th>
              <th className="px-6 py-3.5 text-[11px] font-black uppercase tracking-wider text-slate-500">Combo SKU / Name</th>
              <th className="px-6 py-3.5 text-center text-[11px] font-black uppercase tracking-wider text-slate-500">Items inside</th>
              <th className="w-28 px-6 py-3.5 text-center text-[11px] font-black uppercase tracking-wider text-slate-500">Actions</th>
            </tr>
          </thead>
          <tbody>
            {tableLoading ? <SkeletonRows rows={6} cols={4} /> : shownCombos.map((c, index) => (
              <tr key={c.itemVariantId} onClick={() => handleEdit(c)}
                className={`cursor-pointer border-b border-slate-100 transition-colors hover:bg-fuchsia-50/50 ${parentVariant?.itemVariantId === c.itemVariantId && showForm ? 'bg-fuchsia-50' : ''}`}>
                <td className="px-6 py-4 text-sm text-slate-500">{(currentPage - 1) * pageSize + index + 1}</td>
                <td className="px-6 py-4">
                  <div className="font-bold text-slate-800">{c.variantCode}</div>
                  <div className="text-xs text-slate-400">{c.isCombo || c.itemName === 'SYSTEM_COMBOS' ? 'Combo Product' : c.itemName}</div>
                </td>
                <td className="px-6 py-4 text-center">
                  <span className="inline-flex items-center gap-1 rounded-full border border-fuchsia-100 bg-fuchsia-50 px-3 py-1 text-xs font-black text-fuchsia-700">
                    {c.componentCount} item{Number(c.componentCount) === 1 ? '' : 's'}
                  </span>
                </td>
                <td className="px-6 py-4" onClick={(e) => e.stopPropagation()}>
                  <div className="flex items-center justify-center gap-2">
                    <button onClick={() => handleEdit(c)} className="rounded-lg bg-sky-50 p-2 text-sky-600 transition-colors hover:bg-sky-100" title="Open / edit items"><Edit size={16} /></button>
                    {canDelete && <button onClick={() => handleDeleteCombo(c.itemVariantId)} className="rounded-lg bg-red-50 p-2 text-red-600 transition-colors hover:bg-red-100" title="Delete Combo"><Trash2 size={16} /></button>}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!tableLoading && shownCombos.length === 0 && (
          <EmptyState icon={Layers} iconClass="text-fuchsia-300"
            title={comboSearch ? 'No combo matches your search' : 'No combos yet'}
            hint={comboSearch ? 'Try a different word' : 'Start by creating one'}
            actionLabel={comboSearch ? 'Clear search' : 'Create New Combo'}
            onAction={() => (comboSearch ? setComboSearch('') : openNew())} />
        )}
        <Pagination
          accent="fuchsia"
          currentPage={currentPage}
          pageSize={pageSize}
          totalRecords={totalRecords}
          onPageChange={setCurrentPage}
          onPageSizeChange={(size) => { setPageSize(size); setCurrentPage(1); }}
        />
      </div>

      {/* Create / edit panel */}
      <SideDrawer
        open={showForm}
        onClose={closePanel}
        widthClass="max-w-xl"
        title={parentVariant ? 'Edit combo' : 'New combo'}
        subtitle={parentVariant ? comboName : 'Name it, then add the items inside'}
        footer={(
          <>
            <button onClick={handleSave} disabled={loading || components.length === 0 || !comboName.trim()}
              className="flex items-center gap-2 rounded-xl bg-fuchsia-600 px-5 py-2.5 text-sm font-black text-white shadow-md shadow-fuchsia-100 transition hover:bg-fuchsia-700 disabled:opacity-50">
              {loading ? <Loader2 className="animate-spin" size={16} /> : <Save size={16} />} Save combo
            </button>
            <button onClick={closePanel} className="rounded-xl bg-white px-4 py-2.5 text-sm font-semibold text-slate-600 ring-1 ring-slate-200 hover:bg-slate-100">Cancel</button>
            {parentVariant && canDelete && (
              <button onClick={() => handleDeleteCombo(parentVariant.itemVariantId)} className="ml-auto flex items-center gap-1.5 rounded-xl bg-red-50 px-4 py-2.5 text-sm font-bold text-red-600 hover:bg-red-100"><Trash2 size={15} /> Delete</button>
            )}
          </>
        )}
      >
        <div className="space-y-6">
          <div>
            <label className="mb-1.5 block text-[11px] font-black uppercase tracking-widest text-slate-400">Combo / SKU name</label>
            <input type="text" autoFocus value={comboName} onChange={(e) => setComboName(e.target.value)} placeholder="Example: Set of 3 Black Pens"
              className="w-full rounded-xl border border-slate-300 bg-white px-4 py-2.5 font-bold text-slate-800 outline-none focus:border-fuchsia-400 focus:ring-2 focus:ring-fuchsia-50" />
            {!parentVariant && (
              <div className="mt-3">
                <input type="text" value={parentSearchTerm} onChange={(e) => setParentSearchTerm(e.target.value)} placeholder="Or load an existing SKU to start from..."
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-600 outline-none focus:border-fuchsia-300" />
                {parentSearchTerm.length > 0 && (
                  <div className="mt-1 max-h-48 overflow-y-auto rounded-lg border border-slate-200">
                    {filteredParentVariants.length === 0 && <div className="px-3 py-2 text-xs text-slate-400">No match</div>}
                    {filteredParentVariants.map((v) => (
                      <button key={v.itemVariantId} onClick={() => handleSelectParent(v)} className="flex w-full flex-col items-start border-b border-slate-50 px-3 py-2 text-left last:border-0 hover:bg-fuchsia-50">
                        <span className="text-xs font-bold text-slate-800">{v.variantName} {v.sku ? `(${v.sku})` : ''}</span>
                        <span className="text-[10px] text-slate-500">{v.itemName}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          <div>
            <div className="mb-2 flex items-center justify-between">
              <span className="text-[11px] font-black uppercase tracking-widest text-slate-400">Items inside</span>
              <span className="text-[11px] font-bold text-slate-500">{components.length} item{components.length === 1 ? '' : 's'} &middot; {totalQty} pcs</span>
            </div>
            <div className="space-y-2">
              {components.map((c) => (
                <div key={c.childVariantId} className="flex items-center gap-3 rounded-xl border border-slate-200 bg-white px-3 py-2.5">
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-bold text-slate-800">{c.variantCode}</div>
                    <div className="truncate text-xs text-slate-400">{c.itemName}</div>
                  </div>
                  <div className="flex items-center gap-1">
                    <button type="button" onClick={() => updateQty(c.childVariantId, Math.max(1, (Number(c.quantity) || 1) - 1))} className="flex h-7 w-7 items-center justify-center rounded-md bg-slate-100 text-slate-600 hover:bg-slate-200" aria-label="Less"><Minus size={13} /></button>
                    <input type="number" min="1" value={c.quantity} onChange={(e) => updateQty(c.childVariantId, e.target.value)} className="w-12 rounded-md border border-slate-200 py-1 text-center text-sm font-black outline-none focus:border-fuchsia-400" />
                    <button type="button" onClick={() => updateQty(c.childVariantId, (Number(c.quantity) || 0) + 1)} className="flex h-7 w-7 items-center justify-center rounded-md bg-slate-100 text-slate-600 hover:bg-slate-200" aria-label="More"><Plus size={13} /></button>
                    <span className="w-9 pl-1 text-[10px] font-bold uppercase text-slate-400">{c.unitName}</span>
                  </div>
                  <button onClick={() => removeComponent(c.childVariantId)} className="text-slate-300 hover:text-red-500" title="Remove"><Trash2 size={16} /></button>
                </div>
              ))}
              {components.length === 0 && <div className="rounded-xl border border-dashed border-slate-200 py-8 text-center text-sm text-slate-400">No items yet. Search below and click an item to add it.</div>}
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-[11px] font-black uppercase tracking-widest text-slate-400">Add item</label>
            <div className="relative">
              <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-300" />
              <input type="text" value={componentSearchTerm} onChange={(e) => setComponentSearchTerm(e.target.value)} placeholder="Search item or variant name..."
                className="w-full rounded-xl border border-slate-300 bg-white py-2.5 pl-9 pr-4 text-sm outline-none focus:border-fuchsia-400" />
            </div>
            {componentSearchTerm.length > 0 && (
              <div className="mt-1 max-h-64 overflow-y-auto rounded-xl border border-slate-200">
                {filteredComponentVariants.length === 0 && <div className="px-4 py-3 text-sm text-slate-400">No match</div>}
                {filteredComponentVariants.map((v) => {
                  const added = components.some((x) => x.childVariantId === v.itemVariantId);
                  return (
                    <button key={v.itemVariantId} onClick={() => addComponent(v)} className="flex w-full items-center justify-between gap-3 border-b border-slate-50 px-4 py-2.5 text-left last:border-0 hover:bg-fuchsia-50">
                      <span>
                        <span className="block text-sm font-bold text-slate-800">{v.variantName} {v.sku ? `(${v.sku})` : ''}</span>
                        <span className="text-xs text-slate-500">{v.itemName}</span>
                      </span>
                      {added ? <span className="text-[10px] font-bold text-emerald-600">Added</span> : <Plus size={16} className="text-fuchsia-500" />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </SideDrawer>
    </div>
  );
};

export default ComboMaster;
