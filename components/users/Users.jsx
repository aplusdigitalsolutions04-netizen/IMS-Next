"use client";
import React, { useEffect, useMemo, useState } from "react";
import Swal from "sweetalert2";
import { useRouter } from "next/navigation";
import {
  Shield, Users as UsersIcon, UserPlus, Edit3, Trash2, Loader2, Eye, Search, Settings2, Key,
  CheckCircle2, X, Building2, Globe, ChevronLeft, ChevronRight, ArrowUp, ArrowDown, ChevronsUpDown,
} from "lucide-react";
import { printerService } from "@/lib/services/api";
import {
  PERMISSIONS_LIST, PERMISSION_GROUPS, EDIT_PERMISSIONS, GROUP_COLORS,
} from "./constants";
import { RoleBadge, Avatar, StatusChip, STATUS_META, userStatus, formatDate } from "./parts";
import UserFormPage from "./UserFormPage";
import { useCanDelete } from "@/lib/client/useCanDelete";

const PAGE_SIZES = [10, 25, 50, 100];
const selectCls = "py-2 pl-3 pr-8 text-sm font-semibold text-slate-700 rounded-xl border border-slate-200 bg-white outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 cursor-pointer";
const swalBase = { confirmButtonColor: "#6366F1", customClass: { popup: "rounded-2xl", confirmButton: "rounded-xl font-semibold" } };

const overrideCounts = (user) => {
  const a = user.accessOverrides;
  if (!a) return { plus: 0, minus: 0 };
  return { plus: a.extra.length + a.extraEdit.length, minus: a.blocked.length + a.blockedEdit.length };
};

function SortHeader({ label, field, sort, onSort, className = "" }) {
  const active = sort.field === field;
  const Icon = !active ? ChevronsUpDown : sort.dir === "asc" ? ArrowUp : ArrowDown;
  return (
    <th scope="col" aria-sort={active ? (sort.dir === "asc" ? "ascending" : "descending") : "none"} className={`px-4 py-3 text-left ${className}`}>
      <button type="button" onClick={() => onSort(field)} className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-500 uppercase tracking-wider hover:text-slate-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 rounded">
        {label} <Icon size={12} className={active ? "text-indigo-600" : "text-slate-300"} />
      </button>
    </th>
  );
}

