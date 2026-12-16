"use client";
import React, { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Briefcase, Plus, Loader2, Shield, Pencil, Trash2, X, Save, Users as UsersIcon, ChevronDown, ChevronRight, KeyRound, Search } from "lucide-react";
import Swal from "sweetalert2";
import { printerService } from "@/lib/services/api";
import { PERMISSIONS_LIST, EDIT_PERMISSIONS } from "@/components/users/constants";
import { Avatar } from "@/components/users/parts";
import { ADMIN_ROLE_ID } from "@/lib/client/rbac";
import { useCanDelete } from "@/lib/client/useCanDelete";
import Pagination from "@/components/common/Pagination";
import { usePaged } from "@/lib/client/usePaged";

export default function Roles() {
  const canDelete = useCanDelete("roles");
  const router = useRouter();
  const [roles, setRoles] = useState([]);
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  const [editingRole, setEditingRole] = useState(null);
  const [editName, setEditName] = useState("");
  const [updating, setUpdating] = useState(false);
  const [expanded, setExpanded] = useState({});
  const [reassigningUserId, setReassigningUserId] = useState(null);
  const [search, setSearch] = useState("");

  const loadAll = async () => {
    setLoading(true);
    try {
      const [roleData, userData] = await Promise.all([
        printerService.getRoles(),
        printerService.getUsers(),
      ]);
      setRoles(Array.isArray(roleData) ? roleData : []);
      setUsers(Array.isArray(userData) ? userData : []);
    } catch (error) {
      console.error("Failed to load roles/users:", error);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  // Every user belongs to exactly one bucket: the Admin bucket, or the
  // guid of the role they're assigned (roleId is the source of truth, not
  // the display name — a rename never moves anyone between buckets).
  const usersByBucket = useMemo(() => {
    const map = {};
    users.forEach((u) => {
      const key = u.role === "Admin" ? ADMIN_ROLE_ID : u.roleId;
      if (!map[key]) map[key] = [];
      map[key].push(u);
    });
    return map;
  }, [users]);

  const toggleExpanded = (key) => setExpanded((prev) => ({ ...prev, [key]: !prev[key] }));

  const handleCreate = async () => {
    if (!name.trim()) {
      Swal.fire("Name required", "Please enter a role name.", "warning");
      return;
    }
    setSaving(true);
    try {
      await printerService.createRole({ name });
      Swal.fire("Created", "Role created — now set its permissions from the list below.", "success");
      setName("");
      await loadAll();
    } catch (error) {
      console.error("Create role failed:", error);
      Swal.fire("Error", error?.response?.data?.message || "Failed to create role", "error");
    } finally {
      setSaving(false);
    }
  };

  const startEdit = (role) => {
    setEditingRole(role);
    setEditName(role.name);
  };

  const handleUpdate = async () => {
    if (!editName.trim()) {
      Swal.fire("Name required", "Please enter a role name.", "warning");
      return;
    }
    setUpdating(true);
    try {
      await printerService.updateRole(editingRole.guid, { name: editName });
      Swal.fire("Updated", "Role updated successfully.", "success");
      setEditingRole(null);
      await loadAll();
    } catch (error) {
      console.error("Update role failed:", error);
      Swal.fire("Error", error?.response?.data?.message || "Failed to update role", "error");
    } finally {
      setUpdating(false);
    }
  };

  const handleDelete = async (role) => {
    const memberCount = (usersByBucket[role.guid] || []).length;
    const confirm = await Swal.fire({
      title: `Delete role "${role.name}"?`,
      text: memberCount > 0
        ? `${memberCount} user${memberCount !== 1 ? "s" : ""} still have this role — reassign them first.`
        : "This cannot be undone.",
      icon: "warning",
      showCancelButton: memberCount === 0,
      showConfirmButton: memberCount === 0,
      confirmButtonText: "Delete",
    });
    if (memberCount > 0 || !confirm.isConfirmed) return;
    try {
      await printerService.deleteRole(role.guid);
      await loadAll();
    } catch (error) {
      console.error("Delete role failed:", error);
      Swal.fire("Error", error?.response?.data?.message || "Failed to delete role", "error");
    }
  };

  // Admin decides who's in which role, right from this page — moves a user
  // into a different role by its guid (or back to Admin).
  const handleReassign = async (user, roleId) => {
    const currentKey = user.role === "Admin" ? ADMIN_ROLE_ID : user.roleId;
    if (roleId === currentKey) return;

    setReassigningUserId(user.id);
    try {
      await printerService.updateUser(user.id, { ...user, roleId });
      await loadAll();
    } catch (error) {
      console.error("Reassign role failed:", error);
      Swal.fire("Error", error?.response?.data?.message || "Failed to change user's role", "error");
    } finally {
      setReassigningUserId(null);
    }
  };

  const allBuckets = [
    { key: ADMIN_ROLE_ID, label: "Admin", isAdmin: true, role: { guid: ADMIN_ROLE_ID, name: "Admin", permissions: PERMISSIONS_LIST.map((p) => p.id), editPermissions: EDIT_PERMISSIONS.map((e) => e.key) } },
    ...roles.map((r) => ({ key: r.guid, label: r.name, isAdmin: false, role: r })),
  ];

  const reassignOptions = [
    { value: ADMIN_ROLE_ID, label: "Admin" },
    ...roles.map((r) => ({ value: r.guid, label: r.name })),
  ];

  const q = search.trim().toLowerCase();
  const visibleBuckets = allBuckets.filter((b) => {
    if (!q) return true;
    if (b.label.toLowerCase().includes(q)) return true;
    return (usersByBucket[b.key] || []).some((u) => [u.username, u.fullName, u.email].some((v) => v?.toLowerCase().includes(q)));
  });
  const pg = usePaged(visibleBuckets, { size: 10, resetKey: q });
  const iconBtn = "p-1.5 rounded-lg transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400";

  return (
    <div className="w-full space-y-4">
      {/* Header */}
      <div className="flex items-center gap-3">
        <div className="w-10 h-10 rounded-xl bg-indigo-600 text-white flex items-center justify-center shadow-sm"><Briefcase size={19} /></div>
        <div>
          <h1 className="text-xl font-extrabold tracking-tight text-slate-900">Manage Roles</h1>
          <p className="text-xs font-medium text-slate-500">{roles.length} custom role{roles.length !== 1 ? "s" : ""} · decide what each role can open and do, then assign people to it</p>
        </div>
      </div>

      {/* Create role — one compact row */}
      <form
        onSubmit={(e) => { e.preventDefault(); handleCreate(); }}
        className="bg-white border border-slate-200 rounded-2xl shadow-sm p-4 flex flex-col sm:flex-row sm:items-end gap-3"
      >
        <div className="flex-1 min-w-0">
          <label htmlFor="new-role-name" className="block text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-1">New role name</label>
          <input
            id="new-role-name"
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Manager"
            className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
          />
          <p className="text-xs text-slate-400 mt-1">A new role starts with no permissions — use the key icon on it below to choose what it can do.</p>
        </div>
        <button
          type="submit"
          disabled={saving}
          className="bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white px-5 py-2 rounded-xl font-bold text-sm flex items-center justify-center gap-2 shadow-sm sm:mb-5"
        >
          {saving ? <Loader2 className="animate-spin" size={15} /> : <Plus size={15} />}
          {saving ? "Creating…" : "Create role"}
        </button>
      </form>

      {/* Roles & members */}
      <div className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between gap-3 flex-wrap">
          <h2 className="text-sm font-black text-slate-700 flex items-center gap-2"><UsersIcon size={15} className="text-indigo-500" /> Roles &amp; their members</h2>
          <div className="relative w-full sm:w-72">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden="true" />
            <input type="search" aria-label="Search roles or members" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search role or member…"
              className="w-full pl-9 pr-3 py-2 text-sm rounded-xl border border-slate-200 bg-slate-50 focus:bg-white outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500" />
          </div>
        </div>

        {loading ? (
          <div className="p-10 text-center" role="status"><Loader2 className="animate-spin mx-auto text-indigo-600" size={22} /></div>
        ) : visibleBuckets.length === 0 ? (
          <p className="p-10 text-center text-sm text-slate-400">No role or member matches “{search}”.</p>
        ) : (
          <div className="divide-y divide-slate-100">
            {pg.rows.map((bucket, bi) => {
              const bucketUsers = usersByBucket[bucket.key] || [];
              const isOpen = !!expanded[bucket.key] || (!!q && bucketUsers.some((u) => [u.username, u.fullName, u.email].some((v) => v?.toLowerCase().includes(q))));
              const shownUsers = q && !bucket.label.toLowerCase().includes(q)
                ? bucketUsers.filter((u) => [u.username, u.fullName, u.email].some((v) => v?.toLowerCase().includes(q)))
                : bucketUsers;
              const viewCount = (bucket.role.permissions || []).length;
              const editCount = (bucket.role.editPermissions || []).length;
              return (
                <div key={bucket.key}>
                  <div className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-slate-50 transition-colors">
                    <span className="w-7 shrink-0 text-right text-xs font-bold text-slate-400 tabular-nums" aria-label="Row number">{pg.offset + bi + 1}</span>
                    <button type="button" aria-expanded={isOpen} onClick={() => toggleExpanded(bucket.key)} className="flex items-center gap-3 flex-1 min-w-0 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 rounded-lg">
                      {isOpen ? <ChevronDown size={16} className="text-slate-400 shrink-0" /> : <ChevronRight size={16} className="text-slate-400 shrink-0" />}
                      <span className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${bucket.isAdmin ? "bg-indigo-100 text-indigo-700" : "bg-slate-100 text-slate-600"}`}>
                        {bucket.isAdmin ? <Shield size={15} /> : <Briefcase size={15} />}
                      </span>
                      <span className="min-w-0">
                        <span className="block font-bold text-slate-800 text-sm truncate">{bucket.label}</span>
                        <span className="block text-[11px] text-slate-400 font-semibold">
                          {bucket.isAdmin ? "Full access to everything" : `${viewCount} page${viewCount !== 1 ? "s" : ""} · ${editCount} action${editCount !== 1 ? "s" : ""}`}
                        </span>
                      </span>
                    </button>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className="text-xs font-black text-slate-500 bg-slate-50 border border-slate-200 px-2.5 py-1 rounded-full">
                        {bucketUsers.length} user{bucketUsers.length !== 1 ? "s" : ""}
                      </span>
                      {!bucket.isAdmin && (
                        <>
                          <button type="button" onClick={() => router.push(`/roles/${bucket.role.guid}`)} className={`${iconBtn} text-emerald-600 hover:bg-emerald-50`} title="Edit permissions" aria-label={`Edit permissions of ${bucket.label}`}>
                            <KeyRound size={15} />
                          </button>
                          <button type="button" onClick={() => startEdit(bucket.role)} className={`${iconBtn} text-indigo-500 hover:bg-indigo-50`} title="Rename role" aria-label={`Rename ${bucket.label}`}>
                            <Pencil size={15} />
                          </button>
                          {canDelete && (
                            <button type="button" onClick={() => handleDelete(bucket.role)} className={`${iconBtn} text-rose-500 hover:bg-rose-50`} title="Delete role" aria-label={`Delete ${bucket.label}`}>
                              <Trash2 size={15} />
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                  {isOpen && (
                    <div className="bg-slate-50/60 divide-y divide-slate-100 border-t border-slate-100">
                      {shownUsers.length === 0 ? (
                        <p className="px-4 py-4 text-sm text-slate-400">No users in this role.</p>
                      ) : (
                        shownUsers.map((u, ui) => (
                          <div key={u.id} className="flex items-center justify-between gap-3 pl-14 pr-4 py-2.5">
                            <div className="flex items-center gap-3 min-w-0">
                              <span className="w-7 shrink-0 text-right text-xs font-bold text-slate-400 tabular-nums" aria-label="Row number">{ui + 1}</span>
                              <Avatar name={u.fullName || u.username} role={u.role} size="sm" />
                              <div className="min-w-0">
                                <p className="text-sm font-bold text-slate-800 truncate">{u.fullName || u.username}</p>
                                <p className="text-xs text-slate-400 truncate">@{u.username}</p>
                              </div>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              {u.role !== "Admin" && (
                                <select
                                  value={u.roleId || ""}
                                  onChange={(e) => handleReassign(u, e.target.value)}
                                  disabled={reassigningUserId === u.id}
                                  aria-label={`Change role of ${u.fullName || u.username}`}
                                  className="text-xs font-semibold text-slate-600 bg-white border border-slate-200 rounded-lg px-2 py-1.5 outline-none focus:ring-2 focus:ring-indigo-100 cursor-pointer disabled:opacity-50"
                                >
                                  {reassignOptions.map((opt) => (
                                    <option key={opt.value} value={opt.value}>{opt.label}</option>
                                  ))}
                                </select>
                              )}
                              {reassigningUserId === u.id && <Loader2 size={14} className="animate-spin text-indigo-500" />}
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
        {!loading && <Pagination currentPage={pg.page} pageSize={pg.pageSize} totalRecords={pg.total} onPageChange={pg.setPage} onPageSizeChange={pg.setPageSize} />}
      </div>

      {editingRole && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4" onKeyDown={(e) => { if (e.key === "Escape") setEditingRole(null); }}>
          <form
            onSubmit={(e) => { e.preventDefault(); handleUpdate(); }}
            role="dialog" aria-modal="true" aria-labelledby="rename-role-title"
            className="bg-white rounded-2xl shadow-2xl w-full max-w-md overflow-hidden"
          >
            <div className="flex items-center justify-between p-4 border-b border-slate-200">
              <h3 id="rename-role-title" className="text-base font-black text-slate-800 flex items-center gap-2">
                <Pencil size={17} className="text-indigo-600" /> Rename role
              </h3>
              <button type="button" onClick={() => setEditingRole(null)} aria-label="Close" className="p-1.5 hover:bg-slate-100 rounded-lg text-slate-500">
                <X size={18} />
              </button>
            </div>
            <div className="p-5">
              <label htmlFor="rename-role-name" className="block text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-1">Role name</label>
              <input
                id="rename-role-name"
                type="text"
                autoFocus
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
              />
            </div>
            <div className="p-4 border-t border-slate-100 flex justify-end gap-2">
              <button type="button" onClick={() => setEditingRole(null)} className="px-4 py-2 rounded-xl border border-slate-200 text-slate-600 text-sm font-semibold hover:bg-slate-100">Cancel</button>
              <button type="submit" disabled={updating} className="bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white px-5 py-2 rounded-xl font-bold text-sm flex items-center gap-2">
                {updating ? <Loader2 className="animate-spin" size={15} /> : <Save size={15} />}
                {updating ? "Saving…" : "Save changes"}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
