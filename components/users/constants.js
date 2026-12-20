import {
  BarChart3, Printer, Barcode, ShieldCheck, ShoppingCart, Receipt, Package,
  Wrench, AlertOctagon, Tags, Layers, History, FileText, Bell, Shield, Database,
  Ruler, ArrowDownCircle, ArrowUpCircle, Plus, Truck, Users,
  Building2, Globe, UploadCloud, Mail, Inbox, Send, ShieldAlert, DatabaseBackup,
  ShieldHalf, HardDrive, Trash2, ArrowRightLeft, Briefcase, Sparkles, Hash, PackagePlus, RotateCcw,
  ListChecks, Pencil, KeyRound, Eye, ClipboardList, Camera, Workflow,
} from "lucide-react";

// Having view access to a tab is enough to add/edit everything in it, except
// Order Processing/Billing/Dispatch (see PROTECTED_EDIT_PERMISSIONS in
// lib/auth.js) — so these tabs only need a Delete checkbox here; Add/Edit no
// longer have their own toggle since view access already covers them.
// masterKey must match the suffix used by allow_delete_<key> in
// lib/auth.js's authorizeMasterDelete and lib/helpers.js's MASTER_KEYS.
const MASTER_EDIT_ENTRIES = [
  { key: "category", label: "Category" },
  { key: "brand",    label: "Brand" },
  { key: "vendor",   label: "Vendor" },
  { key: "item",     label: "Item" },
  { key: "variant",  label: "Variant" },
  { key: "combo",    label: "Combo" },
  { key: "unit",     label: "Unit" },
  { key: "mapping",  label: "Cate-Brand Mapping" },
].map(({ key, label }) => ({ key: `allow_delete_${key}`, label: `Delete ${label}`, icon: Trash2, group: "Master Data" }));

// Tabs that previously had one bundled permission with no create/edit/delete
// split — same "view access covers Add/Edit, only Delete needs its own
// toggle" rule as Master Data above.
const FULL_CRUD_ENTRIES = [
  { key: "roles",           label: "Role",            group: "Admin & Analytics" },
  { key: "companyMaster",   label: "Company",         group: "Master Data" },
  { key: "platformMaster",  label: "Selling Platform", group: "Master Data" },
  { key: "deliveryPartnerMaster", label: "Delivery Partner", group: "Master Data" },
  { key: "clientMaster",    label: "Client",          group: "Master Data" },
  { key: "carePackMaster",  label: "Care Pack",       group: "Master Data" },
  { key: "ecomSkuMaster",   label: "E-commerce SKU",  group: "Master Data" },
  { key: "ecomUploads",     label: "E-commerce Upload", group: "Master Data" },
  { key: "ecomShipments",   label: "E-commerce Order", group: "Master Data" },
  { key: "ecomStockOut",    label: "E-commerce Stock Out", group: "Master Data" },
  { key: "ecomReasons",     label: "E-commerce Reason", group: "Master Data" },
  { key: "ecomCarrierStatus", label: "E-commerce Return Tracking Status", group: "Master Data" },
  { key: "ecomPickList",    label: "E-commerce Pick List", group: "Master Data" },
  { key: "ecomScan",        label: "E-commerce Scan", group: "Master Data" },
  { key: "ecomReturns",     label: "E-commerce Return", group: "Master Data" },
  { key: "stockTransfer",   label: "C-S Transfer",  group: "Master Data" },
  { key: "users",          label: "User",            group: "Admin & Analytics" },
  { key: "emailAccounts",   label: "Email Account",   group: "Email" },
  { key: "emailTemplates",  label: "Email Template",  group: "Email" },
].map(({ key, label, group }) => ({ key: `allow_delete_${key}`, label: `Delete ${label}`, icon: Trash2, group }));

