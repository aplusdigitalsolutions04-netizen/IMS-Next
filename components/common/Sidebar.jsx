"use client";
import { savePrefs, onPrefsChange, getPrefs } from "@/lib/client/preferences";
import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Star, Search as SearchIcon, CornerDownLeft } from "lucide-react";
import { useAppData } from "@/lib/client/AppDataContext";
import {
  LayoutDashboard, MessageCircle, Bell, Truck, Factory, Workflow, Settings2, RotateCcw, FileText, Receipt,
  Package, Tags, Ruler, Link2, Layers, Wrench, Users as UsersIcon, History, User, Briefcase, ChevronDown,
  ShoppingCart, Warehouse, ChevronRight, PanelLeftClose, Settings, Camera, ShieldAlert, Mail, MailCheck, Box,
  Building2, Inbox, Send, UploadCloud, Ban, ArrowRightLeft, DatabaseBackup, ShieldHalf, Globe, HardDrive,
  Activity, Plus, PackageCheck, CheckCircle2, XCircle, Sparkles, Database, Tag, ShieldCheck, ListChecks, KeyRound, ClipboardList, BookOpen, Barcode, Trash2, HardHat, BarChart3, Clock, ShoppingBag, Store, FileSignature, LayoutList,
} from "lucide-react";
import { useCompany } from "@/lib/client/CompanyContext";
import api from "@/lib/client/apiClient";
import { mergeCustomPages, applyMenuPrefs } from "@/lib/client/customMenu";

/* =====================================================================================================================
   Sidebar menu configuration.
   One list per menu. Every entry has: id, label, icon, path, order, and either `permission` (a key for hasPermission),
   `adminOnly`, or nothing (always shown). An entry with `children` is a group: it is shown when at least one child is visible,
   which is exactly the old rule (the old code OR-ed the same permissions by hand). To change the sequence, change `order`
   (or move the entry). `section` is the small label above a block of entries in the full-width menu.
   The visibility rules below are the old ones, unchanged: nothing here widens who can see a page.
   ===================================================================================================================== */
