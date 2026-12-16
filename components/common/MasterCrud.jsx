"use client";
import React, { useState, useEffect, useCallback, useRef } from "react";
import Swal from "sweetalert2";
import { Edit2, Trash2, Plus, Loader2, Search, PackageSearch, Eye } from "lucide-react";
import { legacyApi } from "@/lib/client/http";
import PageHeader from "./PageHeader";
import Pagination from "./Pagination";
import { useCanDelete } from "@/lib/client/useCanDelete";
import { useToast } from "@/lib/client/ToastContext";
import SideDrawer from "./SideDrawer";
import FilterChips from "./FilterChips";
import EmptyState from "./EmptyState";
import { SkeletonRows } from "./Skeleton";

/**
 * Generic single-entity master screen (Brand / Category / Unit ...).
 * Renders the standard header + form + paginated table layout and wires the
 * legacy /Inventory CRUD endpoints. Each master only supplies its config:
 *
 *   fields:  [{ key, label, placeholder, type }]
 *   columns: [{ key, label, render?(row) }]
 *   buildPayload(id, values) -> save request body
 *   deletePayload(id)        -> delete request body
 *   mapEditValues(row)       -> values object for the form when editing
 */
export default function MasterCrud({
  icon,
  title,
  subtitle,
  entityLabel,
  entityLabelPlural,
  listEndpoint,
  saveEndpoint,
  deleteEndpoint,
  idKey,
  fields,
  columns,
  buildPayload,
  deletePayload,
  mapEditValues,
  validate,
  requiredMessage,
  deleteConfirm = {},
  fetchExtras,
  rowActions,
  saveLabel,
  searchable,
  deleteKey,
}) {
  // Delete is shown only to someone allowed to delete this master (Admin, or the role's "Delete ..." box in Manage Roles)
  const mayDelete = useCanDelete(deleteKey || "");
  const canDelete = deleteKey ? mayDelete : true;
  const emptyValues = Object.fromEntries(fields.map((f) => [f.key, f.type === "checkbox" ? false : ""]));
  const plural = entityLabelPlural || `${entityLabel.toLowerCase()}s`;

  const [rows, setRows] = useState([]);
  const [editId, setEditId] = useState("");
  const [values, setValues] = useState(emptyValues);
  const [loading, setLoading] = useState(false);
  const [tableLoading, setTableLoading] = useState(false);

  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [totalRecords, setTotalRecords] = useState(0);
  const [extras, setExtras] = useState({});
  const toast = useToast();
  // Deleting waits a few seconds so it can be undone: the row is hidden at once and the delete request is sent when the time is up.
  const [hiddenIds, setHiddenIds] = useState([]);
  const pendingDeletes = useRef(new Map()); // id -> { timer, run }
  const [drawerRow, setDrawerRow] = useState(null); // the row shown in the side drawer
  const searchRef = useRef(null);
  // `searchInput` follows typing; `search` is what the list is fetched with, a moment after typing stops.
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");

  useEffect(() => {
    if (!searchable) return;
    const t = setTimeout(() => {
      setSearch(searchInput.trim());
      setCurrentPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [searchInput, searchable]);

  useEffect(() => {
    if (!fetchExtras) return;
    fetchExtras().then(setExtras).catch((err) => console.error(err));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const fetchRows = useCallback(async (page, limit) => {
    setTableLoading(true);
    try {
      const response = await legacyApi.get(listEndpoint, { params: search ? { page, limit, search } : { page, limit } });
      setRows(response.data?.data || []);
      setTotalRecords(response.data?.total || 0);
    } catch (error) {
      console.error(error);
      setRows([]);
    } finally {
      setTableLoading(false);
    }
  }, [listEndpoint, search]);

  useEffect(() => {
    fetchRows(currentPage, pageSize);
  }, [fetchRows, currentPage, pageSize]);

  const isValid = validate
    ? validate(values)
    : fields.every((f) => !f.required || String(values[f.key] || "").trim());

  const handleSave = async () => {
    if (!isValid) {
      Swal.fire("Warning", requiredMessage || `Please enter ${entityLabel.toLowerCase()} name`, "warning");
      return;
    }

    setLoading(true);
    try {
      const res = await legacyApi.post(saveEndpoint, buildPayload(editId, values));
      if (res.data?.message === "Success") {
        Swal.fire("Success", `${entityLabel} ${editId ? "updated" : "saved"} successfully`, "success");
        resetForm();
        fetchRows(currentPage, pageSize);
      } else {
        Swal.fire("Error", res.data?.message || `Failed to save ${entityLabel.toLowerCase()}`, "error");
      }
    } catch (error) {
      console.error(error);
      Swal.fire("Error", "Something went wrong", "error");
    } finally {
      setLoading(false);
    }
  };

  const sendDelete = useCallback(async (id) => {
    try {
      const res = await legacyApi.post(deleteEndpoint, deletePayload(id));
      if (res.data?.message !== "Success") throw new Error(res.data?.message || "Failed to delete");
    } catch (error) {
      console.error(error);
      setHiddenIds((h) => h.filter((x) => x !== id)); // it was not deleted: bring the row back
      Swal.fire("Error", error?.message && error.message !== "Network Error" ? error.message : "Something went wrong", "error");
    }
  }, [deleteEndpoint, deletePayload]);

  const handleDelete = (id) => {
    Swal.fire({
      title: deleteConfirm.title || "Are you sure?",
      text: deleteConfirm.text || `This ${entityLabel.toLowerCase()} will be deactivated`,
      icon: "warning",
      showCancelButton: true,
      confirmButtonText: "Yes, delete",
      cancelButtonText: "Cancel",
    }).then((result) => {
      if (!result.isConfirmed) return;
      setDrawerRow(null);
      setHiddenIds((h) => [...h, id]);
      const run = async () => {
        pendingDeletes.current.delete(id);
        await sendDelete(id);
        fetchRows(currentPage, pageSize);
      };
      pendingDeletes.current.set(id, { timer: setTimeout(run, 6000), run });
      toast.undoable(`${entityLabel} deleted`, () => {
        const p = pendingDeletes.current.get(id);
        if (p) { clearTimeout(p.timer); pendingDeletes.current.delete(id); }
        setHiddenIds((h) => h.filter((x) => x !== id));
      });
    });
  };

  // Leaving the page while a delete is waiting for its undo time: send it now so it is not lost.
  const sendDeleteRef = useRef(sendDelete);
  useEffect(() => { sendDeleteRef.current = sendDelete; });
  useEffect(() => {
    const pending = pendingDeletes.current;
    return () => { pending.forEach((p, id) => { clearTimeout(p.timer); sendDeleteRef.current(id); }); pending.clear(); };
  }, []);

  const handleEdit = (row) => {
    setEditId(row[idKey] || "");
    setValues({ ...emptyValues, ...mapEditValues(row) });
  };

  const resetForm = () => {
    setEditId("");
    setValues(emptyValues);
  };

  // Keyboard: "/" goes to the search box, Ctrl+S saves the form, Esc clears the form that is being edited.
  const shortcutRef = useRef({});
  useEffect(() => { shortcutRef.current = { handleSave, resetForm, editId, searchable }; });
  useEffect(() => {
    const onKey = (e) => {
      const { handleSave: save, resetForm: reset, editId: eid, searchable: canSearch } = shortcutRef.current;
      const tag = String(e.target?.tagName || "").toLowerCase();
      const typing = tag === "input" || tag === "textarea" || tag === "select" || e.target?.isContentEditable;
      if ((e.ctrlKey || e.metaKey) && String(e.key).toLowerCase() === "s") { e.preventDefault(); save(); }
      else if (e.key === "/" && !typing && canSearch) { e.preventDefault(); searchRef.current?.focus(); }
      else if (e.key === "Escape" && eid && !document.querySelector('[role="dialog"]')) reset();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const shownRows = rows.filter((r) => !hiddenIds.includes(r[idKey]));

  return (
    <div className="bg-white rounded-2xl p-8 shadow-sm border border-slate-100 min-h-screen">
      <PageHeader icon={icon} title={title} subtitle={subtitle} />

      <div className="bg-slate-50 border border-slate-200 rounded-2xl p-6 mb-8">
        <div className="flex flex-col lg:flex-row gap-6 items-end">
          <div className="flex-1 w-full flex flex-col md:flex-row gap-6">
            {fields.map((field) => (
              <div key={field.key} className={field.type === "checkbox" ? "flex-none w-full md:w-56" : "flex-1"}>
                {field.type === "checkbox" ? (
                  <>
                    <label className="block text-xs font-bold text-slate-500 uppercase mb-2">{field.label}</label>
                    <label className="flex items-center gap-2.5 w-full bg-white border border-slate-300 rounded-xl px-4 py-3 cursor-pointer shadow-sm hover:border-indigo-300 transition-all">
                      <input
                        type="checkbox"
                        checked={!!values[field.key]}
                        onChange={(e) => setValues((prev) => ({ ...prev, [field.key]: e.target.checked }))}
                        className="w-4 h-4 text-indigo-600 border-slate-300 rounded focus:ring-2 focus:ring-indigo-100 cursor-pointer"
                      />
                      <span className="text-sm font-medium text-slate-700">{values[field.key] ? "Yes" : "No"}</span>
                    </label>
                  </>
                ) : (
                  <>
                    <label className="block text-xs font-bold text-slate-500 uppercase mb-2">{field.label}</label>
                    <input
                      type={field.type || "text"}
                      value={values[field.key] || ""}
                      onChange={(e) => setValues((prev) => ({ ...prev, [field.key]: e.target.value }))}
                      onKeyDown={(e) => e.key === "Enter" && handleSave()}
                      className="w-full bg-white border border-slate-300 rounded-xl px-4 py-3 text-slate-800 font-medium focus:ring-2 focus:ring-indigo-100 outline-none transition-all shadow-sm"
                      placeholder={field.placeholder}
                    />
                  </>
                )}
              </div>
            ))}
          </div>

          <div className="flex gap-3 mt-4 lg:mt-0 w-full lg:w-auto">
            {editId && (
              <button
                onClick={resetForm}
                className="px-6 py-3 rounded-xl font-bold text-slate-600 bg-white border border-slate-300 hover:bg-slate-100 transition-all shadow-sm"
              >
                Clear
              </button>
            )}
            <button
              onClick={handleSave}
              disabled={loading}
              className="bg-indigo-600 hover:bg-indigo-700 text-white px-6 py-3 rounded-xl font-bold flex items-center gap-2 transition-all shadow-md shadow-indigo-200 hover:shadow-lg hover:-translate-y-0.5 disabled:opacity-70 disabled:hover:translate-y-0"
            >
              {loading ? <Loader2 size={18} className="animate-spin" /> : <Plus size={18} />}
              {saveLabel ? saveLabel(editId) : editId ? `Update ${entityLabel}` : `Save ${entityLabel}`}
            </button>
          </div>
        </div>
      </div>

      <div className="border border-slate-200 rounded-2xl overflow-hidden bg-white shadow-sm">
        {searchable && (
          <div className="p-4 border-b border-slate-100 bg-slate-50/50">
            <div className="relative w-full max-w-md">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={18} />
              <input
                ref={searchRef}
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder={`Search ${plural}... (press / )`}
                className="w-full bg-white border border-slate-300 rounded-xl py-2.5 pl-10 pr-4 text-sm font-medium text-slate-800 outline-none focus:ring-2 focus:ring-indigo-100 transition-all"
              />
            </div>
            <FilterChips className="mt-3" onClearAll={() => setSearchInput("")} chips={searchInput.trim() ? [{ key: "search", label: "Search", value: searchInput.trim(), onClear: () => setSearchInput("") }] : []} />
          </div>
        )}
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200">
                <th className="py-4 px-6 text-xs font-bold text-slate-500 uppercase">Sr. No.</th>
                {columns.map((col) => (
                  <th key={col.key} className="py-4 px-6 text-xs font-bold text-slate-500 uppercase tracking-wider">{col.label}</th>
                ))}
                <th className="py-4 px-6 text-xs font-bold text-slate-500 uppercase tracking-wider text-center w-48">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 ims-fade" key={`${currentPage}-${search}`}>
              {tableLoading && shownRows.length === 0 ? (
                <SkeletonRows rows={6} cols={columns.length + 2} />
              ) : shownRows.length > 0 ? (
                shownRows.map((row, index) => (
                  <tr key={row[idKey] || index} onClick={() => setDrawerRow(row)} className="border-b border-slate-100 hover:bg-indigo-50/30 transition-colors cursor-pointer">
                    <td className="py-4 px-6 text-sm text-slate-600">{(currentPage - 1) * pageSize + index + 1}</td>
                    {columns.map((col) => (
                      <td key={col.key} className="py-4 px-6 text-sm font-bold text-slate-700">
                        {col.render ? col.render(row, extras) : row[col.key]}
                      </td>
                    ))}
                    <td className="py-4 px-6" onClick={(e) => e.stopPropagation()}>
                      <div className="flex items-center justify-center gap-2">
                        {rowActions && rowActions(row)}
                        <button
                          onClick={() => setDrawerRow(row)}
                          className="p-2 text-slate-500 hover:bg-slate-100 rounded-lg transition-colors"
                          title="View details"
                        >
                          <Eye size={16} />
                        </button>
                        <button
                          onClick={() => handleEdit(row)}
                          className="p-2 text-indigo-600 hover:bg-indigo-100 rounded-lg transition-colors tooltip"
                          title="Edit"
                        >
                          <Edit2 size={16} />
                        </button>
                        {canDelete && (
                        <button
                          onClick={() => handleDelete(row[idKey])}
                          className="p-2 text-red-600 hover:bg-red-100 rounded-lg transition-colors tooltip"
                          title="Delete"
                        >
                          <Trash2 size={16} />
                        </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={columns.length + 2} className="py-8 px-6 text-center">
                    <EmptyState icon={PackageSearch} title={`No ${plural} found`} hint={search ? "Try a different search" : `Saved ${plural} will appear here`} actionLabel={search ? "Clear search" : undefined} onAction={search ? () => setSearchInput("") : undefined} />
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <Pagination
          currentPage={currentPage}
          pageSize={pageSize}
          totalRecords={totalRecords}
          onPageChange={setCurrentPage}
          onPageSizeChange={(size) => { setPageSize(size); setCurrentPage(1); }}
        />
      </div>
      <p className="mt-3 text-[11px] text-slate-400">Shortcuts: {searchable ? "/ search, " : ""}Ctrl + S save, Esc clear the form. Click a row to see its details.</p>

      <SideDrawer
        open={!!drawerRow}
        onClose={() => setDrawerRow(null)}
        title={drawerRow ? String(drawerRow[columns[0]?.key] ?? entityLabel) : ""}
        subtitle={entityLabel}
        footer={drawerRow && (
          <>
            <button onClick={() => { handleEdit(drawerRow); setDrawerRow(null); window.scrollTo({ top: 0, behavior: "smooth" }); }} className="flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-bold text-white hover:bg-indigo-700"><Edit2 size={14} /> Edit</button>
            {canDelete && <button onClick={() => handleDelete(drawerRow[idKey])} className="flex items-center gap-1.5 rounded-xl border border-red-200 bg-white px-4 py-2 text-sm font-bold text-red-600 hover:bg-red-50"><Trash2 size={14} /> Delete</button>}
            {rowActions && <div className="ml-auto flex items-center gap-1">{rowActions(drawerRow)}</div>}
          </>
        )}
      >
        {drawerRow && (
          <dl className="space-y-4">
            {columns.map((col) => (
              <div key={col.key}>
                <dt className="text-[11px] font-bold uppercase tracking-wider text-slate-400">{col.label}</dt>
                <dd className="mt-1 text-sm font-semibold text-slate-800 break-words">{(col.render ? col.render(drawerRow, extras) : drawerRow[col.key]) ?? "-"}</dd>
              </div>
            ))}
          </dl>
        )}
      </SideDrawer>
    </div>
  );
}