// print_models_view/print_models_edit/print_serials_view/print_serials_edit and
// create_order used to exist here as separate "view" entries, but nothing
// server-side ever checked them — the real gates are print_models/print_serials
// (view) + allow_edit_models/allow_edit_serials/allow_create_order (below, in
// EDIT_PERMISSIONS). Keeping both copies just showed the same feature twice in
// the Manage Roles checkbox UI with no functional difference, so they were removed.
export const PERMISSIONS_LIST = [
  { id: "dashboard",          label: "Dashboard",              icon: BarChart3 },
  { id: "print_models",       label: "Model Pricing (Dispatch)", icon: Printer },
  { id: "print_serials",      label: "Serial Number Operations", icon: Barcode },
  { id: "warranty",           label: "Warranty Certificates",  icon: ShieldCheck },
  { id: "orders",             label: "Order Processing",       icon: ShoppingCart },
  { id: "billing",            label: "Billing",                icon: Receipt },
  { id: "dispatch",           label: "Dispatch",               icon: Package },
  { id: "stat_category",      label: "Category Master",        icon: Database },
  { id: "stat_brand",         label: "Brand Master",           icon: Tags },
  { id: "stat_vendor",        label: "Vendor Master",          icon: Users },
  { id: "vendorDirectory",    label: "Vendor Details (OEM & Groups)", icon: Users },
  { id: "stat_item",          label: "Item Master",            icon: Package },
  { id: "stat_combo",         label: "Combos Master",          icon: Layers },
  { id: "stat_mapping",       label: "Cate-Brand Mapping",     icon: FileText },
  { id: "stat_unit",          label: "Unit Master",            icon: Ruler },
  { id: "stat_stock_in",      label: "Stock-In",               icon: ArrowDownCircle },
  { id: "stat_stock_out",     label: "Stock-Out",              icon: ArrowUpCircle },
  { id: "stat_current_stock", label: "Current Stock",          icon: History },
  { id: "installation",       label: "Installation",           icon: Wrench },
  { id: "damage",             label: "Damage Records",         icon: AlertOctagon },
  { id: "returns",            label: "Returns",                icon: History },
  { id: "notifications",      label: "Notifications",          icon: Bell },
  { id: "users",              label: "User Management",        icon: Shield },
  { id: "roles",              label: "Manage Roles",           icon: Briefcase },
  { id: "userActivity",       label: "User Activity",          icon: History },
  { id: "reports",            label: "System Reports",         icon: FileText },
  { id: "godownMaster",       label: "Godown Master",          icon: Database },
  { id: "godownTransfer",     label: "Godown Transfer",        icon: ArrowRightLeft },
  { id: "stockTransfer",      label: "C-S Transfer (company to company)", icon: ArrowRightLeft },
  { id: "fbfFbaMaster",       label: "FBF/FBA Master",         icon: Database },
  { id: "fbfFbaManagement",   label: "FBF/FBA Stock",          icon: Database },
  { id: "companyMaster",      label: "Company Master",         icon: Building2 },
  { id: "platformMaster",     label: "Selling Platforms",      icon: Globe },
  { id: "deliveryPartnerMaster", label: "Delivery Partners",   icon: Truck },
  { id: "clientMaster",       label: "Client Master",          icon: Users },
  { id: "carePackMaster",     label: "Care Pack Master",       icon: ShieldCheck },
  { id: "ecomSkuMaster",      label: "E-commerce SKU Master",  icon: Tags },
  { id: "ecomUploads",        label: "E-commerce Daily Uploads", icon: UploadCloud },
  { id: "ecomShipments",      label: "E-commerce Shipments",   icon: Package },
  { id: "ecomStockOut",       label: "E-commerce Stock Out",   icon: ArrowUpCircle },
  { id: "ecomReasons",        label: "E-commerce Reason Master", icon: ListChecks },
  { id: "ecomCarrierStatus",  label: "E-commerce Return Tracking Status", icon: ListChecks },
  { id: "ecomPickList",       label: "E-commerce Pick List",   icon: ClipboardList },
  { id: "ecomScan",           label: "E-commerce Scan",        icon: Barcode },
  { id: "ecomReturns",        label: "E-commerce Returns",     icon: RotateCcw },
  { id: "shopifyOrders",      label: "Shopify Orders",         icon: ShoppingCart },
  { id: "shopifyCreateOrder", label: "Shopify: create orders by hand", icon: ShoppingCart },
  { id: "orderTimeline",      label: "Order Timeline (all platforms)", icon: History },
  { id: "contracts",          label: "Contracts",              icon: UploadCloud },
  { id: "emailAccounts",      label: "Email Accounts",         icon: Mail },
  { id: "emailTemplates",     label: "Email Templates",        icon: FileText },
  { id: "emailInbox",         label: "Email Inbox",            icon: Inbox },
  { id: "sentEmails",         label: "Sent Emails",            icon: Send },
  { id: "apiLogs",            label: "API Logs",               icon: ShieldAlert },
  { id: "backupRestore",      label: "Backup & Restore",       icon: DatabaseBackup },
  { id: "rateLimitSettings",  label: "Rate Limiting",          icon: ShieldHalf },
  { id: "aiSettings",         label: "AI Settings",            icon: Sparkles },
  { id: "loginOtpSettings",   label: "Login OTP Settings",     icon: KeyRound },
  { id: "googleDrive",        label: "Google Drive",           icon: HardDrive },
  { id: "deletedItems",       label: "Deleted Items",          icon: RotateCcw },
  { id: "dataRetention",      label: "Data Retention (auto-delete)", icon: Trash2 },
  { id: "auditTrail",         label: "Audit Trail (roles, users, settings)", icon: ShieldCheck },
  { id: "stockAudit",         label: "Stock Audit (serial / non-serialized)", icon: History },
  { id: "vendorLedger",       label: "Vendor Ledger",          icon: Receipt },
  { id: "lowStockAlerts",     label: "Low Stock Alerts",       icon: ShieldAlert },
  { id: "quotations",         label: "Quotations",             icon: FileText },
  { id: "stockCheck",         label: "Stock Check (see which models are in stock)", icon: History },
  { id: "stockCheckPrice",    label: "Stock Check: see the price WITHOUT tax", icon: Receipt },
  { id: "stockCheckPriceTax", label: "Stock Check: see the price WITH tax", icon: Receipt },
  { id: "tasks",              label: "Tasks",                  icon: ListChecks },
  { id: "credentials",        label: "Credentials",            icon: KeyRound },
  { id: "dailyTasks",         label: "Daily Tasks",            icon: ClipboardList },
  { id: "contractGroups",     label: "Contract Groups",        icon: Layers },
  // Dashboard widgets — which user sees which card on the Dashboard. The widget
  // also needs its module permission (Tasks / Email Inbox / Contract Groups) to
  // have any data to show.
  { id: "dash_myTasks",       label: "Dashboard: My Tasks",         icon: ListChecks },
  { id: "dash_mail",          label: "Dashboard: Mail Inbox",       icon: Mail },
  { id: "dash_contractGroups",label: "Dashboard: Contract Groups",  icon: Layers },
  { id: "dash_bannerPhoto",   label: "Dashboard: Change banner photo", icon: Camera },
  { id: "dash_orders", label: "Dashboard: Orders card", icon: ShoppingCart },
  { id: "dash_dispatch", label: "Dashboard: Dispatched card", icon: Truck },
  { id: "dash_returns", label: "Dashboard: Returns card", icon: RotateCcw },
  { id: "dash_stockIn", label: "Dashboard: Stock In card", icon: ArrowDownCircle },
  { id: "dash_damaged", label: "Dashboard: Damaged card", icon: AlertOctagon },
  { id: "dash_stockAvailable", label: "Dashboard: Stock Available card", icon: Package },
  { id: "dash_duePayments", label: "Dashboard: Due Payments card", icon: Receipt },
  { id: "dash_pendingBill", label: "Dashboard: Pending Bill card", icon: FileText },
  { id: "dash_totalOrder", label: "Dashboard: Total Order card", icon: ShoppingCart },
  { id: "dash_stockHealth", label: "Dashboard: Stock Health chart", icon: ShieldCheck },
  { id: "dash_sales", label: "Dashboard: Sales chart", icon: BarChart3 },
  { id: "dash_godownStock", label: "Dashboard: Godown Stock chart", icon: Building2 },
  { id: "dash_topCategory", label: "Dashboard: Top 10 Stock by Category", icon: Layers },
];

