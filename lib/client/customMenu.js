import { LayoutList, ClipboardList } from "lucide-react";
import { PERMISSIONS_LIST } from "@/components/users/constants";

// Custom Pages (made by an Admin) sit inside one of the sidebar's sub-menus, and each has its own permissions that are given in
// Manage Roles under that same sub-menu: see (cp_<guid>), add/edit (cp_add_<guid>), delete (cp_del_<guid>).
export const CUSTOM_GROUP_ID = "customPages";

// A copy of the menu with each page placed under the sub-menu it was assigned to (pages meant for an unknown / hidden group go
// to the "Custom Pages" group at the end). `permissionsMode` gives the entry the page's permission so role pickers can list it.
export function mergeCustomPages(menu, pages, { permissionsMode = false } = {}) {
  if (!pages?.length) return menu;
  const out = menu.map((e) => (e.children ? { ...e, children: [...e.children] } : e));
  const own = { id: CUSTOM_GROUP_ID, order: 200, label: "Custom Pages", icon: LayoutList, children: [] };
  for (const p of pages) {
    const child = { id: `cp-${p.slug || p.guid}`, label: p.name, icon: ClipboardList, path: `/cp/${p.slug}`, exact: true, ...(permissionsMode ? { permission: `cp_${p.guid}` } : {}) };
    const host = out.find((e) => e.children && e.id === p.menuGroup && e.id !== CUSTOM_GROUP_ID);
    (host || own).children.push(child);
  }
  if (own.children.length) out.push(own);
  return out;
}

// The permission entries of the pages, added to the shared permission list so every permission screen can show and count them.
export function registerCustomPermissions(pages) {
  for (let i = PERMISSIONS_LIST.length - 1; i >= 0; i -= 1) if (String(PERMISSIONS_LIST[i].id).startsWith("cp_")) PERMISSIONS_LIST.splice(i, 1);
  for (const p of pages || []) {
    PERMISSIONS_LIST.push({ id: `cp_${p.guid}`, label: `${p.name} (see the page)`, icon: ClipboardList });
    PERMISSIONS_LIST.push({ id: `cp_add_${p.guid}`, label: `${p.name}: add & edit`, icon: ClipboardList });
    PERMISSIONS_LIST.push({ id: `cp_del_${p.guid}`, label: `${p.name}: delete`, icon: ClipboardList });
  }
}

// The person's own arrangement of the sub-menus (My Preferences > Arrange my menu): pages listed in their order, hidden ones left out.
// It only reorders / hides what the person is already allowed to open; it never adds a page.
export function applyMenuPrefs(menu, prefs) {
  const order = prefs?.menuOrder || {};
  const hidden = new Set(Array.isArray(prefs?.menuHidden) ? prefs.menuHidden : []);
  if (!Object.keys(order).length && !hidden.size) return menu;
  return menu.map((e) => {
    if (!e.children) return e;
    const rank = new Map((order[e.id] || []).map((id, i) => [id, i]));
    const kids = e.children.filter((c) => !hidden.has(c.id)).map((c, i) => ({ c, i })).sort((a, b) => (rank.has(a.c.id) ? rank.get(a.c.id) : 1000 + a.i) - (rank.has(b.c.id) ? rank.get(b.c.id) : 1000 + b.i)).map((x) => x.c);
    return { ...e, children: kids };
  });
}