export const MAIN_MENU = [
  { id: "dashboard", order: 10, label: "Dashboard", icon: LayoutDashboard, path: "/", permission: "dashboard", tab: "dashboard" },

  {
    id: "contracts", order: 20, section: "Sales & orders", label: "Contracts", icon: FileText, tab: "contracts",
    children: [
      { id: "contracts-upload", label: "Upload Contract", icon: UploadCloud, path: "/contracts/upload", permission: "contracts", exact: true },
      { id: "contracts-list", label: "Saved Contracts", icon: FileText, path: "/contracts", permission: "contracts", exact: true },
      { id: "contractWorkflow", label: "Contract Workflow", icon: Workflow, path: "/contractWorkflow", permission: "contracts" },
      { id: "contracts-cancelled", label: "Cancelled Contracts", icon: Ban, path: "/contracts/cancelled", permission: "contracts", exact: true },
    ],
  },
  {
    id: "orders", order: 40, label: "Order Processing", icon: ShoppingCart,
    children: [
      { id: "orderTracking", label: "Order Processing", icon: Package, permission: "orders" },
      { id: "dispatch", label: "Dispatch", icon: Truck, permission: "dispatch" },
      { id: "shippingCheck", label: "Freight Check", icon: Truck, permission: "dispatch" },
    ],
  },
  { id: "billing", order: 50, label: "Billing", icon: Receipt, path: "/billing", permission: "billing" },
  { id: "businessReports", order: 65, label: "Business Reports", icon: BarChart3, path: "/businessReports", permission: "reports" },
  { id: "orderTimeline", order: 60, label: "Order Timeline", icon: History, path: "/orderTimeline", permission: "orderTimeline" },
  {
    id: "operations", order: 70, label: "Returns & Installations", icon: RotateCcw,
    children: [
      { id: "returns", label: "Returns", icon: RotateCcw, permission: "returns" },
      { id: "damaged", label: "Damaged", icon: Bell, permission: "damage" },
      { id: "installations", label: "Installations", icon: Wrench, permission: "installation" },
    ],
  },

  {
    id: "inventory", order: 90, section: "Stock", label: "Inventory", icon: Warehouse,
    children: [
      { id: "stockCheck", label: "Stock Check", icon: Package, permission: "stockCheck" },
      { id: "currentStock", label: "Current Stock", icon: Package, permission: "stat_current_stock" },
      { id: "stockIn", label: "Stock In", icon: Truck, permission: "stat_stock_in" },
      { id: "fbfFbaManagement", label: "FBF / FBA Stock", icon: Package, permission: "fbfFbaManagement" },
      { id: "godownTransfer", label: "Godown Transfer", icon: ArrowRightLeft, permission: "godownTransfer" },
      { id: "vendorLedger", label: "Vendor Ledger", icon: Receipt, permission: "vendorLedger" },
      { id: "lowStockAlerts", label: "Low Stock Alerts", icon: ShieldAlert, permission: "lowStockAlerts" },
      { id: "stockAudit", label: "Stock Audit", icon: History, permission: "stockAudit" },
    ],
  },
  {
    id: "stockTransfer", order: 100, label: "C-S Transfer", icon: ArrowRightLeft,
    children: [
      { id: "stockTransferSent", label: "Sent by us", icon: Send, permission: "stockTransfer" },
      { id: "stockTransferBilling", label: "C-S Billing", icon: Receipt, permission: "billing" },
      { id: "stockTransferIncoming", label: "Coming to us", icon: Inbox, permission: "stockTransfer" },
    ],
  },
  {
    id: "ecommerce", order: 110, label: "E-commerce", icon: ShoppingBag,
    children: [
      { id: "ecomUploads", label: "Daily Uploads", icon: UploadCloud, permission: "ecomUploads" },
      { id: "ecomShipments", label: "Shipments", icon: Package, permission: "ecomShipments" },
      { id: "ecomPickList", label: "Pick List", icon: ClipboardList, permission: "ecomPickList" },
      { id: "ecomStockOut", label: "Stock Out", icon: Receipt, permission: "ecomStockOut" },
      { id: "ecomScan", label: "Scan", icon: Barcode, permission: "ecomScan" },
      { id: "ecomReturns", label: "Returns", icon: RotateCcw, permission: "ecomReturns" },
      { id: "ecomSkuMaster", label: "SKU Master", icon: Tags, permission: "ecomSkuMaster" },
      { id: "ecomReasons", label: "Reason Master", icon: ListChecks, permission: "ecomReasons" },
      { id: "ecomCarrierStatus", label: "Return Status Master", icon: ListChecks, permission: "ecomCarrierStatus" },
    ],
  },

  {
    id: "work", order: 120, section: "Workspace", label: "Work", icon: ListChecks,
    children: [
      { id: "dailyTasks", label: "Daily Tasks", icon: ClipboardList, permission: "dailyTasks" },
      { id: "tasks", label: "Tasks", icon: ListChecks, permission: "tasks" },
      { id: "credentials", label: "Credentials", icon: KeyRound, permission: "credentials" },
    ],
  },
  { id: "warranty", order: 122, label: "Warranty Certs", icon: ShieldAlert, path: "/warranty", permission: "warranty" },
  { id: "quotations", order: 124, label: "Quotations", icon: FileSignature, path: "/quotations", permission: "quotations" },
  {
    id: "mainEmail", order: 130, label: "Email", icon: Mail,
    children: [
      { id: "sentEmails", label: "Sent Emails", icon: Send, permission: "sentEmails" },
      { id: "emailInbox", label: "Email Inbox", icon: Inbox, permission: "emailInbox" },
      { id: "mailApprovals", label: "Mails to approve", icon: MailCheck, permission: "sentEmails" },
    ],
  },
  {
    id: "shopify", order: 112, label: "Shopify", icon: Store,
    children: [
      { id: "shopifyAll", label: "All Orders", icon: ListChecks, path: "/shopifyOrders/all", exact: true, permission: "shopifyOrders" },
      { id: "shopifyOrders", label: "New Orders", icon: Inbox, path: "/shopifyOrders", exact: true, permission: "shopifyOrders" },
      { id: "shopifyAccepted", label: "Accepted (Stock out)", icon: PackageCheck, path: "/shopifyOrders/accepted", exact: true, permission: "shopifyOrders" },
      { id: "shopifyDispatched", label: "Dispatched", icon: Truck, path: "/shopifyOrders/dispatched", exact: true, permission: "shopifyOrders" },
      { id: "shopifyDelivered", label: "Delivered", icon: CheckCircle2, path: "/shopifyOrders/delivered", exact: true, permission: "shopifyOrders" },
      { id: "shopifyRejected", label: "Rejected", icon: Ban, path: "/shopifyOrders/rejected", exact: true, permission: "shopifyOrders" },
      { id: "shopifyCancelled", label: "Cancelled", icon: XCircle, path: "/shopifyOrders/cancelled", exact: true, permission: "shopifyOrders" },
      { id: "shopifyStores", label: "Shopify Stores", icon: Tags, path: "/shopifyStores", adminOnly: true },
    ],
  },
  { id: "whatsapp", order: 140, label: "WhatsApp", icon: MessageCircle, path: "/whatsapp", adminOnly: true },

  {
    id: "masters", order: 150, section: "Set-up", label: "Masters", icon: Package,
    children: [
      { id: "categoryMaster", label: "Category Master", icon: Tags, permission: "stat_category" },
      { id: "brandMaster", label: "Brand Master", icon: Tag, permission: "stat_brand" },
      { id: "categoryBrandMapping", label: "Cate-Brand Mapping", icon: Link2, permission: "stat_mapping" },
      { id: "unitMaster", label: "Unit Master", icon: Ruler, permission: "stat_unit" },
      { id: "itemMaster", label: "Item Master", icon: Package, permission: "stat_item" },
      { id: "comboMaster", label: "Combos Master", icon: Layers, permission: "stat_combo" },
      { id: "vendorMaster", label: "Vendor Master", icon: Building2, permission: "stat_vendor" },
      { id: "godownMaster", label: "Godown Master", icon: Warehouse, permission: "godownMaster" },
      { id: "fbfFbaMaster", label: "FBF / FBA Master", icon: Box, permission: "fbfFbaMaster" },
    ],
  },
  {
    id: "oemGroups", order: 160, label: "OEM & Groups", icon: Factory,
    children: [
      { id: "oemMaster", label: "OEM Master", icon: Factory, permission: "clientMaster" },
      { id: "installerMaster", label: "Installer Master", icon: HardHat, permission: "clientMaster" },
      { id: "vendorDirectory", label: "Vendor Details", icon: UsersIcon, permission: "vendorDirectory" },
      { id: "contracts-groups", label: "Contract Groups", icon: Layers, path: "/contracts/groups", permission: "contractGroups", exact: true },
    ],
  },
];