export const PERMISSION_GROUPS = [
  { name: "Sales & Orders",   icon: ShoppingCart, color: "indigo",  permissions: ["orders", "orderTimeline", "billing", "dispatch", "installation", "stat_stock_out", "returns", "damage"] },
  { name: "Master Data",      icon: Database,     color: "violet",  permissions: ["stat_category", "stat_brand", "stat_vendor", "stat_item", "stat_combo", "stat_mapping", "stat_unit", "godownMaster", "fbfFbaMaster", "companyMaster", "platformMaster", "deliveryPartnerMaster", "clientMaster", "carePackMaster"] },
  { name: "E-commerce",       icon: ShoppingCart, color: "rose",   permissions: ["ecomUploads", "ecomShipments", "ecomStockOut", "ecomPickList", "ecomScan", "ecomReturns", "ecomSkuMaster", "ecomReasons", "ecomCarrierStatus", "shopifyOrders"] },
  { name: "Inventory",        icon: History,     color: "sky",     permissions: ["print_models", "print_serials", "warranty", "stat_stock_in", "stat_current_stock", "fbfFbaManagement", "godownTransfer", "stockTransfer", "stockAudit", "vendorLedger", "lowStockAlerts", "quotations"] },
  { name: "Admin & Analytics",icon: BarChart3,    color: "emerald", permissions: ["dashboard", "notifications", "users", "roles", "userActivity", "auditTrail", "reports", "contracts", "tasks", "credentials", "dailyTasks", "contractGroups"] },
  { name: "Dashboard Widgets",icon: BarChart3,    color: "indigo",  permissions: ["dash_orders", "dash_dispatch", "dash_returns", "dash_stockIn", "dash_damaged", "dash_stockAvailable", "dash_duePayments", "dash_pendingBill", "dash_totalOrder", "dash_stockHealth", "dash_sales", "dash_godownStock", "dash_topCategory", "dash_myTasks", "dash_mail", "dash_contractGroups", "dash_bannerPhoto"] },
  { name: "Email",            icon: Mail,         color: "amber",   permissions: ["emailAccounts", "emailTemplates", "emailInbox", "sentEmails"] },
  { name: "System Admin",     icon: ShieldAlert,  color: "rose",    permissions: ["apiLogs", "backupRestore", "rateLimitSettings", "aiSettings", "loginOtpSettings", "googleDrive", "deletedItems", "dataRetention"] },
];