export default function Users({ currentUser, initialDrawer = null }) {
  const canDelete = useCanDelete("users");
  const router = useRouter();
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState("All");
  const [statusFilter, setStatusFilter] = useState("All");
  const [viewingUser, setViewingUser] = useState(null);
  const [companies, setCompanies] = useState([]);
  const [sort, setSort] = useState({ field: "createdAt", dir: "desc" });
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  // null | { mode: "new" } | { mode: "edit", id }
  const [drawer, setDrawer] = useState(initialDrawer);

  const loadUsers = async () => {
    setLoading(true);
    try {
      const data = await printerService.getUsers();
      setUsers(Array.isArray(data) ? data : []);
    } catch (err) {
      Swal.fire({ ...swalBase, title: "Error", text: err.message || "Failed to load users.", icon: "error" });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadUsers();
    printerService.getCompanies().then((data) => { if (Array.isArray(data)) setCompanies(data); }).catch(() => {});
  }, []);

  const companyNameByGuid = useMemo(() => {
    const map = {};
    companies.forEach((c) => { map[c.guid] = c.name; });
    return map;
  }, [companies]);

  // Roles come from whatever names actually appear on users — they are admin-defined.
  const roleOptions = useMemo(() => {
    const counts = {};
    users.forEach((u) => { counts[u.role] = (counts[u.role] || 0) + 1; });
    return Object.keys(counts)
      .sort((a, b) => (a === "Admin" ? -1 : b === "Admin" ? 1 : a.localeCompare(b)))
      .map((role) => ({ value: role, label: `${role} (${counts[role]})` }));
  }, [users]);

  const statusCounts = useMemo(() => {
    const c = { active: 0, pending: 0, nocompany: 0 };
    users.forEach((u) => { c[userStatus(u)]++; });
    return c;
  }, [users]);

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = users.filter((u) => {
      const matchRole = roleFilter === "All" || u.role === roleFilter;
      const matchStatus = statusFilter === "All" || userStatus(u) === statusFilter;
      const matchSearch = !q || [u.username, u.fullName, u.email, u.phone].some((v) => v?.toLowerCase().includes(q));
      return matchRole && matchStatus && matchSearch;
    });
    const dir = sort.dir === "asc" ? 1 : -1;
    const val = (u) => {
      if (sort.field === "name") return (u.fullName || u.username || "").toLowerCase();
      if (sort.field === "role") return (u.role || "").toLowerCase();
      if (sort.field === "status") return userStatus(u);
      return u.createdAt ? new Date(u.createdAt).getTime() : 0;
    };
    return [...list].sort((a, b) => (val(a) < val(b) ? -dir : val(a) > val(b) ? dir : 0));
  }, [users, search, roleFilter, statusFilter, sort]);

  const pageCount = Math.max(1, Math.ceil(filteredUsers.length / pageSize));
  const safePage = Math.min(page, pageCount);
  const pageRows = filteredUsers.slice((safePage - 1) * pageSize, safePage * pageSize);
  const filtersActive = !!search || roleFilter !== "All" || statusFilter !== "All";

  useEffect(() => { setPage(1); }, [search, roleFilter, statusFilter, pageSize]);

  const toggleSort = (field) => setSort((s) => (s.field === field ? { field, dir: s.dir === "asc" ? "desc" : "asc" } : { field, dir: field === "createdAt" ? "desc" : "asc" }));

  const handleDelete = async (user) => {
    const result = await Swal.fire({
      title: "Delete account?",
      text: `"${user.username}" will be permanently removed.`,
      icon: "warning",
      showCancelButton: true,
      confirmButtonColor: "#EF4444",
      cancelButtonColor: "#64748b",
      confirmButtonText: "Delete",
      cancelButtonText: "Cancel",
      customClass: { popup: "rounded-2xl", confirmButton: "rounded-xl font-semibold", cancelButton: "rounded-xl font-semibold" },
    });
    if (!result.isConfirmed) return;
    setSubmitting(true);
    try {
      await printerService.deleteUser(user.id);
      await loadUsers();
      Swal.fire({ ...swalBase, title: "Deleted", text: `"${user.username}" has been removed.`, icon: "success" });
    } catch (err) {
      Swal.fire({ ...swalBase, title: "Error", text: err.message || "Unable to delete user.", icon: "error" });
    } finally {
      setSubmitting(false);
    }
  };

  const editPermCount = (user) => EDIT_PERMISSIONS.filter((ep) => user[ep.key]).length;
  const editingUser = drawer?.mode === "edit" ? users.find((u) => String(u.id) === String(drawer.id)) : null;

  const closeDrawer = () => {
    setDrawer(null);
    if (initialDrawer) router.replace("/users");
  };

  // Esc closes the access-summary drawer
  useEffect(() => {
    if (!viewingUser) return undefined;
    const onKey = (e) => { if (e.key === "Escape") setViewingUser(null); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [viewingUser]);

  const companyChip = (user) => {
    if (user.role === "Admin" || user.allCompaniesAccess) {
      return (
        <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 text-[11px] font-bold border border-emerald-200 whitespace-nowrap">
          <Globe size={11} /> All companies
        </span>
      );
    }
    const names = (user.companyIds || []).map((id) => companyNameByGuid[id] || "…");
    if (names.length === 0) return <span className="text-xs text-slate-400">None</span>;
    return (
      <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-slate-50 text-slate-600 text-[11px] font-semibold border border-slate-200 max-w-[200px]" title={names.join(", ")}>
        <Building2 size={11} className="shrink-0" />
        <span className="truncate">{names[0]}</span>
        {names.length > 1 && <span className="font-black text-slate-500">+{names.length - 1}</span>}
      </span>
    );
  };

  return (
    <div className="w-full space-y-4">
      {/* ── Header ── */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-indigo-600 text-white flex items-center justify-center shadow-sm">
            <UsersIcon size={19} />
          </div>
          <div>
            <h1 className="text-xl font-extrabold tracking-tight text-slate-900">Users</h1>
            <p className="text-xs font-medium text-slate-500">
              {users.length} member{users.length !== 1 ? "s" : ""}
              {statusCounts.pending > 0 && <> · <span className="text-amber-600 font-bold">{statusCounts.pending} waiting for a role</span></>}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setDrawer({ mode: "new" })}
          className="flex items-center justify-center gap-2 px-4 py-2.5 bg-slate-900 text-white rounded-xl font-bold text-sm shadow-sm hover:bg-slate-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2"
        >
          <UserPlus size={16} /> Add user
        </button>
      </div>

      {statusCounts.pending > 0 && statusFilter !== "pending" && (
        <div className="flex flex-wrap items-center gap-3 bg-amber-50 border border-amber-200 rounded-2xl px-4 py-3 text-sm text-amber-900" role="status">
          <span className="font-bold">{statusCounts.pending} signup request{statusCounts.pending === 1 ? "" : "s"} waiting for your approval.</span>
          <span className="text-amber-800/80">Their name, email, phone and message are already filled in. Open one, then only choose the role, companies and access.</span>
          <button type="button" onClick={() => setStatusFilter("pending")} className="ml-auto px-3 py-1.5 rounded-lg bg-amber-600 text-white text-xs font-bold hover:bg-amber-700">Show requests</button>
        </div>
      )}

      {/* ── Directory ── */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        {/* Toolbar */}
        <div className="px-4 py-3 border-b border-slate-100 flex flex-col lg:flex-row lg:items-center gap-3">
          <div className="relative flex-1 min-w-0">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden="true" />
            <input
              type="search"
              aria-label="Search users"
              placeholder="Search name, username, email or phone…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-9 pr-3 py-2 text-sm rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:border-indigo-400 focus:ring-2 focus:ring-indigo-500/10 outline-none transition-all font-medium"
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select aria-label="Filter by role" value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)} className={selectCls}>
              <option value="All">All roles</option>
              {roleOptions.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
            </select>
            <select aria-label="Filter by status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className={selectCls}>
              <option value="All">All statuses</option>
              {Object.entries(STATUS_META).map(([key, m]) => <option key={key} value={key}>{m.label} ({statusCounts[key]})</option>)}
            </select>
            {filtersActive && (
              <button type="button" onClick={() => { setSearch(""); setRoleFilter("All"); setStatusFilter("All"); }} className="inline-flex items-center gap-1 px-2 py-1.5 text-xs font-bold text-indigo-600 hover:underline">
                <X size={12} /> Clear
              </button>
            )}
          </div>
        </div>

        {loading ? (
          <div className="p-16 flex flex-col items-center justify-center gap-3 text-slate-400" role="status">
            <Loader2 size={30} className="animate-spin text-indigo-500" />
            <p className="font-semibold text-sm">Loading users…</p>
          </div>
        ) : filteredUsers.length === 0 ? (
          <div className="p-14 text-center">
            <div className="w-16 h-16 bg-slate-50 rounded-full flex items-center justify-center mx-auto mb-3">
              <UsersIcon size={28} className="text-slate-300" />
            </div>
            <h3 className="text-base font-bold text-slate-700">{filtersActive ? "No users match your filters" : "No users yet"}</h3>
            <p className="text-sm text-slate-500 mt-1">{filtersActive ? "Try clearing the search or filters." : "Click “Add user” to get started."}</p>
          </div>
        ) : (
          <div className="overflow-auto max-h-[calc(100vh-18rem)] min-h-[200px]">
            <table className="w-full text-sm">
              <thead className="sticky top-0 z-10 bg-slate-50 shadow-[0_1px_0_0_#e2e8f0]">
                <tr>
                  <th scope="col" className="px-3 py-3 w-12 text-right text-[11px] font-bold text-slate-500 uppercase tracking-wider">#</th>
                  <SortHeader label="Member" field="name" sort={sort} onSort={toggleSort} />
                  <SortHeader label="Role" field="role" sort={sort} onSort={toggleSort} />
                  <th scope="col" className="px-4 py-3 text-left text-[11px] font-bold text-slate-500 uppercase tracking-wider hidden md:table-cell">Companies</th>
                  <th scope="col" className="px-4 py-3 text-left text-[11px] font-bold text-slate-500 uppercase tracking-wider hidden lg:table-cell">Access</th>
                  <SortHeader label="Status" field="status" sort={sort} onSort={toggleSort} />
                  <SortHeader label="Added" field="createdAt" sort={sort} onSort={toggleSort} className="hidden xl:table-cell" />
                  <th scope="col" className="px-4 py-3 text-right text-[11px] font-bold text-slate-500 uppercase tracking-wider"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {pageRows.map((user, ri) => {
                  const isSelf = String(user.id) === String(currentUser?.id);
                  const isAdmin = user.role === "Admin";
                  const modCount = isAdmin ? PERMISSIONS_LIST.length : (user.permissions?.length || 0);
                  const editCount = isAdmin ? EDIT_PERMISSIONS.length : editPermCount(user);
                  const ov = overrideCounts(user);
                  const display = user.fullName || user.username;
                  return (
                    <tr key={user.id} className="border-b border-slate-100 hover:bg-slate-50/70 transition-colors">
                      <td className="px-3 py-3 text-right text-xs font-bold text-slate-400 tabular-nums align-top pt-4">{(safePage - 1) * pageSize + ri + 1}</td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <Avatar name={display} role={user.role} size="sm" />
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <button type="button" onClick={() => setDrawer({ mode: "edit", id: user.id })} className="font-bold text-slate-900 truncate hover:text-indigo-700 hover:underline text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 rounded">
                                {display}
                              </button>
                              {isSelf && <span className="px-1.5 py-0.5 rounded-full bg-slate-900 text-white text-[9px] font-black uppercase tracking-wider shrink-0">You</span>}
                              {user.userType === "visitor" && <span className="px-1.5 py-0.5 rounded-full bg-sky-100 text-sky-700 border border-sky-200 text-[9px] font-black uppercase tracking-wider shrink-0">Visitor</span>}
                            </div>
                            <p className="text-xs text-slate-400 truncate max-w-[240px]">
                              {user.fullName ? `@${user.username}` : ""}{user.fullName && user.email ? " · " : ""}{user.email || ""}
                            </p>
                            {user.phone && userStatus(user) === "pending" && <p className="text-xs text-slate-400 truncate max-w-[240px]">{user.phone}</p>}
                            {user.signupNote && <p className="text-xs text-amber-700 truncate max-w-[260px]" title={user.signupNote}>“{user.signupNote}”</p>}
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <RoleBadge role={user.role} label={!user.roleId && !isAdmin ? "No role" : user.roleLabel} />
                      </td>
                      <td className="px-4 py-3 hidden md:table-cell">{companyChip(user)}</td>
                      <td className="px-4 py-3 hidden lg:table-cell">
                        {isAdmin ? (
                          <span className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-indigo-50 text-indigo-700 text-xs font-bold border border-indigo-100">
                            <Shield size={11} /> Full access
                          </span>
                        ) : modCount > 0 ? (
                          <button type="button" onClick={() => setViewingUser(user)} className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-slate-50 hover:bg-slate-100 text-slate-600 text-xs font-bold border border-slate-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400">
                            <Eye size={11} /> {modCount} pages
                            {editCount > 0 && <span className="px-1.5 rounded-full bg-amber-100 text-amber-700 text-[10px] font-black">{editCount} actions</span>}
                            {(ov.plus + ov.minus) > 0 && <span title="Custom access on top of the role" className="px-1.5 rounded-full bg-violet-100 text-violet-700 text-[10px] font-black">+{ov.plus}/−{ov.minus}</span>}
                          </button>
                        ) : <span className="text-xs text-slate-400">None</span>}
                      </td>
                      <td className="px-4 py-3"><StatusChip status={userStatus(user)} /></td>
                      <td className="px-4 py-3 hidden xl:table-cell text-xs text-slate-500 whitespace-nowrap">{formatDate(user.createdAt)}</td>
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-end gap-1">
                          <button type="button" onClick={() => setDrawer({ mode: "edit", id: user.id })} aria-label={`Edit ${display}`} title="Edit user"
                            className="p-1.5 rounded-lg text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400">
                            <Edit3 size={15} />
                          </button>
                          {canDelete && (
                            <button type="button" disabled={isSelf || submitting || isAdmin} onClick={() => handleDelete(user)} aria-label={`Delete ${display}`}
                              title={isAdmin ? "Admin accounts cannot be deleted" : isSelf ? "You cannot delete yourself" : "Delete user"}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors disabled:opacity-30 disabled:pointer-events-none focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-400">
                              <Trash2 size={15} />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination */}
        {!loading && filteredUsers.length > 0 && (
          <div className="px-4 py-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-500 font-medium">
            <span>
              Showing {(safePage - 1) * pageSize + 1}–{Math.min(safePage * pageSize, filteredUsers.length)} of {filteredUsers.length}
              {filteredUsers.length !== users.length && ` (filtered from ${users.length})`}
            </span>
            <div className="flex items-center gap-3">
              <label className="flex items-center gap-1.5">
                Rows
                <select value={pageSize} onChange={(e) => setPageSize(Number(e.target.value))} className="py-1 pl-2 pr-6 text-xs font-semibold rounded-lg border border-slate-200 bg-white outline-none focus:ring-2 focus:ring-indigo-500/20">
                  {PAGE_SIZES.map((n) => <option key={n} value={n}>{n}</option>)}
                </select>
              </label>
              <div className="flex items-center gap-1">
                <button type="button" onClick={() => setPage(safePage - 1)} disabled={safePage <= 1} aria-label="Previous page" className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 disabled:opacity-40 disabled:pointer-events-none"><ChevronLeft size={14} /></button>
                <span className="px-2 tabular-nums">Page {safePage} / {pageCount}</span>
                <button type="button" onClick={() => setPage(safePage + 1)} disabled={safePage >= pageCount} aria-label="Next page" className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 disabled:opacity-40 disabled:pointer-events-none"><ChevronRight size={14} /></button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* ── Add / edit drawer ── */}
      {drawer && (drawer.mode === "new" || editingUser) && (
        <UserFormPage
          key={drawer.mode === "edit" ? drawer.id : "new"}
          currentUser={currentUser}
          editUser={editingUser}
          onClose={closeDrawer}
          onSaved={async () => { closeDrawer(); await loadUsers(); }}
        />
      )}
      {drawer?.mode === "edit" && !editingUser && !loading && (
        <div className="fixed inset-0 z-[200] flex items-center justify-center p-4 bg-slate-900/40">
          <div className="bg-white rounded-2xl p-6 max-w-sm text-center shadow-xl">
            <p className="font-bold text-slate-800">User not found</p>
            <p className="text-sm text-slate-500 mt-1">This account may have been deleted.</p>
            <button type="button" onClick={closeDrawer} className="mt-4 px-4 py-2 rounded-xl bg-slate-900 text-white text-sm font-bold">Back to users</button>
          </div>
        </div>
      )}

      {/* ── Access summary drawer ── */}
      {viewingUser && (
        <div className="fixed inset-0 z-[200] bg-slate-900/40 backdrop-blur-sm" onMouseDown={(e) => { if (e.target === e.currentTarget) setViewingUser(null); }}>
          <div role="dialog" aria-modal="true" aria-labelledby="access-title" className="max-w-lg bg-white flex flex-col">
            <div className="flex items-center justify-between gap-3 px-5 py-3 shrink-0">
              <h3 id="access-title" className="text-base font-extrabold">What {viewingUser.fullName || viewingUser.username} can do</h3>
              <button type="button" onClick={() => setViewingUser(null)} aria-label="Close" className="p-1.5 rounded-lg"><X size={16} /></button>
            </div>

            <div className="px-5 py-4 flex items-center gap-4 border-b border-slate-100 shrink-0">
              <Avatar name={viewingUser.fullName || viewingUser.username} role={viewingUser.role} size="lg" />
              <div className="min-w-0">
                <p className="font-extrabold text-slate-900 truncate">{viewingUser.fullName || viewingUser.username}</p>
                <p className="text-xs text-slate-500 truncate">@{viewingUser.username}</p>
                <div className="mt-1"><RoleBadge role={viewingUser.role} label={viewingUser.roleLabel} size="default" /></div>
              </div>
            </div>

            <div className="grid grid-cols-2 divide-x divide-slate-100 border-b border-slate-100 shrink-0">
              <div className="px-6 py-3 text-center">
                <p className="text-2xl font-black text-indigo-600">{viewingUser.permissions?.length || 0}</p>
                <p className="text-xs font-semibold text-slate-400">Pages</p>
              </div>
              <div className="px-6 py-3 text-center">
                <p className="text-2xl font-black text-amber-600">{editPermCount(viewingUser)}</p>
                <p className="text-xs font-semibold text-slate-400">Actions (create / edit / delete)</p>
              </div>
            </div>

            <div className="flex-1 p-5 space-y-5">
              {(viewingUser.permissions?.length || 0) > 0 && (
                <div>
                  <h4 className="text-xs font-black text-slate-400 uppercase tracking-wider mb-3 flex items-center gap-2"><Key size={12} /> Pages they can open</h4>
                  <div className="space-y-4">
                    {PERMISSION_GROUPS.map((group) => {
                      const gc = GROUP_COLORS[group.color];
                      const assigned = group.permissions.filter((id) => viewingUser.permissions?.includes(id));
                      if (!assigned.length) return null;
                      return (
                        <div key={group.name}>
                          <div className="flex items-center gap-1.5 mb-2">
                            <group.icon size={12} className={gc.icon} />
                            <span className={`text-[11px] font-bold uppercase tracking-wider ${gc.text}`}>{group.name}</span>
                            <span className="text-[11px] text-slate-400 font-semibold">{assigned.length}/{group.permissions.length}</span>
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {assigned.map((pId) => {
                              const p = PERMISSIONS_LIST.find((perm) => perm.id === pId);
                              return (
                                <span key={pId} className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold border ${gc.bg} ${gc.text} ${gc.border}`}>
                                  <CheckCircle2 size={11} /> {p?.label}
                                </span>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {editPermCount(viewingUser) > 0 && (
                <div>
                  <h4 className="text-xs font-black text-slate-400 uppercase tracking-wider mb-3 flex items-center gap-2"><Settings2 size={12} /> Actions they can do</h4>
                  <div className="flex flex-wrap gap-1.5">
                    {EDIT_PERMISSIONS.filter((ep) => viewingUser[ep.key]).map((ep) => (
                      <span key={ep.key} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold border bg-amber-50 text-amber-700 border-amber-200">
                        <ep.icon size={11} /> {ep.label}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {(viewingUser.permissions?.length || 0) === 0 && editPermCount(viewingUser) === 0 && (
                <div className="py-12 text-center">
                  <Shield size={32} className="text-slate-300 mx-auto mb-3" />
                  <p className="text-sm font-bold text-slate-500">No permissions assigned.</p>
                </div>
              )}
            </div>

            <div className="sticky bottom-0 px-5 py-3 border-t border-slate-100 bg-white flex items-center justify-between shrink-0">
              <button type="button" onClick={() => { const u = viewingUser; setViewingUser(null); setDrawer({ mode: "edit", id: u.id }); }}
                className="flex items-center gap-2 px-4 py-2 rounded-xl border border-indigo-200 bg-indigo-50 text-indigo-700 text-sm font-semibold hover:bg-indigo-100">
                <Edit3 size={14} /> Edit user
              </button>
              <button type="button" onClick={() => setViewingUser(null)} className="px-5 py-2 rounded-xl bg-slate-900 text-white text-sm font-bold hover:bg-slate-800">Close</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