// The Settings button at the foot of the full menu (always shown)
const SETTINGS_BUTTON = { id: "settings", label: "Settings", icon: Settings, path: "/profile" };

export const SETTINGS_MENU = [
  {
    id: "myAccount", order: 10, label: "My Account", icon: User,
    children: [
      { id: "profile", label: "My Profile", icon: User, path: "/profile" },
      { id: "preferences", label: "My Preferences", icon: Settings2, path: "/preferences" },
      { id: "userGuide", label: "User Guide", icon: BookOpen, path: "/userGuide" },
    ],
  },
  {
    id: "setup", order: 30, label: "Setup", icon: Settings2,
    children: [
      { id: "dashboardPhoto", label: "Dashboard Settings", icon: Camera, path: "/dashboardPhoto", permission: "dash_bannerPhoto" },
      { id: "dayFilterSettings", label: "Time Filter", icon: Clock, path: "/dayFilterSettings", adminOnly: true },
      { id: "contractWorkflowSetup", label: "Workflow Setup", icon: Settings2, path: "/contractWorkflowSetup", permission: "contracts" },
      { id: "stockCheckSetup", label: "Stock Check Setup", icon: Package, path: "/stockCheckSetup", adminOnly: true },
      { id: "customPagesSetup", label: "Custom Pages", icon: LayoutList, adminOnly: true },
      { id: "aiSettings", label: "AI Settings", icon: Sparkles, permission: "aiSettings" },
    ],
  },
  {
    id: "master", order: 40, label: "Master", icon: Database,
    children: [
      { id: "companyMaster", label: "Company Master", icon: Building2, permission: "companyMaster" },
      { id: "platformMaster", label: "Selling Platforms", icon: Globe, permission: "platformMaster" },
      { id: "clientMaster", label: "Client Master", icon: UsersIcon, permission: "clientMaster" },
      { id: "carePackMaster", label: "Care Pack", icon: ShieldCheck, permission: "carePackMaster" },
      { id: "brandWarranty", label: "Brand Warranty", icon: ShieldAlert, permission: "warranty" },
    ],
  },
  {
    id: "shipping", order: 45, label: "Shipping", icon: Truck,
    children: [
      { id: "deliveryPartnerMaster", label: "Delivery Partners", icon: Truck, permission: "deliveryPartnerMaster" },
      { id: "courierSettings", label: "Courier Settings", icon: Truck, permission: "deliveryPartnerMaster" },
      { id: "courierAccounts", label: "Courier Accounts", icon: Truck, adminOnly: true },
      { id: "delhiveryLog", label: "Delhivery Log", icon: Activity, adminOnly: true },
    ],
  },
  {
    id: "user", order: 50, label: "User", icon: UsersIcon,
    children: [
      { id: "users", label: "User Management", icon: UsersIcon, permission: "users" },
      { id: "roles", label: "Manage Roles", icon: Briefcase, permission: "roles" },
      { id: "newUserWelcome", label: "New User Welcome", icon: UsersIcon, adminOnly: true },
      { id: "userActivity", label: "User Activity", icon: History, permission: "userActivity" },
      { id: "auditTrail", label: "Audit Trail", icon: ShieldCheck, permission: "auditTrail" },
    ],
  },
  {
    id: "email", order: 60, label: "Email", icon: Mail,
    children: [
      { id: "emailAccounts", label: "Email Accounts", icon: Mail, permission: "emailAccounts" },
      { id: "emailTemplates", label: "Email Templates", icon: FileText, permission: "emailTemplates" },
      { id: "dispatchMails", label: "Dispatch Mails", icon: Truck, permission: "emailTemplates" },
    ],
  },
  { id: "notifications", order: 80, label: "Notifications", icon: Bell, path: "/notifications", permission: "notifications" },
  {
    id: "admin", order: 100, label: "Security & Logs", icon: ShieldAlert,
    children: [
      { id: "apiLogs", label: "API Logs", icon: ShieldAlert, permission: "apiLogs" },
      { id: "rateLimitSettings", label: "Rate Limiting", icon: ShieldHalf, permission: "rateLimitSettings" },
      { id: "loginOtpSettings", label: "Login OTP", icon: KeyRound, permission: "loginOtpSettings" },
    ],
  },
  {
    id: "adminData", order: 110, label: "Data & Backup", icon: DatabaseBackup,
    children: [
      { id: "backupRestore", label: "Backup & Restore", icon: DatabaseBackup, permission: "backupRestore" },
      { id: "googleDrive", label: "Google Drive", icon: HardDrive, permission: "googleDrive" },
      { id: "deletedItems", label: "Deleted Items", icon: RotateCcw, permission: "deletedItems" },
      { id: "dataRetention", label: "Data Retention", icon: Trash2, permission: "dataRetention" },
    ],
  },
];

// The pages that open the Settings sidebar (same list as before)
const SETTINGS_TABS = ["delhiveryLog", "brandWarranty", "contractWorkflowSetup", "dashboardPhoto", "dayFilterSettings", "stockCheckSetup", "companyMaster", "users", "roles", "newUserWelcome", "userActivity", "auditTrail", "profile", "preferences", "userGuide", "settings", "notifications", "warrantyEmail", "emailAccounts", "emailTemplates", "dispatchMails", "courierSettings", "courierAccounts", "customPagesSetup", "apiLogs", "backupRestore", "rateLimitSettings", "aiSettings", "loginOtpSettings", "platformMaster", "deliveryPartnerMaster", "clientMaster", "carePackMaster", "googleDrive", "deletedItems", "dataRetention"];