// Order Processing, Billing, and Dispatch are the only tabs where view
// access does NOT automatically grant edit rights — everywhere else (Model
// Pricing, Serials, Godown, FBF/FBA, Installations, Returns, Damaged,
// Warranty, Platform Fields, Master Data, Roles, Company/Platform Master,
// Users, Email) the tab's own view checkbox above already covers add/edit,
// so those no longer need a separate entry here. Only Delete (still
// flag-gated everywhere, see lib/auth.js) and these 4 protected edit-flags
// remain.
// These 5 tabs default their DELETE action to Admin-only at the API level
// (adminOnlyDelete in lib/auth.js, or returnsAuth.js's own bespoke check for
// Returns) with no way to delegate it — unlike every other tab covered by
// MASTER_EDIT_ENTRIES/FULL_CRUD_ENTRIES above, which already had a working
// allow_delete_<key> checkbox. Checking one of these grants delete for that
// specific non-Admin role instead of it being permanently impossible.
const ADMIN_ONLY_DELETE_ENTRIES = [
  { key: "allow_delete_orders",        label: "Delete Orders (before Billing)", icon: Trash2, group: "Orders" },
  { key: "allow_delete_returns",       label: "Delete Returns",           icon: Trash2, group: "Orders" },
  { key: "allow_delete_contracts",     label: "Delete Contracts",         icon: Trash2, group: "Admin & Analytics" },
  { key: "allow_delete_godownMaster",  label: "Delete Godown",            icon: Trash2, group: "Master Data" },
  { key: "allow_delete_warranty",      label: "Delete Warranty",          icon: Trash2, group: "Inventory" },
  { key: "allow_delete_fbfFbaMaster",  label: "Delete FBF/FBA Master",    icon: Trash2, group: "Master Data" },
];

