import { MAIN_MENU, SETTINGS_MENU } from "@/components/common/Sidebar";
import { PERMISSIONS_LIST, EDIT_PERMISSIONS } from "./constants";
import { mergeCustomPages, registerCustomPermissions } from "@/lib/client/customMenu";

// The permission pickers (Manage Roles > a role's permissions, and a user's custom access) are laid out exactly like the sidebar:
// the same sections (Sales & orders, Stock, Workspace, Set-up, Settings), the same sub-menus inside them and the same order.
// It is built from the sidebar's own menu list, so a menu change there shows up here without touching this file.
//
//   getViewLayout()  -> [{ section, name, icon, color, items: [{ id, label, icon }] }]   (View Access)
//   getEditLayout()  -> [{ section, name, icon, color, items: [{ key, label, icon }] }]  (Edit Rights, under the page they belong to)

const SECTION_COLOR = { Dashboard: "indigo", "Sales & orders": "violet", Stock: "sky", Workspace: "emerald", "Set-up": "amber", Settings: "rose", Other: "indigo" };

// Edit rights that are not simply "delete <the page>": which page's permission each one belongs to
const EDIT_BELONGS_TO = {
  allow_create_order: "orders", allow_edit_order_processing: "orders", allow_edit_billing: "billing", allow_edit_dispatch: "dispatch",
  allow_edit_models: "dispatch", allow_approve_stock_transfer: "stockTransfer",
  allow_add_serial: "stat_item", allow_add_nonserialized_stock: "stat_item", allow_transfer_variant: "stat_item",
  allow_manage_platform_fields: "platformMaster", allow_due_purchase_bill: "stat_stock_in",
  allow_assign_tasks: "tasks", allow_edit_tasks: "tasks", allow_delete_tasks: "tasks",
  allow_view_credential_passwords: "credentials", allow_manage_credentials: "credentials",
  allow_view_all_daily_tasks: "dailyTasks", allow_manage_daily_task_setup: "dailyTasks",
  allow_delete_category: "stat_category", allow_delete_brand: "stat_brand", allow_delete_vendor: "stat_vendor", allow_delete_item: "stat_item",
  allow_delete_variant: "stat_item", allow_delete_combo: "stat_combo", allow_delete_unit: "stat_unit", allow_delete_mapping: "stat_mapping",
};
// permissions that sit next to another one in the picker (they have no menu entry of their own)
const ATTACHED = { stockCheck: ["stockCheckPrice", "stockCheckPriceTax"], shopifyOrders: ["shopifyCreateOrder"] };
// a custom page's "add & edit" and "delete" permissions sit right after its "see" permission
const cpAttached = (id) => (/^cp_[0-9a-f-]{36}$/.test(id) ? [`cp_add_${id.slice(3)}`, `cp_del_${id.slice(3)}`] : []);
const belongsTo = (key) => EDIT_BELONGS_TO[key] || String(key).replace(/^allow_delete_/, "");