const byOrder = (a, b) => a.order - b.order;
// Which section label each main-menu entry sits under (an entry without `section` continues the one above it), so a label stays
// even when the entry that carries it is hidden for this user.
const SECTION_OF = (() => {
  const map = {};
  let current = null;
  [...MAIN_MENU].sort(byOrder).forEach((e) => { if (e.section) current = e.section; map[e.id] = current; });
  return map;
})();
const childPath = (c) => c.path || `/${c.id}`;

// forceExpanded: used inside the phone menu, where the narrow icon-only mode and its collapse button make no sense.
export default function Sidebar({ currentUser, isAdmin, hasPermission = () => false, forceExpanded = false }) {
  const pathname = usePathname();
  // The menu is a slim icon strip. It opens over the page while the mouse is on it, and closes when the mouse leaves, so the page keeps
  // the width. The arrow button keeps it open ("pinned"); that choice is remembered in this browser.
  const [pinned, setPinnedState] = useState(false);
  // The slim strip never opens the whole menu on hover any more: its icons show their pages (or just their name) in a small card beside it.
  const [fly, setFly] = useState(null); // { id, top } of the icon whose card is showing
  const flyTimer = useRef(null);
  useEffect(() => { try { if (localStorage.getItem("ims_sidebar_pinned") === "1") setPinnedState(true); } catch { /* private window */ } }, []);
  // My Preferences > "Keep the sidebar open" changes this while the app is open
  useEffect(() => onPrefsChange((p) => { if (typeof p?.sidebarPinned === "boolean") setPinnedState(p.sidebarPinned); }), []);
  const setPinned = (v) => { setPinnedState(v); try { localStorage.setItem("ims_sidebar_pinned", v ? "1" : "0"); } catch { /* ignore */ } savePrefs({ sidebarPinned: !!v }).catch(() => {}); };
  const { activeCompany } = useCompany();
  const router = useRouter();
  const { setGlobalSearch } = useAppData();
  // Starred pages (My Preferences, kept per user) and the Ctrl+K command bar
  const [favIds, setFavIds] = useState([]);
  useEffect(() => { const f = getPrefs().favourites; if (Array.isArray(f)) setFavIds(f); }, []);
  useEffect(() => onPrefsChange((p) => setFavIds(Array.isArray(p?.favourites) ? p.favourites : [])), []);
  const toggleFav = (id) => {
    const next = favIds.includes(id) ? favIds.filter((x) => x !== id) : [...favIds, id].slice(0, 12);
    setFavIds(next);
    savePrefs({ favourites: next }).catch(() => {});
  };
  // My Preferences > Arrange my menu
  const [menuPrefs, setMenuPrefs] = useState({});
  useEffect(() => { const p = getPrefs(); setMenuPrefs({ menuOrder: p.menuOrder, menuHidden: p.menuHidden }); }, []);
  useEffect(() => onPrefsChange((p) => setMenuPrefs({ menuOrder: p?.menuOrder, menuHidden: p?.menuHidden })), []);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteQuery, setPaletteQuery] = useState("");
  const [paletteIdx, setPaletteIdx] = useState(0);
  const paletteInputRef = useRef(null);
  useEffect(() => {
    if (forceExpanded) return undefined; // the phone menu has no keyboard
    const onKey = (ev) => {
      if ((ev.ctrlKey || ev.metaKey) && String(ev.key).toLowerCase() === "k") { ev.preventDefault(); setPaletteOpen((o) => !o); setPaletteQuery(""); setPaletteIdx(0); }
      else if (ev.key === "Escape") setPaletteOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [forceExpanded]);
  useEffect(() => { if (paletteOpen) setTimeout(() => paletteInputRef.current?.focus(), 30); }, [paletteOpen]);
  // Quotations is switched on per company (Company Master > Edit company > Features): the menu entry shows only inside the companies that have it.
  // Until an Admin has switched it on anywhere, only Admins see it (the page tells them how).
  const [quotationFirms, setQuotationFirms] = useState(undefined); // undefined = still loading, [] = no company has it yet
  const wantsQuotations = !!hasPermission("quotations");
  useEffect(() => {
    if (!wantsQuotations) return undefined;
    let live = true;
    const load = async () => { try { const r = await api.get("/quotations/firm"); if (live) setQuotationFirms(r.data.firmGuids || []); } catch { if (live) setQuotationFirms([]); } };
    load();
    window.addEventListener("quotation-firm-changed", load);
    return () => { live = false; window.removeEventListener("quotation-firm-changed", load); };
  }, [wantsQuotations]);
  // Shopify is switched on per company too (Company Master > Edit company > Features)
  const [shopifyFirms, setShopifyFirms] = useState(undefined);
  const wantsShopify = !!(hasPermission("shopifyOrders") || isAdmin);
  useEffect(() => {
    if (!wantsShopify) return undefined;
    let live = true;
    const load = async () => { try { const r = await api.get("/shopify/firm"); if (live) setShopifyFirms(r.data.firmGuids || []); } catch { if (live) setShopifyFirms([]); } };
    load();
    window.addEventListener("shopify-firm-changed", load);
    return () => { live = false; window.removeEventListener("shopify-firm-changed", load); };
  }, [wantsShopify]);
  const shopifyOn = shopifyFirms === undefined ? false : shopifyFirms.includes(activeCompany?.guid) || (!shopifyFirms.length && !!isAdmin);
  const quotationsOn = quotationFirms === undefined ? false : quotationFirms.length ? quotationFirms.includes(activeCompany?.guid) : !!isAdmin;
  // No fallback to a fixed image here on purpose: a company without its own logo must not show another company's logo.
  const logoSrc = activeCompany?.logoFilename ? `/uploads/${activeCompany.logoFilename}` : null;
  const [expandedMenus, setExpandedMenus] = useState({});
  const [customPages, setCustomPages] = useState([]);
  useEffect(() => {
    let live = true;
    const load = async () => { try { const r = await api.get("/custom-pages"); if (live) setCustomPages(r.data.pages || []); } catch { if (live) setCustomPages([]); } };
    load();
    window.addEventListener("custom-pages-changed", load);
    return () => { live = false; window.removeEventListener("custom-pages-changed", load); };
  }, [activeCompany?.guid]);

  const activeTab = pathname.split("/")[1] || "dashboard";

  // ---- visibility (the old rules)
  const allowed = (e) => (e.adminOnly ? !!isAdmin : e.permission ? hasPermission(e.permission) : true) && (e.id !== "quotations" || quotationsOn) && (!String(e.id).startsWith("shopify") || shopifyOn);
  const visibleChildren = (e) => (e.children || []).filter(allowed);
  const visible = (e) => (e.children ? visibleChildren(e).length > 0 : allowed(e));
  // The pages an Admin designed in Custom Pages (only the ones this person may open come back from the server) form one more group.
  const fullMainMenu = applyMenuPrefs(mergeCustomPages(MAIN_MENU, customPages), menuPrefs);
  const fullSettingsMenu = applyMenuPrefs(SETTINGS_MENU, menuPrefs);
  const mainVisible = fullMainMenu.filter(visible).sort(byOrder);
  const settingsVisible = fullSettingsMenu.filter(visible).sort(byOrder);
  // Every page this person can open, as a flat list: for the stars and for the command bar.
  const flatPages = (menu, area) => {
    const out = [];
    menu.forEach((e) => {
      if (e.children) visibleChildren(e).forEach((c) => out.push({ id: c.id, label: c.label, icon: c.icon, path: childPath(c), group: e.label, area }));
      else out.push({ id: e.id, label: e.label, icon: e.icon, path: e.path || `/${e.id}`, group: "", area });
    });
    return out;
  };
  const mainPages = flatPages(mainVisible, "main");
  const allPages = [...mainPages, ...flatPages(settingsVisible, "settings")];
  const favPages = favIds.map((id) => mainPages.find((l) => l.id === id)).filter(Boolean);
  const pageActive = (l) => (l.path === "/" ? pathname === "/" : pathname === l.path || pathname.startsWith(`${l.path}/`));
  const goTo = (path) => { setPaletteOpen(false); router.push(path); };
  const pq = paletteQuery.trim().toLowerCase();
  const paletteHits = (pq ? allPages.filter((l) => `${l.label} ${l.group}`.toLowerCase().includes(pq)) : [...favPages, ...allPages.filter((l) => !favIds.includes(l.id))]).slice(0, 9);
  const paletteRows = [...paletteHits.map((l) => ({ key: l.id, page: l })), ...(pq.length >= 3 ? [{ key: "__search", search: paletteQuery.trim() }] : [])];
  const runPalette = (row) => {
    if (!row) return;
    if (row.page) goTo(row.page.path);
    else { setPaletteOpen(false); setGlobalSearch(row.search); }
  };

  // ---- active state
  const childActive = (c) => (c.exact ? pathname === childPath(c) || (c.id === "shopifyOrders" && pathname === "/shopifyOrders/create") : activeTab === c.id);
  // A page can share its first path word with another group (Contract Groups is /contracts/groups but lives in OEM & Groups): the group
  // that lists the page itself wins over a group that only matches by the path's first word.
  const exactOwner = (menu) => menu.find((g) => g.children && g.children.some((c) => c.exact && pathname === childPath(c)));
  const entryActive = (e) => {
    if (!e.children) return (e.tab || e.id) === activeTab;
    const owner = exactOwner(SETTINGS_TABS.includes(activeTab) ? fullSettingsMenu : fullMainMenu);
    if (owner && owner.id !== e.id) return false;
    return (e.tab ? activeTab === e.tab : false) || e.children.some(childActive);
  };

  // Only one group is open at a time. Landing on (or reloading) a page opens the group it lives in.
  const toggleGroup = (id) => setExpandedMenus((prev) => (prev[id] ? {} : { [id]: true }));
  const groupOfActive = () => {
    const menu = SETTINGS_TABS.includes(activeTab) ? fullSettingsMenu : fullMainMenu;
    const hit = menu.find((e) => e.children && visible(e) && entryActive(e));
    return hit ? hit.id : null;
  };
  const [syncedPath, setSyncedPath] = useState(null);
  if (syncedPath !== pathname) {
    setSyncedPath(pathname);
    const g = groupOfActive();
    if (g) setExpandedMenus({ [g]: true });
  }

  const renderLogo = (small) => (logoSrc ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={logoSrc} alt="Company Logo" className={`${small ? "h-8" : forceExpanded ? "h-10" : "h-11"} w-auto object-contain logo-invert`} />
  ) : (
    <div className={`${small ? "h-8 w-8" : "h-11 w-11"} rounded-xl bg-slate-100 flex items-center justify-center`} title="No logo uploaded">
      <Building2 size={small ? 16 : 22} className="text-slate-300" />
    </div>
  ));

  // ---------------------------------------------------------------------------------- collapsed (icons only)
  // One light bubble sits behind the active icon and slides to the next one when the page changes. It is placed from the real
  // position of the active icon, so the section dividers and a scrolled menu do not throw it off.
  const railNavRef = useRef(null);
  const bubbleRef = useRef(null);
  const showRail = !pinned;
  useEffect(() => {
    const nav = railNavRef.current, bubble = bubbleRef.current;
    if (!showRail || !nav || !bubble) return;
    const place = () => {
      const el = nav.querySelector('[data-active="true"]');
      if (!el) { bubble.style.opacity = "0"; return; }
      const first = !bubble.dataset.placed;
      if (first) bubble.style.transition = "none"; // the first placement is not animated, only later moves are
      bubble.style.opacity = "1";
      bubble.style.transform = `translateY(${el.offsetTop}px)`;
      if (first) { void bubble.offsetHeight; bubble.style.transition = ""; bubble.dataset.placed = "1"; }
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [showRail, pathname, mainVisible.length, settingsVisible.length]);
  const showFly = (id, el) => {
    clearTimeout(flyTimer.current);
    const r = el.getBoundingClientRect();
    setFly({ id, top: r.top + r.height / 2, left: r.right + 12 });
  };
  const hideFly = () => { clearTimeout(flyTimer.current); flyTimer.current = setTimeout(() => setFly(null), 140); };
  useEffect(() => () => clearTimeout(flyTimer.current), []);

  // On the Settings pages the strip lists the Settings groups instead, with a way back to the dashboard.
  const inSettings = SETTINGS_TABS.includes(activeTab);
  const railItems = inSettings ? settingsVisible : mainVisible;
  const flyEntry = fly ? railItems.find((x) => x.id === fly.id) : null;

  const rail = (
    <aside className="sb-rail h-full w-20 flex flex-col items-center py-2">
      <div className="sb-pill relative flex flex-col items-center w-16 flex-1 min-h-0 rounded-[32px] py-3">
        <div className="sb-pill-logo mb-3">{renderLogo(true)}</div>
        <nav ref={railNavRef} className="sb-nav relative flex-1 flex flex-col items-center gap-2 overflow-y-auto w-full px-[9px] py-1" aria-label={inSettings ? "Settings menu" : "Main menu"}>
          <span ref={bubbleRef} className="sb-bubble" aria-hidden="true" />
          {inSettings && (
            <div className="contents" onMouseEnter={(ev) => showFly("__back", ev.currentTarget.firstChild)} onMouseLeave={hideFly}>
              <Link href="/" aria-label="Back to Dashboard" data-active={false} className="sb-icon"><LayoutDashboard size={21} /></Link>
            </div>
          )}
          {!inSettings && favPages.length > 0 && (
            <div className="contents" onMouseEnter={(ev) => showFly("__fav", ev.currentTarget.firstChild)} onMouseLeave={hideFly}>
              <button type="button" onClick={(ev) => showFly("__fav", ev.currentTarget)} aria-label="Favourites" aria-haspopup="true" data-active={false} className="sb-icon"><Star size={21} /></button>
            </div>
          )}
          {railItems.map((e, i) => {
            const active = entryActive(e);
            const prev = railItems[i - 1];
            const divider = !inSettings && prev && SECTION_OF[e.id] !== SECTION_OF[prev.id] ? <div key={`d-${e.id}`} className="h-px w-6 sb-pill-line shrink-0" aria-hidden="true" /> : null;
            const icon = <e.icon size={21} />;
            return (
              <React.Fragment key={e.id}>
                {divider}
                <div className="contents" onMouseEnter={(ev) => showFly(e.id, ev.currentTarget.firstChild)} onMouseLeave={hideFly} onFocus={(ev) => showFly(e.id, ev.currentTarget.firstChild)}>
                  {e.children ? (
                    <button type="button" onClick={(ev) => showFly(e.id, ev.currentTarget)} aria-label={e.label} aria-haspopup="true" data-active={active} className="sb-icon">{icon}</button>
                  ) : (
                    <Link href={e.path || `/${e.id}`} aria-label={e.label} data-active={active} className="sb-icon">{icon}</Link>
                  )}
                </div>
              </React.Fragment>
            );
          })}
          {!inSettings && <>
            <div className="h-px w-6 sb-pill-line shrink-0" aria-hidden="true" />
            <div className="contents" onMouseEnter={(ev) => showFly("__settings", ev.currentTarget.firstChild)} onMouseLeave={hideFly}>
              <Link href={SETTINGS_BUTTON.path} aria-label="Settings" data-active={SETTINGS_TABS.includes(activeTab)} className="sb-icon"><Settings size={21} /></Link>
            </div>
          </>}
        </nav>
        <button type="button" onClick={() => setPinned(true)} title="Keep the menu open" aria-label="Keep the menu open"
          className="sb-pill-pin mt-2 p-2 rounded-full">
          <ChevronRight size={18} />
        </button>
      </div>
      {fly && (
        fly.id === "__fav" ? (
          <div className="sb-fly" style={{ top: fly.top, left: fly.left }} onMouseEnter={() => clearTimeout(flyTimer.current)} onMouseLeave={hideFly} role="menu" aria-label="Favourites">
            <div className="sb-fly-head">Favourites</div>
            {favPages.map((l) => (
              <Link key={l.id} href={l.path} role="menuitem" data-active={pageActive(l)} onClick={() => setFly(null)} className="sb-fly-item">
                <l.icon size={16} className="shrink-0" /> <span className="truncate">{l.label}</span>
              </Link>
            ))}
          </div>
        ) : flyEntry?.children ? (
          <div className="sb-fly" style={{ top: fly.top, left: fly.left }} onMouseEnter={() => clearTimeout(flyTimer.current)} onMouseLeave={hideFly} role="menu" aria-label={flyEntry.label}>
            <div className="sb-fly-head">{flyEntry.label}</div>
            {visibleChildren(flyEntry).map((c) => (
              <Link key={c.id} href={childPath(c)} role="menuitem" data-active={childActive(c)} onClick={() => setFly(null)} className="sb-fly-item">
                <c.icon size={16} className="shrink-0" /> <span className="truncate">{c.label}</span>
              </Link>
            ))}
          </div>
        ) : (
          <div className="sb-fly sb-fly-tip" style={{ top: fly.top, left: fly.left }} role="tooltip">
            {fly.id === "__back" ? "Back to Dashboard" : fly.id === "__settings" ? "Settings" : flyEntry?.label}
          </div>
        )
      )}
    </aside>
  );

  // The open menu has the same blue pill look as the slim strip, so hovering does not change the style.
  const fullCls = forceExpanded
    ? "sb-full sb-full-pill flex flex-col w-64 h-full shrink-0"
    : "sb-full sb-full-pill flex flex-col m-2 h-[calc(100%-16px)] w-[calc(100%-16px)] rounded-[32px] shrink-0 overflow-hidden";

  // Back to the slim strip once the menu has been kept open (the same choice is in My Preferences > Keep the sidebar open).
  const collapseBtn = forceExpanded ? null : (
    <button type="button" onClick={() => setPinned(false)} className="sb-item" title="Switch back to the slim menu">
      <PanelLeftClose size={18} className="shrink-0" /> <span>Collapse menu</span>
    </button>
  );

  // ---------------------------------------------------------------------------------- full-width pieces
  const renderLink = (e, isChild = false) => {
    const active = isChild ? childActive(e) : entryActive(e);
    const href = e.path || `/${e.id}`;
    const link = (
      <Link href={href} data-active={active} aria-current={active ? "page" : undefined} className={isChild ? "sb-item sb-child" : "sb-item"}>
        <e.icon size={isChild ? 14 : 18} className="shrink-0" /> <span className="min-w-0 truncate" title={e.label}>{e.label}</span>
      </Link>
    );
    if (inSettings) return React.cloneElement(link, { key: e.id });
    const on = favIds.includes(e.id);
    return (
      <div key={e.id} className="sb-row">
        {link}
        <button type="button" className="sb-star" data-on={on} aria-pressed={on} aria-label={on ? `Remove ${e.label} from favourites` : `Add ${e.label} to favourites`} title={on ? "Remove from favourites" : "Add to favourites"}
          onClick={(ev) => { ev.preventDefault(); ev.stopPropagation(); toggleFav(e.id); }}><Star size={13} /></button>
      </div>
    );
  };

  const renderGroup = (e) => {
    const open = !!expandedMenus[e.id];
    const active = entryActive(e);
    return (
      <div key={e.id}>
        <button type="button" onClick={() => toggleGroup(e.id)} aria-expanded={open} data-active={active && !open} data-open={open} className="sb-item sb-group">
          <e.icon size={18} className="shrink-0" /> <span className="min-w-0 flex-1 truncate text-left" title={e.label}>{e.label}</span>
          <ChevronDown size={15} className={`sb-chevron shrink-0 ${open ? "sb-chevron-open" : ""}`} />
        </button>
        <div className="sb-collapse" data-open={open}>
          <div className="sb-collapse-inner" inert={!open}>
            <div className="sb-children">{visibleChildren(e).map((c) => renderLink(c, true))}</div>
          </div>
        </div>
      </div>
    );
  };

  const renderMenu = (items, withSections) => {
    let last = null;
    return items.map((e) => {
      const section = withSections ? SECTION_OF[e.id] : null;
      const label = section && section !== last ? section : null;
      if (withSections) last = section;
      return (
        <React.Fragment key={e.id}>
          {label && <div className="sb-section">{label}</div>}
          {e.children ? renderGroup(e) : renderLink(e)}
        </React.Fragment>
      );
    });
  };

  const renderHeader = (children) => (
    <>
      <div className={`${forceExpanded ? "p-2" : "px-4 pt-4 pb-3"} flex items-center justify-between`}>
        <div className="flex flex-col items-center justify-center flex-1"><div className="sb-logo-card">{renderLogo(false)}</div></div>
      </div>
      {children}
    </>
  );

  // ---------------------------------------------------------------------------------- Settings menu
  const settingsMenu = () => {
    return (
      <aside className={`${fullCls} animate-sidebar-in`}>
        {renderHeader(
          <>
            {!forceExpanded && <div className="px-4 pb-3 sb-brand-title text-center">Inventory Management</div>}
            <div className="px-4 py-2.5 flex items-center gap-2.5 border-y border-slate-100">
              <Settings size={17} className="sb-brand-text" />
              <span className="font-semibold text-[15px] sb-brand-text">Settings</span>
            </div>
          </>
        )}
        <nav className="sb-nav flex-1 px-2 py-2 flex flex-col overflow-y-auto gap-1 min-h-0" aria-label="Settings menu">
          {renderMenu(settingsVisible, false)}
        </nav>
        <div className="shrink-0 px-2 pb-2 border-t border-slate-100 pt-2">
          <Link href="/" className="sb-item"><LayoutDashboard size={18} className="shrink-0" /> <span>Back to Dashboard</span></Link>
          {collapseBtn}
        </div>
      </aside>
    );
  };

  // ---------------------------------------------------------------------------------- main menu
  const mainMenu = () => (
    <aside className={fullCls}>
      {renderHeader(!forceExpanded && <div className="px-4 pb-3 sb-brand-title text-center">Inventory Management</div>)}
      <nav className="sb-nav flex-1 px-2 pb-3 flex flex-col overflow-y-auto gap-1 min-h-0 border-t border-slate-100 pt-2" aria-label="Main menu">
        {favPages.length > 0 && (
          <>
            <div className="sb-section">Favourites</div>
            {favPages.map((l) => (
              <div key={`fav-${l.id}`} className="sb-row">
                <Link href={l.path} data-active={pageActive(l)} className="sb-item"><l.icon size={18} className="shrink-0" /> <span className="min-w-0 truncate" title={l.label}>{l.label}</span></Link>
                <button type="button" className="sb-star" data-on="true" aria-pressed="true" aria-label={`Remove ${l.label} from favourites`} title="Remove from favourites" onClick={() => toggleFav(l.id)}><Star size={13} /></button>
              </div>
            ))}
          </>
        )}
        {renderMenu(mainVisible, true)}
      </nav>
      <div className="shrink-0 px-2 pb-2 border-t border-slate-100 pt-2">
        <Link href={SETTINGS_BUTTON.path} className="sb-item" data-active={false}><Settings size={18} className="shrink-0" /> <span>Settings</span></Link>
        {collapseBtn}
      </div>
    </aside>
  );

  const full = SETTINGS_TABS.includes(activeTab) ? settingsMenu() : mainMenu();
  if (forceExpanded) return full; // the phone menu: always open

  const palette = paletteOpen && (
    <div className="fixed inset-0 z-[120] flex items-start justify-center bg-slate-900/50 px-4 pt-[14vh] backdrop-blur-sm ims-fade" onMouseDown={(ev) => { if (ev.target === ev.currentTarget) setPaletteOpen(false); }}>
      <div className="w-full max-w-xl overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl" role="dialog" aria-label="Command bar">
        <div className="flex items-center gap-3 border-b border-slate-100 px-4">
          <SearchIcon size={18} className="shrink-0 text-slate-400" />
          <input ref={paletteInputRef} value={paletteQuery} onChange={(ev) => { setPaletteQuery(ev.target.value); setPaletteIdx(0); }}
            onKeyDown={(ev) => {
              if (ev.key === "ArrowDown") { ev.preventDefault(); setPaletteIdx((i) => Math.min(i + 1, paletteRows.length - 1)); }
              else if (ev.key === "ArrowUp") { ev.preventDefault(); setPaletteIdx((i) => Math.max(i - 1, 0)); }
              else if (ev.key === "Enter") { ev.preventDefault(); runPalette(paletteRows[paletteIdx]); }
            }}
            placeholder="Go to a page, or type 3+ letters to search an order or serial..." className="w-full bg-transparent py-4 text-[15px] text-slate-800 outline-none placeholder:text-slate-400" />
          <kbd className="rounded-md border border-slate-200 px-1.5 py-0.5 text-[10px] font-bold text-slate-400">Esc</kbd>
        </div>
        <div className="max-h-[50vh] overflow-y-auto p-2">
          {!pq && favPages.length > 0 && <div className="px-3 pb-1 pt-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">Favourites and pages</div>}
          {paletteRows.length === 0 && <div className="px-3 py-6 text-center text-sm text-slate-400">No page matches. Type 3 or more letters to search orders and serials.</div>}
          {paletteRows.map((row, i) => (
            <button key={row.key} type="button" onMouseEnter={() => setPaletteIdx(i)} onClick={() => runPalette(row)}
              className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm transition-colors ${i === paletteIdx ? "bg-indigo-50 text-indigo-700" : "text-slate-700 hover:bg-slate-50"}`}>
              {row.page ? (
                <>
                  <row.page.icon size={17} className="shrink-0" />
                  <span className="min-w-0 flex-1 truncate font-semibold">{row.page.label}{row.page.group ? <span className="ml-2 text-xs font-medium text-slate-400">{row.page.group}</span> : null}</span>
                  {favIds.includes(row.page.id) && <Star size={13} className="shrink-0 fill-amber-400 text-amber-400" />}
                </>
              ) : (
                <>
                  <SearchIcon size={17} className="shrink-0" />
                  <span className="min-w-0 flex-1 truncate font-semibold">Search orders and serials for &ldquo;{row.search}&rdquo;</span>
                </>
              )}
              {i === paletteIdx && <CornerDownLeft size={14} className="shrink-0 text-indigo-400" />}
            </button>
          ))}
        </div>
        <div className="flex items-center justify-between border-t border-slate-100 bg-slate-50 px-4 py-2 text-[11px] text-slate-400">
          <span>Up/Down to move, Enter to open</span><span>Ctrl + K to open or close</span>
        </div>
      </div>
    </div>
  );

  // desktop: the strip is narrow; while the mouse is on it the menu opens and the page makes room for it (and moves back when it closes)
  return (
    <div
      className={`relative h-full shrink-0 overflow-hidden transition-[width] duration-200 ease-out ${pinned ? "w-64" : "w-20"}`}
    >
      {pinned ? full : rail}
      {palette}
    </div>
  );
}