export const EDIT_PERMISSIONS = [
  { key: "allow_create_order",          label: "Create Orders",             icon: Plus,         group: "Orders" },
  { key: "allow_edit_order_processing", label: "Edit Orders",               icon: ShoppingCart, group: "Orders" },
  { key: "allow_edit_billing",          label: "Edit Billing",              icon: Receipt,      group: "Orders" },
  { key: "allow_edit_dispatch",         label: "Edit Dispatch",             icon: Truck,        group: "Orders" },
  { key: "allow_approve_stock_transfer", label: "Approve C-S Transfers (receiving company)", icon: ArrowRightLeft, group: "Orders" },
  // Separate from the broad "Item Master" view permission (which already
  // covers editing variants/specs) — these two specifically gate the two
  // stock-adding actions inside a variant's row: registering serial numbers
  // (serialized items) and booking plain quantity (non-serialized items).
  // See app/Inventory/AddVariantSerial/route.js and
  // app/Inventory/AddVariantStock/route.js.
  { key: "allow_add_serial",              label: "Add Serial No. (Item Master)",       icon: Hash,        group: "Master Data" },
  { key: "allow_add_nonserialized_stock", label: "Add Stock Qty (Item Master)",        icon: PackagePlus, group: "Master Data" },
  { key: "allow_transfer_variant",        label: "Transfer Variant (Item Master)",     icon: ArrowRightLeft, group: "Master Data" },
  // Backs app/api/models/[id]/route.js's PUT (price + Dispatch's "Packaging
  // Cost & Dimensions" editor) — already the real server-side gate alongside
  // the "Model Pricing (Dispatch)" view permission, but had no checkbox here.
  { key: "allow_edit_models",             label: "Edit Model Pricing & Packaging",     icon: Package,     group: "Master Data" },
  // Selling Platform's own "Manage Fields" screen (custom extra fields per
  // platform) — already checked by PlatformMaster.jsx and the
  // app/api/admin/platforms/[id]/fields/* routes via
  // requirePermissionOrEditFlag(user, "platformMaster", "allow_manage_platform_fields", ...),
  // but had no checkbox here, so there was no way to actually grant it to a
  // non-Admin user. Needs the "Selling Platform" view permission too, to see
  // the page/link at all.
  { key: "allow_manage_platform_fields",  label: "Manage Platform Fields (Selling Platform)", icon: Globe, group: "Master Data" },
  // Stock In's Due Purchase Bill tab: entering stock before the bill arrives
  // and adding the bill details afterwards. See app/Inventory/UpdateDueBill.
  { key: "allow_due_purchase_bill",       label: "Due Purchase Bill (Stock In)",       icon: Receipt,     group: "Inventory" },
  // Everyone with the "Tasks" view permission can see and update tasks
  // assigned to them; this flag additionally lets them create/assign tasks
  // to other people. See app/api/tasks/route.js.
  { key: "allow_assign_tasks",            label: "Assign Tasks to Others",             icon: ListChecks,  group: "Admin & Analytics" },
  // Separate from allow_assign_tasks: a task's own creator can always edit/
  // delete it (see app/api/tasks/[id]/route.js), these two grant that on
  // EVERY task, not just ones this user created.
  { key: "allow_edit_tasks",              label: "Edit Any Task",                      icon: Pencil,      group: "Admin & Analytics" },
  { key: "allow_delete_tasks",            label: "Delete Any Task",                    icon: Trash2,      group: "Admin & Analytics" },
  // Credentials: the "Credentials" view permission shows the tab and each
  // entry's non-secret details; these two are separate on purpose — seeing
  // passwords (eye/copy/history) and adding/editing/deleting entries.
  { key: "allow_view_credential_passwords", label: "View Credential Passwords",       icon: Eye,         group: "Admin & Analytics" },
  // Daily Tasks: everyone with the tab keeps their own list; this lets someone
  // see EVERY user's daily tasks (the user-wise view). Admin always can.
  { key: "allow_view_all_daily_tasks",    label: "View Everyone's Daily Tasks",        icon: Eye,         group: "Admin & Analytics" },
  { key: "allow_manage_daily_task_setup", label: "Manage Daily Task Columns & Statuses", icon: ClipboardList, group: "Admin & Analytics" },
  { key: "allow_manage_credentials",    label: "Manage Credentials (Add/Edit/Delete)", icon: KeyRound,  group: "Admin & Analytics" },
  // Contract Workflow: set up the stages (Workflow Setup) and use the admin controls on the board (hold, skip, reassign, extend,
  // send back, cancel). Needs the "Contracts" view permission too, to see the board. Admin always can.
  { key: "allow_manage_workflow",       label: "Manage Contract Workflow (stages, hold, skip, reassign...)", icon: Workflow, group: "Admin & Analytics" },
  // Contract Groups: what a person with the "Contract Groups" view permission can DO in it. Admin always can.
  { key: "allow_group_create",  label: "Contract Groups: create groups, add contracts, import", icon: Layers, group: "Admin & Analytics" },
  { key: "allow_group_edit",    label: "Contract Groups: edit rows, percentages, name, columns, commission status", icon: Pencil, group: "Admin & Analytics" },
  { key: "allow_group_exclude", label: "Contract Groups: leave a contract out / include it again", icon: Layers, group: "Admin & Analytics" },
  { key: "allow_group_merge",   label: "Contract Groups: merge same-buyer groups", icon: Layers, group: "Admin & Analytics" },
  { key: "allow_group_export",  label: "Contract Groups: export to Excel / download the template", icon: Layers, group: "Admin & Analytics" },
  { key: "allow_group_delete",  label: "Contract Groups: delete a group", icon: Trash2, group: "Admin & Analytics" },
  { key: "allow_group_payment", label: "Contract Groups: mark commission as paid, revert a payment", icon: Receipt, group: "Admin & Analytics" },
  ...MASTER_EDIT_ENTRIES,
  ...FULL_CRUD_ENTRIES,
  ...ADMIN_ONLY_DELETE_ENTRIES,
];