let cache = null;
let customPages = [];
// The permission pickers call this with the Admin-made pages, so each page's permissions show inside its sub-menu.
export function setCustomPagesForLayout(pages) {
  customPages = Array.isArray(pages) ? pages : [];
  registerCustomPermissions(customPages);
  cache = null;
}
function build() {
  if (cache) return cache;
  const byId = new Map(PERMISSIONS_LIST.map((p) => [p.id, p]));
  const used = new Set();
  const take = (pid) => { if (!pid || !byId.has(pid) || used.has(pid)) return null; used.add(pid); return pid; };
  const groups = [];

  const walk = (menu, firstSection) => {
    let section = firstSection;
    const sectionOrder = [];
    const loose = {};
    const subs = [];
    for (const e of [...menu].sort((a, b) => a.order - b.order)) {
      if (e.section) section = e.section;
      if (!sectionOrder.includes(section)) sectionOrder.push(section);
      if (e.children) {
        const ids = e.children.map((c) => take(c.permission)).filter(Boolean).flatMap((id) => [id, ...(ATTACHED[id] || cpAttached(id)).map(take).filter(Boolean)]);
        if (ids.length) subs.push({ section, name: e.label, icon: e.icon, ids });
      } else {
        const id = take(e.permission);
        if (id) (loose[section] ||= []).push(id, ...(ATTACHED[id] || []).map(take).filter(Boolean));
      }
    }
    for (const s of sectionOrder) {
      if (loose[s]) groups.push({ section: s, name: s === "Dashboard" ? "Dashboard page" : "Main menu pages", ids: loose[s] });
      subs.filter((g) => g.section === s).forEach((g) => groups.push(g));
    }
  };
  walk(mergeCustomPages(MAIN_MENU, customPages, { permissionsMode: true }), "Dashboard");
  walk(SETTINGS_MENU, "Settings");

  // what has no menu of its own
  const widgets = PERMISSIONS_LIST.filter((p) => p.id.startsWith("dash_")).map((p) => take(p.id)).filter(Boolean);
  if (widgets.length) groups.splice(groups.map((g) => g.section).lastIndexOf("Dashboard") + 1, 0, { section: "Dashboard", name: "Dashboard cards & charts", ids: widgets });
  const rest = PERMISSIONS_LIST.map((p) => take(p.id)).filter(Boolean);
  if (rest.length) groups.push({ section: "Other", name: "Used inside pages (no menu of their own)", ids: rest });

  cache = groups.map((g) => ({ ...g, color: SECTION_COLOR[g.section] || "indigo", items: g.ids.map((id) => ({ id, label: byId.get(id).label, icon: byId.get(id).icon })) }));
  return cache;
}

export function getViewLayout() {
  return build();
}

export function getEditLayout() {
  const view = build();
  const groupOfPerm = new Map();
  view.forEach((g, gi) => g.ids.forEach((id) => groupOfPerm.set(id, gi)));
  const buckets = view.map(() => []);
  const loose = [];
  for (const ep of EDIT_PERMISSIONS) {
    const gi = groupOfPerm.get(belongsTo(ep.key));
    if (gi === undefined) loose.push(ep); else buckets[gi].push(ep);
  }
  const out = view
    .map((g, gi) => ({ section: g.section, name: g.name, icon: g.icon, color: g.color, items: buckets[gi].map((ep) => ({ key: ep.key, label: ep.label, icon: ep.icon })) }))
    .filter((g) => g.items.length > 0);
  if (loose.length) out.push({ section: "Other", name: "Other actions", color: "indigo", items: loose.map((ep) => ({ key: ep.key, label: ep.label, icon: ep.icon })) });
  return out;
}

// the section headings in the order they appear
export const sectionsOf = (groups) => [...new Set(groups.map((g) => g.section))];

// ---------------------------------------------------------------- what needs what
// A permission that only works when another one is also given. Shown on the tile ("Needs: ...") and flagged when it is missing.
//   - every Edit Right works only on a page the role can open (its View Access)
//   - a Dashboard card needs the Dashboard page; the My Tasks / Mail / Contract Groups cards also need their module
//   - Edit Model Pricing needs the Model Pricing (Dispatch) view permission as well
const DASH_MODULE = { dash_myTasks: "tasks", dash_mail: "emailInbox", dash_contractGroups: "contractGroups" };
const EXTRA_EDIT_NEEDS = { allow_edit_models: ["print_models"] };

/** { view: { permissionId: [permissionIds it needs] }, edit: { editKey: [view permissionIds it needs] } } */
export function getDependencies() {
  const view = { stockCheckPrice: ["stockCheck"], stockCheckPriceTax: ["stockCheck"], shopifyCreateOrder: ["shopifyOrders"] };
  for (const p of PERMISSIONS_LIST) {
    if (p.id.startsWith("dash_")) {
      const needs = ["dashboard"];
      if (DASH_MODULE[p.id]) needs.push(DASH_MODULE[p.id]);
      view[p.id] = needs;
    }
  }
  const known = new Set(PERMISSIONS_LIST.map((p) => p.id));
  const edit = {};
  for (const ep of EDIT_PERMISSIONS) {
    const needs = [belongsTo(ep.key), ...(EXTRA_EDIT_NEEDS[ep.key] || [])].filter((id) => known.has(id));
    if (needs.length) edit[ep.key] = [...new Set(needs)];
  }
  return { view, edit };
}