export const INITIAL_FORM = {
  username: "", password: "", roleId: "", fullName: "", email: "", phone: "", userType: "employee",
};

// No role names are predefined, so colors can't be keyed by a fixed list —
// Admin gets a fixed identity, every other role name is hashed onto a small
// rotating palette so it still reads consistently across the app.
const ADMIN_CONFIG = { bg: "bg-indigo-100", text: "text-indigo-700", border: "border-indigo-200", dot: "bg-indigo-500", avatar: "bg-indigo-100 text-indigo-700 border-indigo-300" };
const ROLE_PALETTE = [
  { bg: "bg-sky-100",     text: "text-sky-700",     border: "border-sky-200",     dot: "bg-sky-500",     avatar: "bg-sky-100 text-sky-700 border-sky-300" },
  { bg: "bg-emerald-100", text: "text-emerald-700", border: "border-emerald-200", dot: "bg-emerald-500", avatar: "bg-emerald-100 text-emerald-700 border-emerald-300" },
  { bg: "bg-amber-100",   text: "text-amber-700",   border: "border-amber-200",   dot: "bg-amber-500",   avatar: "bg-amber-100 text-amber-700 border-amber-300" },
  { bg: "bg-violet-100",  text: "text-violet-700",  border: "border-violet-200",  dot: "bg-violet-500",  avatar: "bg-violet-100 text-violet-700 border-violet-300" },
  { bg: "bg-rose-100",    text: "text-rose-700",    border: "border-rose-200",    dot: "bg-rose-500",    avatar: "bg-rose-100 text-rose-700 border-rose-300" },
  { bg: "bg-teal-100",    text: "text-teal-700",    border: "border-teal-200",    dot: "bg-teal-500",    avatar: "bg-teal-100 text-teal-700 border-teal-300" },
];
const FALLBACK_CONFIG = { bg: "bg-slate-100", text: "text-slate-700", border: "border-slate-200", dot: "bg-slate-400", avatar: "bg-slate-100 text-slate-600 border-slate-200" };

export const roleConfigFor = (roleName) => {
  if (!roleName) return FALLBACK_CONFIG;
  if (roleName === "Admin") return ADMIN_CONFIG;
  let hash = 0;
  for (let i = 0; i < roleName.length; i++) hash = (hash * 31 + roleName.charCodeAt(i)) >>> 0;
  return ROLE_PALETTE[hash % ROLE_PALETTE.length];
};

export const GROUP_COLORS = {
  indigo:  { bg: "bg-indigo-50",  text: "text-indigo-700",  border: "border-indigo-200",  icon: "text-indigo-500",  header: "bg-indigo-50 border-indigo-100",   checked: "bg-indigo-600 text-white",  checkedCard: "bg-indigo-50/80 border-indigo-200 text-indigo-900" },
  violet:  { bg: "bg-violet-50",  text: "text-violet-700",  border: "border-violet-200",  icon: "text-violet-500",  header: "bg-violet-50 border-violet-100",   checked: "bg-violet-600 text-white",  checkedCard: "bg-violet-50/80 border-violet-200 text-violet-900" },
  sky:     { bg: "bg-sky-50",     text: "text-sky-700",     border: "border-sky-200",     icon: "text-sky-500",     header: "bg-sky-50 border-sky-100",         checked: "bg-sky-600 text-white",     checkedCard: "bg-sky-50/80 border-sky-200 text-sky-900" },
  emerald: { bg: "bg-emerald-50", text: "text-emerald-700", border: "border-emerald-200", icon: "text-emerald-500", header: "bg-emerald-50 border-emerald-100", checked: "bg-emerald-600 text-white", checkedCard: "bg-emerald-50/80 border-emerald-200 text-emerald-900" },
  amber:   { bg: "bg-amber-50",   text: "text-amber-700",   border: "border-amber-200",   icon: "text-amber-500",   header: "bg-amber-50 border-amber-100",     checked: "bg-amber-600 text-white",   checkedCard: "bg-amber-50/80 border-amber-200 text-amber-900" },
  rose:    { bg: "bg-rose-50",    text: "text-rose-700",    border: "border-rose-200",    icon: "text-rose-500",    header: "bg-rose-50 border-rose-100",       checked: "bg-rose-600 text-white",    checkedCard: "bg-rose-50/80 border-rose-200 text-rose-900" },
};
