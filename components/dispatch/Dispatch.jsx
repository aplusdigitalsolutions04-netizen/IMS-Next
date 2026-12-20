"use client";
import { getPrefs } from "@/lib/client/preferences";
import CourierAccountGate from "@/components/common/CourierAccountGate";
import CourierBalanceChip from "@/components/common/CourierBalanceChip";
import { tagRowBackground } from "@/lib/client/tagStyle";
import React, { useState, useMemo, useEffect, useCallback, useRef } from "react";
import { format } from "date-fns";
import {
  Trash2, X, CheckSquare, Search, AlertCircle,
  RotateCcw, CheckCircle, XCircle, Truck,
  ChevronLeft, ChevronRight, ChevronDown,
  Box, Clock, Phone, UploadCloud, FileText,
  Receipt, MapPin, Info, Banknote, Package,
  Edit2, Save, ExternalLink, User, FileDown, FileSpreadsheet, Loader2, Printer
} from "lucide-react";
import { printerService } from "@/lib/services/api";
import api from "@/lib/client/apiClient";
import AppearanceModal from "@/components/common/AppearanceModal";
import { Palette, Mail } from "lucide-react";
import OrderedVsSent from "@/components/common/OrderedVsSent";
import OrderStageRemarks from "@/components/common/OrderStageRemarks";
import DispatchMailModal from "@/components/dispatch/DispatchMailModal";
import MasterDropdown from "@/components/common/MasterDropdown";
import BookingConfirmModal from "@/components/common/BookingConfirmModal";
import ParcelDetailsModal from "@/components/dispatch/ParcelDetailsModal";
import DayFilterSelect from "@/components/common/DayFilterSelect";
import { getDayFilterRange, isWithinDayFilter } from "@/lib/client/dayFilter";
import { getDeadlineUrgency, DeadlineBadge, StatCard } from "./parts";
import { platformsService } from "@/lib/services/platformsService";
import { useToast } from "@/lib/client/ToastContext";
import IndiaPostDispatchPanel from "./IndiaPostDispatchPanel";
import FreightCompare from "./FreightCompare";
import WeightLimitNote, { COURIER_WEIGHT_LIMITS } from "./WeightLimitNote";
import Pagination from "@/components/common/Pagination";
import OrderPanel from "@/components/orderPanel/OrderPanel";
import AccordionSection, { isNextChecking } from "@/components/common/AccordionSection";
import { statusChipClass } from "@/components/orderTracking/helpers";
import FilterChips from "@/components/common/FilterChips";
import EmptyState from "@/components/common/EmptyState";
import { useDayFilterOptions } from "@/lib/client/dayFilter";

const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL || "";
const UPLOADS_BASE_URL = API_BASE_URL.replace(/\/api\/?$/, "").replace(/\/$/, "");



const TAB_THEMES = {
  active: {
    container: "border-slate-200",
    head: "bg-slate-50 text-slate-500",
    divider: "divide-slate-100",
    selectedRow: "bg-amber-50",
    hoverRow: "hover:bg-amber-50/30"
  },
  in_transit: {
    container: "border-blue-100",
    head: "bg-blue-50/50 text-slate-500 border-blue-100",
    divider: "divide-blue-50",
    selectedRow: "bg-blue-50",
    hoverRow: "hover:bg-blue-50/50"
  },
  pod_pending: {
    container: "border-amber-100",
    head: "bg-amber-50/50 text-slate-500 border-amber-100",
    divider: "divide-amber-50",
    selectedRow: "bg-amber-50",
    hoverRow: "hover:bg-amber-50/50"
  },
  delivered: {
    container: "border-emerald-100",
    head: "bg-emerald-50/50 text-slate-500 border-emerald-100",
    divider: "divide-emerald-50",
    selectedRow: "bg-emerald-50",
    hoverRow: "hover:bg-emerald-50/50"
  },
  rto: {
    container: "border-rose-100",
    head: "bg-rose-50/50 text-slate-500 border-rose-100",
    divider: "divide-rose-50",
    selectedRow: "bg-rose-50",
    hoverRow: "hover:bg-rose-50/50"
  },
  cancelled: {
    container: "border-red-100",
    head: "bg-red-50/50 text-slate-500 border-red-100",
    divider: "divide-red-50",
    selectedRow: "bg-red-50",
    hoverRow: "hover:bg-red-50/50"
  }
};

function toDateInputValue(value) {
  if (!value) return "";
  try {
    return new Date(value).toISOString().split("T")[0];
  } catch {
    return "";
  }
}

function getUploadFileUrl(filename) {
  const safeFilename = String(filename || "").trim();
  if (!safeFilename) return null;
  return `${UPLOADS_BASE_URL}/uploads/${encodeURIComponent(safeFilename)}`;
}

function getEffectiveDispatchStatus(item) {
  const logStatus = String(item?.logisticsStatus || "").trim();
  if (logStatus) {
    if ((logStatus === "Delivered" || logStatus === "Completed") && (!item.podFilename || String(item.podFilename).trim() === "")) {
      return "POD Pending";
    }
    return logStatus;
  }
  const status = String(item?.status || "").trim();
  if (status === "Billed") return "Packing in Process";
  if ((status === "Delivered" || status === "Completed") && (!item.podFilename || String(item.podFilename).trim() === "")) {
    return "POD Pending";
  }
  return status;
}

// Helper to generate consistent batch keys just like Order Tracking
const getBatchKey = (item) => {
    const firm = String(item.firmName || "").trim();
    const customer = String(item.customerName || item.customer || "").trim();
    const bid = String(item.bidNumber || "").trim();
    if (bid) return `${firm}__${bid}`;
    if (customer) return `${firm}__${customer}`;
    return `single__${item.guid}`;
};

// Courier names are stored inconsistently ("delivery" and "Delhivery" are the
// same partner — the DELIVERY_PARTNER option value is spelled without the "h"),
// so match on a normalized key and show a tidy label.
const courierKey = (v) => {
  const k = String(v || "").trim().toLowerCase();
  return k === "delivery" ? "delhivery" : k;
};
const courierLabel = (v) => {
  const raw = String(v || "").trim();
  if (courierKey(raw) === "delhivery") return "Delhivery";
  return raw === raw.toLowerCase() ? raw.replace(/\b\w/g, (m) => m.toUpperCase()) : raw;
};

export default function Dispatch({
  models = [],
  serials = [],
  dispatches = [],
  currentUser = null,
  onUpdate,
  onDelete,
  onRestore,
  onUpdateModel,
  onRefresh,
  isAdmin,
  isSupervisor,
  isAccountant,
  canManagePackaging = false,
  initialDayFilter = "all",
  initialCustomStart = "",
  initialCustomEnd = "",
  initialSearch = "",
  dayGiven = false,
  initialTab = "",
}) {
  const toast = useToast();
  const [activeTabView, setActiveTabView] = useState(initialTab || "active");
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(25);
  // const [selectedBatch, setSelectedBatch] = useState(null);
  const [isSelectionMode, setIsSelectionMode] = useState(false);
  const [selectedIndices, setSelectedIndices] = useState([]);
  const [searchTerm, setSearchTerm] = useState(initialSearch || "");
  // opened again from another notification while this page is already showing: follow it
  useEffect(() => { if (initialSearch) setSearchTerm(initialSearch); }, [initialSearch]);
  const [platformFilter, setPlatformFilter] = useState("All");
  // Delivery platform = the courier/delivery partner on the shipment.
  const [freightFilter, setFreightFilter] = useState("All"); // "All" | "added" | "none": is freight added on the order
  const [courierFilter, setCourierFilter] = useState("All"); // "All" | "__none__" | lowercased partner name
  const courierOptions = useMemo(() => {
    const seen = new Map();
    for (const d of dispatches) {
      const k = courierKey(d.courierPartner);
      if (k && !seen.has(k)) seen.set(k, courierLabel(d.courierPartner));
    }
    return [...seen.entries()].map(([key, label]) => ({ key, label })).sort((a, b) => a.label.localeCompare(b.label));
  }, [dispatches]);
  const [platformOptions, setPlatformOptions] = useState([]);
  useEffect(() => {
    platformsService.getPlatforms()
      .then(setPlatformOptions)
      .catch((err) => console.error("Failed to load platforms:", err));
  }, []);
  const [dayFilter, setDayFilter] = useState(initialDayFilter);
  // My Preferences > default time filter (a link that carries its own ?day= keeps that)
  useEffect(() => { const d = getPrefs().dayFilter; if (d && initialDayFilter === "all" && !dayGiven) setDayFilter(d); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const [customStart, setCustomStart] = useState(initialCustomStart);
  const [customEnd, setCustomEnd] = useState(initialCustomEnd);
  const dayRange = useMemo(() => getDayFilterRange(dayFilter, customStart, customEnd), [dayFilter, customStart, customEnd]);
  const dayOptionList = useDayFilterOptions();
  const anyFilterOn = platformFilter !== "All" || courierFilter !== "All" || freightFilter !== "All" || dayFilter !== "all";
  const clearAllFilters = () => { setPlatformFilter("All"); setCourierFilter("All"); setFreightFilter("All"); setDayFilter("all"); setCustomStart(""); setCustomEnd(""); setSearchTerm(""); setCurrentPage(1); };
  const [viewOrder, setViewOrder] = useState(null);
  const [showPackagingModal, setShowPackagingModal] = useState(false);
  // Every Item Master variant (serialized + non-serialized) for the Packaging table;
  // `models` only carries the serialized ones.
  const [packagingList, setPackagingList] = useState([]);
  const [packagingLoading, setPackagingLoading] = useState(false);
  const [packagingSearch, setPackagingSearch] = useState("");
  const [packagingType, setPackagingType] = useState("all"); // all | serialized | nonSerialized
  const [editingModelId, setEditingModelId] = useState(null);
  const [tempCost, setTempCost] = useState("");
  const [tempLength, setTempLength] = useState("");
  const [tempWidth, setTempWidth] = useState("");
  const [tempHeight, setTempHeight] = useState("");
  const [tempWeight, setTempWeight] = useState("");
  const [localModels, setLocalModels] = useState(models);
  const [exportingPackaging, setExportingPackaging] = useState(false);
  const [importingPackaging, setImportingPackaging] = useState(false);
  const [packagingImportResults, setPackagingImportResults] = useState(null);
  const packagingImportInputRef = useRef(null);
  const [logisticsBatch, setLogisticsBatch] = useState(null);
  const [isSavingLogistics, setIsSavingLogistics] = useState(false);
  // the mail window of an order: { orderGuid, label, auto } (auto = opened by itself right after a tracking ID was saved)
  const [mailFor, setMailFor] = useState(null);
  const [isSendingBackToBilling, setIsSendingBackToBilling] = useState(false);
  const [isCreatingShipment, setIsCreatingShipment] = useState(false);
  const [isTrackingShipment, setIsTrackingShipment] = useState(false);
  const [shipmentTrackInfo, setShipmentTrackInfo] = useState(null);
  const [pickupForm, setPickupForm] = useState({ pickupDate: "", pickupTime: "", packageCount: "1" });
  const [pickupLocations, setPickupLocations] = useState([]);
  const [pickupLocation, setPickupLocation] = useState("");
  // Delhivery B2C "Change sender": null = the shipper saved in Courier Settings; an object = this shipment goes out under these seller details.
  const [sellerOverride, setSellerOverride] = useState(null);
  const [addingPickup, setAddingPickup] = useState(false);
  const [showAddPickup, setShowAddPickup] = useState(false);
  const [newPickupName, setNewPickupName] = useState("");
  const [bookingConfirm, setBookingConfirm] = useState(null);
  // What happened to the last booking, shown on the page itself (a toast alone is easy to miss).
  const [bookingStatus, setBookingStatus] = useState(null);
  // Shows the "book this shipment, it costs about ₹X" box and waits for the answer (true = confirmed).
  const askBookingConfirm = (details) => new Promise((resolve) => setBookingConfirm({ ...details, resolve }));
  // popup asking for the parcel weight / size when Item Master has none (resolves with { weightGrams, dims } or null when cancelled)
  const [parcelAsk, setParcelAsk] = useState(null);
  const askParcelDetails = (details) => new Promise((resolve) => setParcelAsk({ ...details, resolve }));
  const answerParcel = (value) => { parcelAsk?.resolve(value); setParcelAsk(null); };
  const answerBooking = (yes) => { bookingConfirm?.resolve(yes); setBookingConfirm(null); };
  const [b2bPendingJob, setB2bPendingJob] = useState("");
  // Other kinds of box in the same shipment (a different weight and size): [{ count, weightKg (of those boxes together), l, b, h }].
  // The main fields (boxes / weight / size) are the first kind; with none added, everything works as a single kind.
  // The delivery address the courier is booked with: the order's address to start with, and it can be changed here (for this booking only).
  const [delAddress, setDelAddress] = useState("");
  const [extraBoxes, setExtraBoxes] = useState([]);
  const [b2bDims, setB2bDims] = useState({ l: "", b: "", h: "" }); // box size (cm): from Item Master when it has one, else typed here
  const [b2b, setB2b] = useState({ boxCount: "1", weightKg: "", invoiceNumber: "", invoiceAmount: "", ewaybill: "", city: "", state: "", pincode: "", paymentMode: "Prepaid", codAmount: "" });
  const [isRequestingPickup, setIsRequestingPickup] = useState(false);
  const [pickupResult, setPickupResult] = useState(null);
  const [logisticsForm, setLogisticsForm] = useState({
    dispatchDate: "",
    courierPartner: "",
    trackingId: "",
    freightCharges: "",
    logisticsStatus: "Packing in Process",
    podFile: null,
    existingPodName: "",
    includePackaging: "no",
    packagingCost: "",
    shipmentMode: "B2C",
  });
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [itemsToDelete, setItemsToDelete] = useState([]);
  const [deleteChargesTotal, setDeleteChargesTotal] = useState({ freight: 0, packaging: 0 });
  const [clearChargesOnCancel, setClearChargesOnCancel] = useState(false);
  const [deleteReason, setDeleteReason] = useState("");
  const [isDeleting, setIsDeleting] = useState(false);
  const [showRestoreModal, setShowRestoreModal] = useState(false);
  const [itemsToRestore, setItemsToRestore] = useState([]);
  const [isRestoring, setIsRestoring] = useState(false);
  const [appearanceModalOpen, setAppearanceModalOpen] = useState(false);
  const [appearanceItem, setAppearanceItem] = useState(null);
  const [showPreview, setShowPreview] = useState(false);
  const [previewUrl, setPreviewUrl] = useState("");
  const [previewTitle, setPreviewTitle] = useState("Document Preview");

  const canManage = currentUser?.role === 'Admin' || !!currentUser?.allow_edit_dispatch;

  useEffect(() => {
    setLocalModels(models);
  }, [models]);

  const openAppearanceModal = (e, item) => {
    e.stopPropagation();
    setAppearanceItem(item);
    setAppearanceModalOpen(true);
  };

  // Previously froze every logistics field (courier, dates, charges,
  // tracking, packaging) once an order hit "Delivered", saving only the
  // status itself on any further edit — left no way to correct a wrong
  // Courier Partner (or anything else) after the fact. Unlocked per request.
  const isDeliveredLogisticsLocked = false;

  const getDetails = useCallback((id, item = null) => {
    if (item && item.serialValue) {
      return {
        serial: item.serialValue,
        model: item.modelName || "-",
        company: item.companyName || "-",
        modelGuid: item.modelId || item.modelGuid || null
      };
    }
    if (!id) return { serial: "N/A", model: "-", company: "-", modelGuid: null };
    const lookupId = String(id);
    const s = serials.find((x) => String(x.guid || x.id) === lookupId);
    const m = s ? localModels.find((x) => String(x.guid || x.id) === String(s.modelGuid || s.modelId)) : null;
    return {
      serial: s?.value || s?.serialNumber || s?.serial || "N/A",
      model: m?.name || "-",
      company: m?.company || m?.companyName || "-",
      modelGuid: m?.guid || m?.id
    };
  }, [serials, localModels]);

  const processedData = useMemo(() => {
    if (!dispatches || !Array.isArray(dispatches)) {
      return { active: [], delivered: [], rto: [], cancelled: [], in_transit: [] };
    }
    
    const active = [];
    const delivered = [];
    const rto = [];
    const cancelled = [];
    const in_transit = [];
    const pod_pending = [];

    dispatches.forEach((d) => {
      if (d.status === "Draft") return;

      const isOnHold = d.status === "Order On Hold" || d.status === "Order Not Confirmed";
      if (isOnHold) return;

      const isCancelled = d.isDeleted || d.status === "Order Cancelled";
      const logisticsStatus = getEffectiveDispatchStatus(d);
      const hiddenStatuses = [
        "Order Confirmed",
        "Pending",
        "Send for Billing",
      ];

      if (isCancelled) {
        cancelled.push(d);
      } else if (logisticsStatus === "Delivered" || logisticsStatus === "Completed") {
        delivered.push(d);
      } else if (logisticsStatus === "RTO") {
        rto.push(d);
      } else if (logisticsStatus === "POD Pending") {
        pod_pending.push(d);
      } else if (logisticsStatus === "In Transit") {
        in_transit.push(d);
      } else {
        const hasLogistics = d.logisticsStatus && d.logisticsStatus.trim() !== "";
        if (!hiddenStatuses.includes(d.status) || hasLogistics) {
          active.push(d);
        }
      }
    });

    return { active, delivered, rto, cancelled, in_transit, pod_pending };
  }, [dispatches]);

  const activeDispatches = processedData.active;
  const deliveredDispatches = processedData.delivered;
  const rtoDispatches = processedData.rto;
  const cancelledDispatches = processedData.cancelled;
  const inTransitDispatches = processedData.in_transit;
  const podPendingDispatches = processedData.pod_pending;

  const podPendingGroupCount = useMemo(() => {
    const keys = new Set();
    podPendingDispatches.forEach(d => keys.add(getBatchKey(d)));
    return keys.size;
  }, [podPendingDispatches]);

  const dashboardStats = useMemo(() => {
    let totalDispatch = 0;
    let packingCount = 0;
    let inTransitCount = 0;
    let deliveredCount = 0;
    let rtoCount = 0;
    let podPendingCount = 0;
    let totalRevenue = 0;
    let totalFreight = 0;
    let totalPackagingCost = 0;
    const statsSourceDispatches = [
      ...activeDispatches,
      ...inTransitDispatches,
      ...deliveredDispatches,
      ...rtoDispatches,
      ...podPendingDispatches
    ];

    const groupedStats = {};
    statsSourceDispatches.forEach((d) => {
      const key = getBatchKey(d);
      if (!groupedStats[key]) groupedStats[key] = [];
      groupedStats[key].push(d);
    });

    const activeSet = new Set(activeDispatches);
    const inTransitSet = new Set(inTransitDispatches);

    Object.values(groupedStats).forEach((group) => {
      const d = group[0];
      const effStatus = getEffectiveDispatchStatus(d);
      if (activeSet.has(d) || inTransitSet.has(d)) totalDispatch++;
      if (effStatus === "Packing in Process") packingCount++;
      if (effStatus === "In Transit") inTransitCount++;
      if (effStatus === "Delivered" || effStatus === "Completed") deliveredCount++;
      if (effStatus === "RTO") rtoCount++;
      if (effStatus === "POD Pending") podPendingCount++;
      group.forEach(item => {
        // sellingPrice is per unit; a non-serialized line holds several units in one row
        totalRevenue += (Number(item.sellingPrice) || 0) * (Number(item.quantity) || 1);
      });
      totalFreight += (Number(d.freightCharges) || 0);
      totalPackagingCost += (Number(d.packagingCost) || 0);
    });

    return { totalDispatch, packingCount, inTransitCount, deliveredCount, rtoCount, podPendingCount, totalRevenue, totalFreight, totalPackagingCost };
  }, [activeDispatches, inTransitDispatches, deliveredDispatches, rtoDispatches, podPendingDispatches]);

  const allGroupedDispatches = useMemo(() => {
    const groups = {};
    // When searching, look across every tab (Active/In Transit/POD Pending/
    // Delivered/RTO/Cancelled) instead of only the currently selected one, so
    // an order shows up no matter which tab it actually belongs to.
    const sourceDispatches = searchTerm.trim()
      ? [...activeDispatches, ...inTransitDispatches, ...podPendingDispatches, ...deliveredDispatches, ...rtoDispatches, ...cancelledDispatches]
      : activeTabView === "delivered"
        ? deliveredDispatches
        : activeTabView === "rto"
          ? rtoDispatches
          : activeTabView === "cancelled"
            ? cancelledDispatches
            : activeTabView === "in_transit"
              ? inTransitDispatches
              : activeTabView === "pod_pending"
                ? podPendingDispatches
                : activeDispatches;

    const filtered = sourceDispatches.filter((d) => {
      const { serial } = getDetails(d.serialNumberId || d.serialNumberGuid || d.serialGuid || d.serialId, d);
      const term = searchTerm.toLowerCase();
      const matchesSearch = (
        (d.firmName || "").toLowerCase().includes(term) ||
        (d.customerName || d.customer || "").toLowerCase().includes(term) ||
        String(d.orderid || "").toLowerCase().includes(term) ||
        (serial || "").toLowerCase().includes(term) ||
        (d.trackingId || "").toLowerCase().includes(term) ||
        (d.modelName || "").toLowerCase().includes(term)
      );
      const matchesPlatform = platformFilter === "All" || (d.firmName || "Other") === platformFilter;
      const courier = courierKey(d.courierPartner);
      const matchesCourier = courierFilter === "All" || (courierFilter === "__none__" ? !courier : courier === courierFilter);
      const matchesDay = isWithinDayFilter(d.dispatchDate || d.createdAt, dayRange);
      const hasFreight = Number(d.freightCharges || 0) > 0;
      const matchesFreight = freightFilter === "All" || (freightFilter === "added" ? hasFreight : !hasFreight);
      return matchesSearch && matchesPlatform && matchesCourier && matchesFreight && matchesDay;
    });

    filtered.forEach((d) => {
      const key = getBatchKey(d);
      if (!groups[key]) groups[key] = [];
      groups[key].push(d);
    });

    return Object.values(groups).sort(
      (a, b) => new Date(b[0].dispatchDate || b[0].createdAt || 0) - new Date(a[0].dispatchDate || a[0].createdAt || 0)
    );
  }, [activeDispatches, deliveredDispatches, rtoDispatches, cancelledDispatches, inTransitDispatches, podPendingDispatches, activeTabView, searchTerm, platformFilter, courierFilter, freightFilter, getDetails, dayRange]);

  const totalPages = Math.max(1, Math.ceil(allGroupedDispatches.length / itemsPerPage));

  const currentDispatches = useMemo(() => {
    const start = (currentPage - 1) * itemsPerPage;
    return allGroupedDispatches.slice(start, start + itemsPerPage);
  }, [allGroupedDispatches, currentPage, itemsPerPage]);

  useEffect(() => {
    setCurrentPage(1);
    setSelectedIndices([]);
  }, [activeTabView, searchTerm]);

  const handleTabChange = (tab) => {
    setActiveTabView(tab);
    setIsSelectionMode(false);
    setSearchTerm("");
  };

  const toggleSelectionMode = () => {
    setIsSelectionMode(!isSelectionMode);
    setSelectedIndices([]);
  };

  const handleSelectAll = (e) => {
    if (e.target.checked) setSelectedIndices(currentDispatches.map((_, index) => index));
    else setSelectedIndices([]);
  };

  const handleSelectOne = (index) => {
    setSelectedIndices((prev) =>
      prev.includes(index) ? prev.filter((i) => i !== index) : [...prev, index]
    );
  };

  const getSelectedItems = () => {
    return selectedIndices.flatMap((index) => currentDispatches[index]?.map((item) => item.guid) || []);
  };

  const handleViewOrder = (e, group) => {
    e.stopPropagation();
    setViewOrder(group);
  };

  // Freight/packaging are order-level charges, not per-item — sum each
  // affected order's own values once (via its first item) rather than once
  // per item, or a multi-item order would count its charges multiple times.
  const sumOrderCharges = (groups) => {
    const seenOrders = new Set();
    return groups.reduce((acc, group) => {
      const first = group[0];
      const orderKey = first?._orderId || first?.orderid;
      if (!first || seenOrders.has(orderKey)) return acc;
      seenOrders.add(orderKey);
      acc.freight += Number(first.freightCharges) || 0;
      acc.packaging += Number(first.packagingCost) || 0;
      return acc;
    }, { freight: 0, packaging: 0 });
  };

  const handleBulkDeleteClick = () => {
    if (!canManage) { toast.error("Access Denied."); return; }
    const allIds = getSelectedItems();
    if (allIds.length === 0) return;
    const groups = selectedIndices.map((index) => currentDispatches[index]).filter(Boolean);
    setItemsToDelete(allIds);
    setDeleteChargesTotal(sumOrderCharges(groups));
    setClearChargesOnCancel(false);
    setDeleteReason("");
    setShowDeleteModal(true);
  };

  const handleSingleDeleteClick = (group) => {
    if (!canManage) { toast.error("Access Denied."); return; }
    const ids = group.map((item) => item.guid).filter(Boolean);
    if (ids.length === 0) return;
    setItemsToDelete(ids);
    setDeleteChargesTotal(sumOrderCharges([group]));
    setClearChargesOnCancel(false);
    setDeleteReason("");
    setShowDeleteModal(true);
  };

  const confirmDelete = async () => {
    if (!deleteReason.trim()) { toast.warning("Please enter a reason for cancellation!"); return; }
    if (!onDelete) return;
    if (!itemsToDelete.length) return;
    setIsDeleting(true);
    try {
      await onDelete(itemsToDelete, deleteReason, currentUser?.username || "Admin", clearChargesOnCancel);
      setShowDeleteModal(false);
      setSelectedIndices([]);
      setIsSelectionMode(false);
      setItemsToDelete([]);
      setDeleteReason("");
      setClearChargesOnCancel(false);
    } catch (error) {
      toast.error("Failed to delete: " + error.message);
    } finally {
      setIsDeleting(false);
    }
  };

  const handleBulkRestoreClick = () => {
    if (!canManage) { toast.error("Access Denied."); return; }
    const allIds = getSelectedItems();
    if (allIds.length === 0) return;
    setItemsToRestore(allIds);
    setShowRestoreModal(true);
  };

  const handleSingleRestoreClick = (group) => {
    if (!canManage) { toast.error("Access Denied."); return; }
    const ids = group.map((item) => item.guid).filter(Boolean);
    setItemsToRestore(ids);
    setShowRestoreModal(true);
  };

  const confirmRestore = async () => {
    setIsRestoring(true);
    try {
      if (onRestore) await onRestore(itemsToRestore);
      setShowRestoreModal(false);
      setSelectedIndices([]);
      setIsSelectionMode(false);
    } catch (error) {
      toast.error("Failed to restore: " + error.message);
    } finally {
      setIsRestoring(false);
    }
  };

  const loadPackagingList = async () => {
    setPackagingLoading(true);
    try {
      const list = await printerService.getPackagingModels();
      setPackagingList(list);
      return list;
    } catch (error) {
      toast.error("Failed to load products: " + (error.response?.data?.message || error.message));
      return [];
    } finally {
      setPackagingLoading(false);
    }
  };

  const visiblePackagingModels = useMemo(() => {
    const q = packagingSearch.trim().toLowerCase();
    return packagingList.filter((m) => {
      if (packagingType === "serialized" && !m.isSerialized) return false;
      if (packagingType === "nonSerialized" && m.isSerialized) return false;
      if (!q) return true;
      return `${m.itemName || ""} ${m.name || ""} ${m.company || ""}`.toLowerCase().includes(q);
    });
  }, [packagingList, packagingSearch, packagingType]);

  // Load whenever the table is opened, so it always matches Item Master.
  useEffect(() => {
    if (showPackagingModal) loadPackagingList();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showPackagingModal]);

  const startEditingModel = (model) => {
    setEditingModelId(model.guid);
    setTempCost(model.packagingCost || "");
    setTempLength(model.packageLength || "");
    setTempWidth(model.packageWidth || "");
    setTempHeight(model.packageHeight || "");
    setTempWeight(model.packageWeight || "");
  };

  const saveModelCost = async (modelGuid) => {
    const apiFunction = onUpdateModel || printerService.onUpdateModel || printerService.updateModel;
    const existingModel = packagingList.find(m => (m.guid || m.id) === modelGuid);
    if (apiFunction && existingModel) {
      try {
        const newCost = Number(tempCost);
        const newLength = tempLength === "" ? null : Number(tempLength);
        const newWidth = tempWidth === "" ? null : Number(tempWidth);
        const newHeight = tempHeight === "" ? null : Number(tempHeight);
        const newWeight = tempWeight === "" ? null : Number(tempWeight);
        await apiFunction(modelGuid, {
          ...existingModel,
          packagingCost: newCost,
          packageLength: newLength,
          packageWidth: newWidth,
          packageHeight: newHeight,
          packageWeight: newWeight,
        });
        const patch = { packagingCost: newCost, packageLength: newLength, packageWidth: newWidth, packageHeight: newHeight, packageWeight: newWeight };
        setPackagingList(prev => prev.map(m => (m.guid || m.id) === modelGuid ? { ...m, ...patch } : m));
        setLocalModels(prev => prev.map(m => (m.guid || m.id) === modelGuid ? { ...m, ...patch } : m));
        setEditingModelId(null);
      } catch (error) {
        toast.error("Failed to update model cost: " + error.message);
      }
    }
  };

  const handleExportPackaging = async () => {
    setExportingPackaging(true);
    try {
      await printerService.exportPackagingExcel();
    } catch (error) {
      toast.error("Failed to export packaging data: " + error.message);
    } finally {
      setExportingPackaging(false);
    }
  };

  const handleImportPackagingFileChosen = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setImportingPackaging(true);
    try {
      const data = await printerService.importPackagingExcel(file);
      setPackagingImportResults(data.results);
      if (data.results.success.length > 0) {
        const refreshed = await printerService.getModels();
        setLocalModels(Array.isArray(refreshed) ? refreshed : []);
        await loadPackagingList();
      }
    } catch (error) {
      toast.error("Failed to import packaging data: " + (error.response?.data?.message || error.message));
    } finally {
      setImportingPackaging(false);
    }
  };

  const downloadGatepass = async (orderGuid, orderId) => {
    try {
      const res = await api.get(`/gatepass/${orderGuid}`);
      const newWin = window.open('', '_blank');
      if (newWin) {
        newWin.document.open();
        newWin.document.write(res.data);
        newWin.document.close();
      } else {
        toast.warning("Please allow popups to view the gate pass.");
      }
    } catch (err) {
      console.error(err);
      toast.error("Failed to generate gate pass");
    }
  };

  const handleLogisticsClick = (group) => {
    setLogisticsBatch(group);
    setLogSec({ details: true, courier: false, delivery: false, packaging: false }); // the first section is open each time
    setShipmentTrackInfo(null); // clear any tracking result left over from a previously-viewed order
    const firstItem = group[0] || {};
    const savedCost = firstItem.packagingCost ? Number(firstItem.packagingCost) : 0;
    setLogisticsForm({
      dispatchDate: toDateInputValue(firstItem.dispatchDate || firstItem.logisticsDispatchDate),
      courierPartner: firstItem.courierPartner ?? "",
      trackingId: firstItem.trackingId ?? "",
      freightCharges: firstItem.freightCharges ?? "",
      logisticsStatus: firstItem.logisticsStatus ?? "Packing in Process",
      includePackaging: savedCost > 0 ? "yes" : "no",
      packagingCost: savedCost > 0 ? savedCost : "",
      dpodFile: null,
      deliveredDate: toDateInputValue(firstItem.deliveredDate),
      sendBackRemark: "",
      removeInvoice: false,
      removeEwayBill: false,
      shipmentMode: "B2C",
    });
  };

  const handlePackagingToggle = async (e) => {
    if (isDeliveredLogisticsLocked) return;
    const value = e.target.value;
    if (value === "yes" && !packagingList.length) await loadPackagingList();
    if (value === "yes") {
      if (logisticsBatch && logisticsBatch.length > 0) {
        const costOf = (variantId, list) => {
          const m = list.find(x => String(x.guid || x.id) === String(variantId));
          return m ? Number(m.packagingCost || 0) : 0;
        };
        const costList = packagingList.length ? packagingList : localModels;
        const totalBatchCost = logisticsBatch.reduce((sum, item) => {
          const serialId = item.serialNumberId || item.serialNumberGuid || item.serialGuid || item.serialId;
          const s = serialId ? serials.find((x) => String(x.guid || x.id) === String(serialId)) : null;
          if (s) return sum + costOf(s.modelGuid || s.modelId, costList);
          // Non-serialized item: no serial to look the model up from — use the item's own
          // variant, once per unit ordered.
          const variantId = item.itemVariantId || item.modelId || item.modelGuid;
          return sum + costOf(variantId, costList) * (Number(item.quantity) || 1);
        }, 0);
        setLogisticsForm(prev => ({
          ...prev,
          includePackaging: "yes",
          packagingCost: totalBatchCost > 0 ? totalBatchCost : ""
        }));
      } else {
        setLogisticsForm(prev => ({ ...prev, includePackaging: "yes", packagingCost: "" }));
      }
    } else {
      setLogisticsForm(prev => ({ ...prev, includePackaging: "no", packagingCost: "" }));
    }
  };

  const handleFileChange = (e) => {
    if (e.target.files && e.target.files[0]) {
      setLogisticsForm(prev => ({ ...prev, dpodFile: e.target.files[0] }));
    }
  };

  // DB's DELIVERY_PARTNER dropdown option for Delhivery is stored as option_value="delivery"
  // (missing the "h"), so match both spellings to stay correct whichever way it's saved.
  const isDelhiveryCourier = ["delhivery", "delivery"].includes(String(logisticsForm.courierPartner || "").trim().toLowerCase());
  const isPorterCourier = String(logisticsForm.courierPartner || "").trim().toLowerCase() === "porter";
  const isIndiaPostCourier = /india\s*post|speed\s*post|indiapost/i.test(String(logisticsForm.courierPartner || ""));

  // The Item Master keeps each model's package weight (kg) and size (cm); load it once an India Post order is open.
  const wantsBoxEstimate = !!logisticsBatch; // any open order: the courier forms and the freight comparison all start from it
  useEffect(() => {
    if (logisticsBatch && wantsBoxEstimate && !packagingList.length) loadPackagingList();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [logisticsBatch, wantsBoxEstimate]);

  // Box estimate (India Post and Delhivery B2B) from the order's items: weights add up, length/breadth are the largest, heights stack.
  const indiaPostSuggestion = useMemo(() => {
    if (!logisticsBatch || !wantsBoxEstimate || !packagingList.length) return null;
    let kg = 0, length = 0, breadth = 0, height = 0, matched = 0;
    for (const item of logisticsBatch) {
      const serialId = item.serialNumberId || item.serialNumberGuid || item.serialGuid || item.serialId;
      const s = serialId ? serials.find((x) => String(x.guid || x.id) === String(serialId)) : null;
      const variantId = s ? (s.modelGuid || s.modelId) : (item.itemVariantId || item.modelId || item.modelGuid);
      const m = packagingList.find((x) => String(x.guid || x.id) === String(variantId));
      if (!m) continue;
      const qty = s ? 1 : (Number(item.quantity) || 1);
      matched++;
      kg += (Number(m.packageWeight) || 0) * qty;
      length = Math.max(length, Number(m.packageLength) || 0);
      breadth = Math.max(breadth, Number(m.packageWidth) || 0);
      height += (Number(m.packageHeight) || 0) * qty;
    }
    if (!matched) return null;
    return {
      weight: kg > 0 ? String(Math.round(kg * 1000)) : "",
      length: length > 0 ? String(length) : "", breadth: breadth > 0 ? String(breadth) : "", height: height > 0 ? String(height) : "",
      matched, total: logisticsBatch.length,
    };
  }, [logisticsBatch, wantsBoxEstimate, packagingList, serials]);

  const isB2B = logisticsForm.shipmentMode === "B2B";

  // What the freight comparison starts from: the delivery pincode in the address, and the invoice value of the order.
  const orderPincode = useMemo(() => {
    const rep = Array.isArray(logisticsBatch) ? logisticsBatch[0] : null;
    const pins = String(rep?.shippingAddress || rep?.address || "").match(/\b\d{6}\b/g);
    return pins ? pins[pins.length - 1] : "";
  }, [logisticsBatch]);
  const orderInvoiceAmount = useMemo(
    () => (Array.isArray(logisticsBatch) ? logisticsBatch.reduce((sum, i) => sum + (Number(i.sellingPrice) || 0) * (Number(i.quantity) || 1), 0) : 0),
    [logisticsBatch]
  );

  // Weight and size the person typed for a parcel whose product has none of them in Item Master (its "Packing and weight"): offer to keep
  // them as that product's packing data, so the next order of it fills by itself. It only applies when the parcel holds ONE kind of
  // product (several kinds in one box cannot be told apart). The data is that of a SINGLE unit:
  //   - a one-unit parcel is saved at once (weight, and length / breadth / height);
  //   - a parcel of several units asks first, and saves one unit: weight / units, the same length and breadth, and the height divided
  //     by the units (units stack, the same rule the box estimate uses).
  // Only what Item Master still lacks is saved, never what is already there. Never blocks a booking.
  const offerSaveUnitPacking = async ({ weightGrams, dims } = {}) => {
    try {
      const grams = Math.round(Number(weightGrams)) || 0;
      const l = Number(dims?.l), b = Number(dims?.b), h = Number(dims?.h);
      const haveDims = l > 0 && b > 0 && h > 0;
      if ((!(grams > 0) && !haveDims) || !Array.isArray(logisticsBatch) || !logisticsBatch.length) return;
      const list = packagingList.length ? packagingList : await loadPackagingList();
      const units = new Map();
      for (const item of logisticsBatch) {
        const serialId = item.serialNumberId || item.serialNumberGuid || item.serialGuid || item.serialId;
        const s = serialId ? serials.find((x) => String(x.guid || x.id) === String(serialId)) : null;
        const id = String((s ? (s.modelGuid || s.modelId) : (item.itemVariantId || item.modelId || item.modelGuid)) || "");
        if (!id) return;
        units.set(id, (units.get(id) || 0) + (s ? 1 : (Number(item.quantity) || 1)));
      }
      if (units.size !== 1) return;
      const [[variantId, count]] = [...units.entries()];
      const model = list.find((m) => String(m.guid || m.id) === variantId);
      if (!model) return;
      const patch = {};
      if (grams > 0 && !(Number(model.packageWeight) > 0)) {
        const perUnitG = Math.round(grams / count);
        if (perUnitG > 0) patch.packageWeight = Math.round(perUnitG) / 1000;
      }
      if (haveDims && !(Number(model.packageLength) > 0) && !(Number(model.packageWidth) > 0) && !(Number(model.packageHeight) > 0)) {
        patch.packageLength = l;
        patch.packageWidth = b;
        patch.packageHeight = Math.round((h / count) * 10) / 10;
      }
      if (!Object.keys(patch).length) return; // nothing new to keep
      const name = model.variantName || model.name || model.modelName || "this item";
      const parts = [];
      if (patch.packageWeight != null) parts.push(`weight ${Math.round(patch.packageWeight * 1000)} g`);
      if (patch.packageLength != null) parts.push(`size ${patch.packageLength} x ${patch.packageWidth} x ${patch.packageHeight} cm`);
      if (count > 1 && !window.confirm(`This parcel holds ${count} units of "${name}".\n\nSave the packing of ONE unit in Item Master, so it fills by itself next time?\n  ${parts.join("\n  ")}\n\n(Weight = parcel weight / ${count}; height = parcel height / ${count} as the units stack.)\n\nOK = save.  Cancel = do not save.`)) return;
      const apiFunction = onUpdateModel || printerService.onUpdateModel || printerService.updateModel;
      if (!apiFunction) return;
      await apiFunction(model.guid || model.id, { ...model, ...patch });
      setPackagingList((prev) => prev.map((m) => (String(m.guid || m.id) === variantId ? { ...m, ...patch } : m)));
      setLocalModels((prev) => prev.map((m) => (String(m.guid || m.id) === variantId ? { ...m, ...patch } : m)));
      toast.success(`Saved the packing of one "${name}" in Item Master: ${parts.join(", ")}.`);
    } catch { /* a note for next time only: it never stops the shipment */ }
  };

  // Delhivery account of the company (when it has more than one, the user picks); pickup locations belong to the account.
  const onDelhiveryAccount = React.useCallback(() => { setPickupLocations([]); setPickupLocation(""); }, []);

  useEffect(() => {
    if (!isDelhiveryCourier || pickupLocations.length) return;
    printerService.getPickupLocations(isB2B ? "B2B" : "B2C")
      .then((r) => { setPickupLocations(r.locations || []); setPickupLocation((cur) => cur || r.defaultLocation || r.locations?.[0] || ""); })
      .catch(() => { /* the server falls back to the default location */ });
  }, [isDelhiveryCourier, isB2B, pickupLocations.length]);

  const chooseShipmentMode = (mode) => {
    if (mode === logisticsForm.shipmentMode) return;
    setLogisticsForm((prev) => ({ ...prev, shipmentMode: mode }));
    // B2C and B2B have their own warehouses, so the list is read again for the other service.
    setPickupLocations([]);
    setPickupLocation("");
  };

  // A shipment booked earlier: find out whether its tracking ID is a parcel (B2C) waybill or a freight (B2B) LR number,
  // otherwise its labels / track / cancel would be asked from the wrong Delhivery account.
  useEffect(() => {
    const first = Array.isArray(logisticsBatch) ? logisticsBatch[0] : null;
    const id = String(first?.trackingId || "").trim();
    const courier = String(first?.courierPartner || "").trim().toLowerCase();
    if (!id || !["delhivery", "delivery"].includes(courier)) return undefined;
    let alive = true;
    printerService.detectShipmentMode(id)
      .then((r) => { if (alive && r?.mode) setLogisticsForm((prev) => (prev.trackingId === id ? { ...prev, shipmentMode: r.mode } : prev)); })
      .catch(() => { /* the person can still pick the service by hand */ });
    return () => { alive = false; };
  }, [logisticsBatch]);

  // A different order starts with a clean B2B form.
  useEffect(() => {
    setB2b({ boxCount: "1", weightKg: "", invoiceNumber: "", invoiceAmount: "", ewaybill: "", city: "", state: "", pincode: "", paymentMode: "Prepaid", codAmount: "" });
    setB2bDims({ l: "", b: "", h: "" });
    setExtraBoxes([]);
    { const r0 = Array.isArray(logisticsBatch) ? logisticsBatch[0] : null; setDelAddress(String(r0?.shippingAddress || r0?.address || "")); }
    setB2bPendingJob("");
    setBookingStatus(null);
  }, [logisticsBatch]);

  // Fills what the order already knows (only empty fields, so anything typed stays): invoice number, invoice amount
  // (selling price x quantity of every item), delivery pincode from the address, and the weight from the Item Master.
  useEffect(() => {
    if (!isB2B || !Array.isArray(logisticsBatch) || !logisticsBatch.length) return;
    const rep = logisticsBatch[0];
    const addr = String(rep.shippingAddress || rep.address || "");
    const pins = addr.match(/\b\d{6}\b/g);
    const amount = logisticsBatch.reduce((sum, i) => sum + (Number(i.sellingPrice) || 0) * (Number(i.quantity) || 1), 0);
    const kg = indiaPostSuggestion?.weight ? Number(indiaPostSuggestion.weight) / 1000 : 0;
    setB2b((p) => ({
      ...p,
      invoiceNumber: p.invoiceNumber || rep.invoiceNumber || "",
      invoiceAmount: p.invoiceAmount || (amount > 0 ? String(Math.round(amount * 100) / 100) : ""),
      pincode: p.pincode || (pins ? pins[pins.length - 1] : ""),
      weightKg: p.weightKg || (kg > 0 ? String(kg) : ""),
    }));
    // the box size from Item Master (Packing and weight), only into fields still empty
    if (indiaPostSuggestion?.length && indiaPostSuggestion?.breadth && indiaPostSuggestion?.height) {
      setB2bDims((d) => ({ l: d.l || String(indiaPostSuggestion.length), b: d.b || String(indiaPostSuggestion.breadth), h: d.h || String(indiaPostSuggestion.height) }));
    }
  }, [isB2B, logisticsBatch, indiaPostSuggestion]);

  // The box size to use for freight and booking: whatever is in the three size fields (they start from Item Master).
  const b2bDimsCm = Number(b2bDims.l) > 0 && Number(b2bDims.b) > 0 && Number(b2bDims.h) > 0
    ? { l: Number(b2bDims.l), b: Number(b2bDims.b), h: Number(b2bDims.h) } : undefined;
  const b2bDimsKey = b2bDimsCm ? `${b2bDimsCm.l}x${b2bDimsCm.b}x${b2bDimsCm.h}` : "";
  // All kinds of box together (only when other kinds were added): what the freight estimate and the booking send.
  const toDims = (x) => (Number(x.l) > 0 && Number(x.b) > 0 && Number(x.h) > 0 ? { l: Number(x.l), b: Number(x.b), h: Number(x.h) } : null);
  const b2bGroups = extraBoxes.length
    ? [{ count: Math.max(1, Math.floor(Number(b2b.boxCount) || 1)), weightGrams: Math.round(Number(b2b.weightKg) * 1000) || 0, ...(b2bDimsCm || {}) },
       ...extraBoxes.map((x) => ({ count: Math.max(1, Math.floor(Number(x.count) || 1)), weightGrams: Math.round(Number(x.weightKg) * 1000) || 0, ...(toDims(x) || {}) }))]
    : null;
  const b2bTotalGrams = b2bGroups ? b2bGroups.reduce((t, g) => t + g.weightGrams, 0) : Math.round(Number(b2b.weightKg) * 1000);
  const b2bTotalBoxes = b2bGroups ? b2bGroups.reduce((t, g) => t + g.count, 0) : Number(b2b.boxCount) || 1;
  const b2bGroupsKey = b2bGroups ? JSON.stringify(b2bGroups) : "";

  // Freight estimate from Delhivery once weight, pincode and invoice amount are known; it fills Freight Charges
  // unless someone typed a different amount there.
  const [freightInfo, setFreightInfo] = useState({ busy: false, text: "", error: "" });
  // Open/closed state of the dropdown sections in Update Logistics
  const [logSec, setLogSec] = useState({ details: true, courier: false, delivery: false, packaging: false });
  // Only one section is open at a time: opening one closes the others.
  const toggleLogSec = (k) => setLogSec((p) => ({ details: false, courier: false, delivery: false, packaging: false, [k]: !p[k] }));
  // "Next" button of a section: open the next one that is on screen (Dispatch details > Courier booking > Delivery proof, when shown > Packaging)
  const goLogNext = (to) => setLogSec({ details: false, courier: false, delivery: false, packaging: false, [to]: true });
  const afterCourierSec = logisticsForm.logisticsStatus === "Delivered" ? "delivery" : "packaging";
  const lastAutoFreight = useRef("");
  const estimateFreight = useCallback(async () => {
    const weightGrams = b2bTotalGrams;
    if (!(weightGrams > 0) || !/^\d{6}$/.test(b2b.pincode)) return;
    setFreightInfo({ busy: true, text: "", error: "" });
    try {
      const r = await printerService.estimateB2BFreight({
        pincode: b2b.pincode,
        weightGrams,
        boxCount: b2bTotalBoxes,
        dimensionsCm: b2bDimsCm,
        ...(b2bGroups ? { boxes: b2bGroups } : {}),
        paymentMode: b2b.paymentMode,
        codAmount: b2b.paymentMode === "COD" ? Number(b2b.codAmount) : undefined,
        invoiceAmount: Number(b2b.invoiceAmount) || 0,
      });
      if (r.freight == null) {
        setFreightInfo({ busy: false, text: "", error: "Delhivery answered, but no freight amount could be read from it." });
        return;
      }
      const value = String(r.freight);
      setLogisticsForm((prev) => (!prev.freightCharges || prev.freightCharges === lastAutoFreight.current ? { ...prev, freightCharges: value } : prev));
      lastAutoFreight.current = value;
      setFreightInfo({ busy: false, text: `Estimated freight ₹${r.freight}${r.assumedDimensions ? " (box size assumed 10×10×10 cm — Item Master has no size)" : ""}`, error: "" });
    } catch (error) {
      setFreightInfo({ busy: false, text: "", error: error.response?.data?.message || error.message });
    }
  }, [b2b.weightKg, b2b.pincode, b2b.boxCount, b2b.paymentMode, b2b.codAmount, b2b.invoiceAmount, b2bDimsKey, b2bGroupsKey]);

  // Automatic estimate: only when the box size is known, and only when one of the values it depends on really changed
  // (not again for the same values; "Check freight" asks again on demand).
  const lastEstimateKey = useRef("");
  useEffect(() => {
    if (!isB2B || logisticsForm.trackingId || !b2bDimsKey) return undefined;
    const key = [b2b.weightKg, b2b.pincode, b2b.boxCount, b2b.paymentMode, b2b.codAmount, b2b.invoiceAmount, b2bDimsKey, b2bGroupsKey].join("|");
    if (key === lastEstimateKey.current) return undefined;
    const t = setTimeout(() => { lastEstimateKey.current = key; estimateFreight(); }, 900);
    return () => clearTimeout(t);
  }, [isB2B, logisticsForm.trackingId, b2bDimsKey, b2b.weightKg, b2b.pincode, b2b.boxCount, b2b.paymentMode, b2b.codAmount, b2b.invoiceAmount, b2bGroupsKey, estimateFreight]);
  useEffect(() => { lastEstimateKey.current = ""; }, [logisticsBatch]);

  // City / state of the receiver from the pincode (India Post's pincode data, when it is set up); both stay editable.
  useEffect(() => {
    if (!isB2B || !/^\d{6}$/.test(b2b.pincode)) return;
    api.get(`/pincode-lookup?pincode=${b2b.pincode}`)
      .then((r) => setB2b((p) => ({ ...p, city: p.city || r.data.city || "", state: p.state || r.data.state || "" })))
      .catch(() => { /* optional helper */ });
  }, [isB2B, b2b.pincode]);

  const [labelBusy, setLabelBusy] = useState(false);
  const handlePrintDelhiveryLabel = async (size, type) => {
    const waybill = logisticsForm.trackingId?.trim();
    if (!waybill) { toast.warning("Create the shipment first."); return; }
    setLabelBusy(true);
    // Open the tab now, while the click is still "fresh": a tab opened after the (slow) label download is blocked by the browser's pop-up blocker.
    const tab = window.open("", "_blank");
    if (tab) tab.document.write("<p style='font-family:sans-serif;padding:24px'>Getting the label from Delhivery…</p>");
    try {
      const blob = isB2B
        ? await printerService.getB2BLabelBlob(waybill, { size, type })
        : await printerService.getLabelBlob(waybill, size);
      const mime = isB2B && type !== "lr" ? "text/html" : "application/pdf";
      const url = URL.createObjectURL(new Blob([blob], { type: mime }));
      if (tab && !tab.closed) tab.location.href = url;
      else {
        // pop-up blocked: download the file instead
        const a = document.createElement("a");
        a.href = url; a.download = `label-${waybill}.${mime === "text/html" ? "html" : "pdf"}`;
        document.body.appendChild(a); a.click(); a.remove();
        toast.info("Your browser blocked the new tab, so the label was downloaded. Allow pop-ups for this site to open it directly.");
      }
    } catch (error) {
      if (tab && !tab.closed) tab.close();
      let msg = error.response?.data?.message || error.message;
      if (error.response?.data instanceof Blob) {
        try { msg = JSON.parse(await error.response.data.text()).message || msg; } catch { /* keep msg */ }
      }
      toast.error("Could not get the label: " + msg);
    } finally {
      setLabelBusy(false);
    }
  };

  const handleAddPickupLocation = async () => {
    const name = newPickupName.trim();
    if (!name) return;
    setAddingPickup(true);
    try {
      const r = await printerService.addPickupLocation(name, isB2B ? "B2B" : "B2C");
      setPickupLocations(r.locations || []);
      setPickupLocation(r.locations?.find((l) => l.toLowerCase() === name.toLowerCase()) || name);
      setNewPickupName("");
      setShowAddPickup(false);
      toast.success("Pickup location added.");
    } catch (error) {
      toast.error("Could not add pickup location: " + (error.response?.data?.message || error.message));
    } finally {
      setAddingPickup(false);
    }
  };

  const handleCreateDelhiveryShipment = async () => {
    const rep = Array.isArray(logisticsBatch) ? logisticsBatch[0] : null;
    if (!rep) { toast.error("No order selected."); return; }
    // consigneeName is a genuinely optional field on orders (shown elsewhere
    // as `consigneeName || "N/A"`) — customerName is the one that's always
    // populated, so use that as the primary name and consigneeName only as
    // an override when present. Same for shippingAddress vs address.
    const shipName = rep.consigneeName || rep.customerName || rep.customer;
    const shipAddress = delAddress.trim() || rep.shippingAddress || rep.address;
    if (!shipName || !shipAddress || !rep.contactNumber) {
      toast.warning("Order is missing customer name, shipping address, or contact number — cannot create shipment.");
      return;
    }

    if (isB2B) {
      const weightGrams = b2bTotalGrams;
      const problems = [];
      if (!/^\d{6}$/.test(b2b.pincode)) problems.push("6-digit pincode");
      if (!b2b.city.trim()) problems.push("city");
      if (!b2b.state.trim()) problems.push("state");
      if (!(weightGrams > 0)) problems.push("total weight");
      if (!(Number(b2b.boxCount) >= 1)) problems.push("number of boxes");
      if (b2bGroups) {
        if (b2bGroups.some((g) => !(g.weightGrams > 0))) problems.push("weight of every kind of box");
        if (b2bGroups.some((g) => !(g.l > 0 && g.b > 0 && g.h > 0))) problems.push("size (length, width, height) of every kind of box");
      }
      if (!b2b.invoiceNumber.trim()) problems.push("invoice number");
      if (!(Number(b2b.invoiceAmount) > 0)) problems.push("invoice amount");
      if (problems.length) { toast.warning(`Fill the B2B details first: ${problems.join(", ")}.`); return; }
      setIsCreatingShipment(true);

      // Last check before booking: what it will cost, and a yes from the person.
      let est = null, boxWarn = "", estNote = "Estimate from Delhivery; the final charge is known after pickup.";
      try {
        est = await printerService.estimateB2BFreight({
          pincode: b2b.pincode, weightGrams, boxCount: b2bTotalBoxes,
          dimensionsCm: b2bDimsCm,
          ...(b2bGroups ? { boxes: b2bGroups } : {}),
          paymentMode: b2b.paymentMode, codAmount: b2b.paymentMode === "COD" ? Number(b2b.codAmount) : undefined, invoiceAmount: Number(b2b.invoiceAmount) || 0,
        });
        if (est.assumedDimensions) boxWarn = "The box size is not known (Item Master has none), so the estimate assumes a 10 × 10 × 10 cm box. The final charge can be higher.";
      } catch (error) {
        estNote = `Freight could not be estimated: ${error.response?.data?.message || error.message}`;
      }
      const go = await askBookingConfirm({
        title: "Book this Delhivery B2B shipment?",
        rows: [
          ["Order", rep.orderid || rep.id], ["Receiver", shipName], ["Deliver to", `${b2b.city}, ${b2b.state} ${b2b.pincode}`],
          ["Boxes / weight", b2bGroups ? `${b2bTotalBoxes} boxes in ${b2bGroups.length} kinds · ${Math.round(b2bTotalGrams) / 1000} kg` : `${b2b.boxCount} box(es) · ${b2b.weightKg} kg`], ["Pickup location", pickupLocation || "Default (Courier Settings)"],
          ["Invoice", `${b2b.invoiceNumber} · ₹${b2b.invoiceAmount}`], ["Payment", b2b.paymentMode === "COD" ? `COD ₹${b2b.codAmount}` : "Prepaid"],
        ],
        amount: est?.freight ?? null,
        amountNote: estNote,
        warning: boxWarn,
        footnote: "Booking sends the shipment to Delhivery B2B; the freight is charged to your account after pickup. To cancel it later, use the Delhivery B2B portal.",
      });
      if (!go) { setIsCreatingShipment(false); return; }
      setBookingStatus({ kind: "busy", text: "Sending the shipment to Delhivery B2B… this can take up to 20 seconds." });
      if (est?.freight != null) setLogisticsForm((prev) => (prev.freightCharges ? prev : { ...prev, freightCharges: String(est.freight) }));
      try {
        const result = await printerService.createB2BShipment({
          orderId: rep.orderid || rep.id,
          consigneeName: shipName,
          consigneeAddress: shipAddress,
          consigneeCity: b2b.city.trim(),
          consigneeState: b2b.state.trim(),
          consigneePincode: b2b.pincode,
          consigneePhone: rep.contactNumber,
          paymentMode: b2b.paymentMode,
          codAmount: b2b.paymentMode === "COD" ? Number(b2b.codAmount) : undefined,
          weightGrams,
          boxCount: b2bTotalBoxes,
          ...(b2bGroups ? { boxes: b2bGroups } : {}),
          productDescription: rep.modelName || "Printer",
          invoiceNumber: b2b.invoiceNumber.trim(),
          invoiceAmount: Number(b2b.invoiceAmount),
          ewaybill: b2b.ewaybill.trim() || undefined,
          dimensionsCm: b2bDimsCm,
          pickupLocation: pickupLocation || undefined,
        });
        if (result.waybill) {
          setB2bPendingJob("");
          setLogisticsForm((prev) => ({ ...prev, trackingId: result.waybill }));
          toast.success(`Delhivery B2B shipment created! LR number: ${result.waybill}`);
          setBookingStatus({ kind: "ok", text: `Shipment created. LR number: ${result.waybill}` });
          if (!b2bGroups && Number(b2b.boxCount) === 1) await offerSaveUnitPacking({ weightGrams, dims: b2bDimsCm });
        } else {
          setB2bPendingJob(result.jobId || "");
          toast.info(result.message || "Delhivery is still processing this shipment.");
          setBookingStatus({ kind: "info", text: result.message || "Delhivery is still processing this shipment. Use Fetch LR in a minute." });
        }
      } catch (error) {
        const why = error.response?.data?.message || error.message;
        toast.error("Failed to create Delhivery B2B shipment: " + why);
        setBookingStatus({ kind: "error", text: `Shipment was NOT created. ${why}` });
      } finally {
        setIsCreatingShipment(false);
      }
      return;
    }

    // Orders don't store a dedicated pincode field — try to pull a 6-digit
    // Indian pincode out of the free-text shipping address, and if that
    // fails, ask for it directly rather than silently sending a blank pin
    // (Delhivery rejects shipments with no/invalid pincode).
    const pincodeMatch = String(shipAddress || "").match(/\b\d{6}\b/);
    let consigneePincode = pincodeMatch ? pincodeMatch[0] : "";
    if (!consigneePincode) {
      const entered = window.prompt("Could not detect a pincode in the shipping address. Please enter the 6-digit delivery pincode:");
      if (!entered?.trim() || !/^\d{6}$/.test(entered.trim())) {
        toast.warning("A valid 6-digit pincode is required to create a Delhivery shipment.");
        return;
      }
      consigneePincode = entered.trim();
    }

    setIsCreatingShipment(true);

    // Last check before booking: what it will cost (Delhivery's own estimate), and a yes from the person.
    let weightGrams = indiaPostSuggestion?.weight ? Number(indiaPostSuggestion.weight) : 0;
    let weightTyped = false;
    let dimensionsCm = indiaPostSuggestion?.length && indiaPostSuggestion?.breadth && indiaPostSuggestion?.height
      ? { l: Number(indiaPostSuggestion.length), b: Number(indiaPostSuggestion.breadth), h: Number(indiaPostSuggestion.height) } : undefined;
    let dimsTyped = false;
    if (!(weightGrams > 0) || !dimensionsCm) {
      // Item Master is missing the weight and/or the size: one popup asks for what is missing (the size is optional for the booking,
      // but with it the rate is right and it can be kept for next time).
      const got = await askParcelDetails({ needWeight: !(weightGrams > 0), needSize: !dimensionsCm, weight: weightGrams > 0 ? String(weightGrams) : "", dims: dimensionsCm || null, maxGrams: 35000,
        maxNote: "Delhivery B2C: the maximum weight is 15 kg (15000 g)." });
      if (!got) { setIsCreatingShipment(false); return; }
      if (!(weightGrams > 0)) {
        weightGrams = got.weightGrams;
        weightTyped = true;
        if (weightGrams > 15000) toast.warning("Delhivery B2C: the maximum weight is 15 kg. This parcel is over it; check with Delhivery before booking.");
      }
      if (!dimensionsCm && got.dims) { dimensionsCm = got.dims; dimsTyped = true; }
    }
    let estimate = null, serviceable = true, estNote = weightTyped ? `Surface estimate from Delhivery for the ${weightGrams} g you entered.` : "Surface estimate from Delhivery.";
    try {
      const chk = await printerService.checkPincode({ pincode: consigneePincode, weightGrams, paymentMode: "Prepaid" });
      serviceable = chk.serviceable !== false;
      const row = Array.isArray(chk.charges) ? chk.charges[0] : chk.charges;
      const total = Number(row?.total_amount ?? NaN);
      estimate = Number.isFinite(total) && total > 0 ? Math.round(total * 100) / 100 : null;
      if (chk.chargesError) estNote = chk.chargesError;
    } catch (error) {
      estNote = `Freight could not be estimated: ${error.response?.data?.message || error.message}`;
    }
    const go = await askBookingConfirm({
      title: "Book this Delhivery shipment?",
      rows: [
        ["Order", rep.orderid || rep.id], ["Receiver", shipName], ["Deliver to", `${String(shipAddress).slice(0, 70)} - ${consigneePincode}`],
        ["Weight", `${weightGrams} g`], ["Items", logisticsBatch.length], ["Pickup location", pickupLocation || "Default (Courier Settings)"], ["Payment", "Prepaid"],
      ],
      amount: estimate,
      amountNote: estNote,
      warning: serviceable ? "" : "Delhivery says this pincode is not serviceable. The booking will probably be rejected.",
    });
    if (!go) { setIsCreatingShipment(false); return; }
    setBookingStatus({ kind: "busy", text: "Sending the shipment to Delhivery…" });
    if (estimate != null) setLogisticsForm((prev) => (prev.freightCharges ? prev : { ...prev, freightCharges: String(estimate) }));
    try {
      const payload = {
        orderId: rep.orderid || rep.id,
        consigneeName: shipName,
        consigneeAddress: shipAddress,
        consigneePincode,
        consigneePhone: rep.contactNumber,
        paymentMode: "Prepaid",
        quantity: logisticsBatch.length,
        productDescription: rep.modelName || "Printer",
        weightGrams,
        dimensionsCm,
        pickupLocation: pickupLocation || undefined,
        ...(sellerOverride ? { sellerName: sellerOverride.name, sellerAddress: sellerOverride.address, sellerGst: sellerOverride.gst } : {}),
      };
      const result = await printerService.createShipment(payload);
      setLogisticsForm((prev) => ({ ...prev, trackingId: result.waybill }));
      toast.success(`Delhivery ${logisticsForm.shipmentMode} shipment created! Waybill: ${result.waybill}`);
      setBookingStatus({ kind: "ok", text: `Shipment created. Waybill: ${result.waybill}` });
      if (weightTyped || dimsTyped) await offerSaveUnitPacking({ weightGrams: weightTyped ? weightGrams : 0, dims: dimsTyped ? dimensionsCm : undefined });
    } catch (error) {
      const why = error.response?.data?.message || error.message;
      toast.error("Failed to create Delhivery shipment: " + why);
      setBookingStatus({ kind: "error", text: `Shipment was NOT created. ${why}` });
    } finally {
      setIsCreatingShipment(false);
    }
  };

  const handleCancelDelhiveryShipment = async () => {
    const id = logisticsForm.trackingId?.trim();
    if (!id) return;
    if (!window.confirm(`Cancel Delhivery shipment ${id}? The booking is cancelled at Delhivery and this order can be booked again.`)) return;
    setIsCreatingShipment(true);
    try {
      const r = await printerService.cancelShipment(id);
      setLogisticsForm((prev) => ({ ...prev, trackingId: "" }));
      setShipmentTrackInfo(null);
      toast.success(r.message || "Shipment cancelled.");
      setBookingStatus({ kind: "info", text: r.message || "Shipment cancelled. You can create it again." });
    } catch (error) {
      toast.error(error.response?.data?.message || error.message);
    } finally {
      setIsCreatingShipment(false);
    }
  };

  const handleRequestDelhiveryPickup = async () => {
    if (!pickupForm.pickupDate || !pickupForm.pickupTime) {
      toast.warning("Please choose a pickup date and time.");
      return;
    }
    setIsRequestingPickup(true);
    setPickupResult(null);
    try {
      const pickupData = {
        pickupDate: pickupForm.pickupDate,
        pickupTime: pickupForm.pickupTime,
        packageCount: Number(pickupForm.packageCount) || 1,
        pickupLocation: pickupLocation || undefined,
      };
      const result = isB2B ? await printerService.requestB2BPickup(pickupData) : await printerService.requestPickup(pickupData);
      setPickupResult({ ok: true, message: result.message || "Pickup requested successfully." });
    } catch (error) {
      setPickupResult({ ok: false, message: error.response?.data?.message || error.message });
    } finally {
      setIsRequestingPickup(false);
    }
  };

  const handleTrackDelhiveryShipment = async () => {
    if (!logisticsForm.trackingId?.trim()) { toast.warning("Enter a tracking ID first."); return; }
    setIsTrackingShipment(true);
    setShipmentTrackInfo(null);
    try {
      const id = logisticsForm.trackingId.trim();
      const info = isB2B ? await printerService.trackB2BShipment(id) : await printerService.trackShipment(id);
      setShipmentTrackInfo(info);
    } catch (error) {
      toast.error("Failed to fetch tracking info: " + (error.response?.data?.message || error.message));
    } finally {
      setIsTrackingShipment(false);
    }
  };

  // A B2B shipment that Delhivery was still processing: ask again for its LR number (the shipment is not created twice).
  const handleFetchB2BLr = async () => {
    if (!b2bPendingJob) return;
    setIsCreatingShipment(true);
    try {
      const r = await printerService.fetchB2BJob(b2bPendingJob);
      if (r.waybill) {
        setB2bPendingJob("");
        setLogisticsForm((prev) => ({ ...prev, trackingId: r.waybill }));
        toast.success(`Delhivery B2B shipment created! LR number: ${r.waybill}`);
      } else {
        toast.info(r.message || "Delhivery is still processing this shipment. Try again in a minute.");
      }
    } catch (error) {
      toast.error("Could not fetch the LR number: " + (error.response?.data?.message || error.message));
    } finally {
      setIsCreatingShipment(false);
    }
  };

  const handleSaveLogistics = async (e) => {
    e.preventDefault();
    if (isSavingLogistics) return;
    const finalLogisticsStatus = logisticsForm.logisticsStatus;

    // Marking RTO never clears freight/packaging - that cost was already
    // spent on the shipment, so it stays on the order as-is.
    const currentFreight = logisticsForm.freightCharges ? Number(logisticsForm.freightCharges) : 0;
    const currentPackaging = logisticsForm.includePackaging === "yes" ? Number(logisticsForm.packagingCost) : 0;

    setIsSavingLogistics(true);

    // Optional: when it was actually delivered (only meaningful for Delivered).
    const deliveredDateData = finalLogisticsStatus === "Delivered" ? { deliveredDate: logisticsForm.deliveredDate || null } : {};

    const commonUpdateData = isDeliveredLogisticsLocked
      ? { logisticsStatus: finalLogisticsStatus, ...deliveredDateData }
      : {
          dispatchDate: logisticsForm.dispatchDate || null,
          courierPartner: logisticsForm.courierPartner || null,
          logisticsDispatchDate: logisticsForm.dispatchDate || null,
          trackingId: logisticsForm.trackingId || null,
          freightCharges: currentFreight,
          logisticsStatus: finalLogisticsStatus,
          packagingCost: currentPackaging,
          ...deliveredDateData
        };

    try {
      if (!logisticsBatch || logisticsBatch.length === 0) return;

      if (finalLogisticsStatus === "Delivered") {
        const missingPOD = logisticsBatch.some(item => !item.podFilename);
        if (missingPOD && !logisticsForm.dpodFile) {
          toast.warning("Please upload the Delivery Proof (POD) before marking as Delivered.");
          return;
        }
      }

      const bulkPayload = logisticsBatch.map((item) => {
        let nextStatus = item.status;
        if (finalLogisticsStatus === "Delivered" && item.status !== "Completed" && item.status !== "Order Cancelled") {
          nextStatus = "Payment Pending";
        }
        return { id: item.guid || item.id, status: nextStatus, ...commonUpdateData };
      });
      if (bulkPayload.length > 1) {
        if (onUpdate) await onUpdate(null, bulkPayload);
      } else {
        if (onUpdate) await onUpdate(bulkPayload[0].id, bulkPayload[0]);
      }

      // Upload Delivery Proof (POD) if a file is attached
      if (logisticsForm.dpodFile) {
        for (const item of bulkPayload) {
          try {
            await printerService.uploadOrderDocument(item.id, logisticsForm.dpodFile, "pod");
          } catch (uploadErr) {
            console.error("Failed to upload POD for", item.id, uploadErr);
          }
        }
        if (onRefresh) onRefresh();
      }

      // A courier / tracking ID was just saved: the client tracking mail (and any brand warranty mail) is now due. Open its
      // preview straight away; the person checks it, presses Send and confirms.
      const first = logisticsBatch[0] || {};
      const trackingChanged = !isDeliveredLogisticsLocked && !!logisticsForm.trackingId
        && (String(first.trackingId || "") !== String(logisticsForm.trackingId) || String(first.courierPartner || "") !== String(logisticsForm.courierPartner || ""));
      if (trackingChanged && first._orderId) setMailFor({ orderGuid: first._orderId, label: first.orderid || first.customer || "", auto: true });

      setLogisticsBatch(null);
    } catch (err) {
      console.error(err);
      toast.error("Failed to update logistics.");
    } finally {
      setIsSavingLogistics(false);
    }
  };

  const handleSendBackToBilling = async () => {
    if (!logisticsBatch || logisticsBatch.length === 0) return;
    if (!logisticsForm.sendBackRemark?.trim()) {
      toast.warning("Please enter a reason for sending back to billing.");
      return;
    }
    if (isSendingBackToBilling) return;
    setIsSendingBackToBilling(true);

    try {
      const remarks = `Sent back from Dispatch: ${logisticsForm.sendBackRemark.trim()}`;

      const items = logisticsBatch.map((item) => ({
        id: item._orderId || item.orderId || item.guid || item.id,
        cancelReason: remarks
      }));

      await printerService.sendBackToBilling({
        items,
        removeInvoice: false, // Moved to Billing
        removeEwayBill: false // Moved to Billing
      });

      setLogisticsBatch(null);
      if (onRefresh) onRefresh();
    } catch (err) {
      console.error(err);
      toast.error("Failed to send back to billing: " + (err.response?.data?.message || err.message));
    } finally {
      setIsSendingBackToBilling(false);
    }
  };

  const checkIsReturned = (item) => {
    if (item.isDeleted || item.status === "Order Cancelled") return true;
    const lookupId = String(item.serialNumberId || item.serialNumberGuid || item.serialGuid || item.serialId);
    if (!lookupId || lookupId === 'undefined' || lookupId === 'null') return false;
    const s = serials.find((x) => String(x.guid || x.id) === lookupId);
    if (!s) return false;
    // 'Dispatched' and 'Sold' are both valid "still counts" states — 'Sold'
    // is what a serial's status becomes once its order is Billed (see
    // lib/dispatchHelpers.js), it does NOT mean the item was returned.
    // Treating it as "returned" here wrongly zeroed out the order value for
    // every Billed dispatch.
    if (s.status === 'Dispatched' || s.status === 'Sold') return false;
    if (s.status === 'Available') {
      // If it's 'Available', it might just be a newly created dispatch where `serials` state hasn't refreshed yet.
      const created = new Date(item.dispatchDate || Date.now());
      // If the dispatch was created very recently (within 10 minutes), assume it's a stale serials cache
      if (Date.now() - created.getTime() < 1000 * 60 * 10) return false;
      return true; // genuinely back in stock — this dispatch was returned
    }
    if (s.status === 'Damaged') return true; // came back damaged
    return false;
  };

  const getRowUrgencyClasses = (group) => {
    const item = group[0];
    if (!item) return "";
    const isCancelled = item.isDeleted || item.status === "Order Cancelled";
    if (isCancelled) return "";
    const finalizedStatuses = ["Delivered", "Completed", "RTO"];
    const currentStatus = getEffectiveDispatchStatus(item);
    if (finalizedStatuses.includes(currentStatus)) return "";
    const deadlineDate = item.lastDeliveryDate;
    if (!deadlineDate) return "";
    const urgency = getDeadlineUrgency(deadlineDate, currentStatus);
    switch (urgency.level) {
      case "overdue": return "bg-red-50 border-l-4 border-l-red-500";
      case "today": return "bg-red-50/70 border-l-4 border-l-red-400";
      case "critical": return "bg-orange-50/70 border-l-4 border-l-orange-400";
      case "warning": return "bg-amber-50/50 border-l-4 border-l-amber-400";
      default: return "";
    }
  };

  const currentTabTheme = TAB_THEMES[activeTabView] || TAB_THEMES.active;

  // Update Logistics is a page of its own: it replaces the dispatch list (the app sidebar stays) until saved or cancelled.
  if (logisticsBatch) {
    return (
      <>
      {/* this page replaces the whole Dispatch screen, so the mail window has to be drawn here too (opened from its Send mail button) */}
      {mailFor && <DispatchMailModal orderGuid={mailFor.orderGuid} label={mailFor.label} auto={mailFor.auto} onClose={() => setMailFor(null)} />}
      <OrderPanel
        group={logisticsBatch}
        initialTab="logistics"
        wide
        onDownload={(name) => { const u = getUploadFileUrl(name); if (u) window.open(u, "_blank"); }}
        onClose={() => setLogisticsBatch(null)}
        logisticsContent={
        <div className="w-full space-y-4 ims-compact">
          <div className="flex items-center gap-3">
            <button type="button" onClick={() => setLogisticsBatch(null)} className="p-2 hover:bg-slate-200 rounded-xl transition text-slate-500" title="Back to Dispatch"><ChevronLeft size={20} /></button>
            <div>
              <h1 className="text-lg font-extrabold text-slate-800 tracking-tight flex items-center gap-2"><Truck className="text-indigo-600" size={18} /> Update Logistics</h1>
              {(logisticsBatch[0]?.orderid || logisticsBatch[0]?.customerName) && (
                <p className="text-sm text-slate-500 font-medium font-mono">{logisticsBatch[0].orderid || logisticsBatch[0].customerName}</p>
              )}
            </div>
          </div>
            <form onSubmit={handleSaveLogistics} onInvalidCapture={() => { if (!isNextChecking()) setLogSec({ details: true, courier: true, delivery: true, packaging: true }); }} className="bg-white border border-slate-200 rounded-2xl shadow-sm p-4 space-y-3">
              <AccordionSection icon={Truck} title="Dispatch details" summary={[logisticsForm.courierPartner, logisticsForm.logisticsStatus].filter(Boolean).join(" · ")} required open={logSec.details} onToggle={() => toggleLogSec("details")} nextTitle="Courier booking & tracking" onNext={() => goLogNext("courier")}>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                <div>
                  <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Dispatch Date</label>
                  <input type="date" className="w-full border p-2.5 rounded-xl text-sm focus:ring-2 focus:ring-indigo-500 outline-none" value={logisticsForm.dispatchDate} onChange={(e) => setLogisticsForm({...logisticsForm, dispatchDate: e.target.value})} disabled={isDeliveredLogisticsLocked} />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Courier Partner</label>
                  <MasterDropdown
                    code="DELIVERY_PARTNER"
                    placeholder="Select Partner"
                    value={logisticsForm.courierPartner}
                    onChange={(e) => setLogisticsForm({...logisticsForm, courierPartner: e.target.value})}
                    className="w-full border p-2.5 rounded-xl text-sm focus:ring-2 focus:ring-indigo-500 outline-none bg-white"
                    disabled={isDeliveredLogisticsLocked}
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Freight Charges (₹)</label>
                  <input id="dispatch-freight-input" type="number" className="w-full border p-2.5 rounded-xl text-sm focus:ring-2 focus:ring-indigo-500 outline-none" placeholder="0" value={logisticsForm.freightCharges} onChange={(e) => setLogisticsForm({...logisticsForm, freightCharges: e.target.value})} disabled={isDeliveredLogisticsLocked} />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Logistics Status</label>
                  <MasterDropdown
                    code="LOGISTICS_STAT"
                    placeholder="Select Status"
                    value={logisticsForm.logisticsStatus}
                    onChange={(e) => setLogisticsForm({...logisticsForm, logisticsStatus: e.target.value})}
                    className="w-full border p-2.5 rounded-xl text-sm focus:ring-2 focus:ring-indigo-500 outline-none bg-white"
                  />
                </div>
              </div>
              {!logisticsForm.trackingId && !isDeliveredLogisticsLocked && Array.isArray(logisticsBatch) && logisticsBatch.length > 0 && (
                <FreightCompare
                  key={logisticsBatch?.[0]?.orderGuid || logisticsBatch?.[0]?._orderId || logisticsBatch?.[0]?.id}
                  pincode={orderPincode}
                  weightGrams={indiaPostSuggestion?.weight ? Number(indiaPostSuggestion.weight) : 0}
                  weightFromMaster={!!indiaPostSuggestion?.weight}
                  dims={indiaPostSuggestion?.length && indiaPostSuggestion?.breadth && indiaPostSuggestion?.height
                    ? { l: Number(indiaPostSuggestion.length), b: Number(indiaPostSuggestion.breadth), h: Number(indiaPostSuggestion.height) } : undefined}
                  invoiceAmount={orderInvoiceAmount}
                  onUse={async (v, label, rateId) => {
                    // the courier of the chosen rate goes into Courier Partner too (the name as it is in the Delivery Partner master), and
                    // B2C / B2B follows the Delhivery service chosen
                    const isIp = /^indiapost/.test(String(rateId));
                    let partner = "";
                    try {
                      const r = await api.get("/dropdown/DELIVERY_PARTNER");
                      const opts = Array.isArray(r.data?.data) ? r.data.data : [];
                      const hit = opts.find((o) => (isIp ? /india\s*post|speed\s*post|indiapost/i : /delhivery/i).test(`${o.value} ${o.label}`));
                      partner = hit ? String(hit.value) : "";
                    } catch { /* the freight is still filled */ }
                    setLogisticsForm((prev) => ({
                      ...prev, freightCharges: String(v),
                      ...(partner ? { courierPartner: partner } : {}),
                      ...(!isIp && !prev.trackingId ? { shipmentMode: rateId === "delhivery_b2b" ? "B2B" : "B2C" } : {}),
                    }));
                    if (!isIp && !logisticsForm.trackingId) { setPickupLocations([]); setPickupLocation(""); }
                    toast.success(`Freight Charges set to ₹${Number(v).toLocaleString("en-IN")} (${label})${partner ? ` and Courier Partner to ${partner}` : ""}`);
                    if (!partner) toast.warning(`"${isIp ? "India Post" : "Delhivery"}" is not in the Delivery Partner list (Master Data), so Courier Partner was not filled.`);
                    // the field is above this box: bring it into view and flash it, so the change is seen
                    const el = document.getElementById("dispatch-freight-input");
                    if (el) {
                      el.scrollIntoView({ behavior: "smooth", block: "center" });
                      el.classList.add("ring-4", "ring-emerald-300", "border-emerald-500");
                      setTimeout(() => el.classList.remove("ring-4", "ring-emerald-300", "border-emerald-500"), 1600);
                    }
                  }}
                />
              )}
              </AccordionSection>
              <AccordionSection icon={Package} title="Courier booking & tracking" summary={logisticsForm.trackingId ? `Tracking ID ${logisticsForm.trackingId}` : ""} open={logSec.courier} onToggle={() => toggleLogSec("courier")} nextTitle={afterCourierSec === "delivery" ? "Delivery proof (POD)" : "Packaging & installation"} onNext={() => goLogNext(afterCourierSec)}>
              {isDelhiveryCourier && (
                <div>
                  <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Delhivery Service{logisticsForm.trackingId ? " (of this tracking ID)" : ""}</label>
                  <div className="inline-flex rounded-xl border border-slate-200 p-1 bg-slate-50">
                    {[["B2C", "B2C · Express / Surface parcel"], ["B2B", "B2B · LTL / freight"]].map(([mode, text]) => (
                      <button
                        key={mode}
                        type="button"
                        disabled={isDeliveredLogisticsLocked}
                        onClick={() => chooseShipmentMode(mode)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors disabled:opacity-50 ${logisticsForm.shipmentMode === mode ? "bg-indigo-600 text-white shadow-sm" : "text-slate-600 hover:bg-white"}`}
                      >
                        {text}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {isDelhiveryCourier && !isDeliveredLogisticsLocked && (
                <div>
                  <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Pickup Location</label>
                  <div className="flex gap-2">
                    <select
                      className="w-full border p-2.5 rounded-xl text-sm focus:ring-2 focus:ring-indigo-500 outline-none bg-white"
                      value={pickupLocation}
                      onChange={(e) => setPickupLocation(e.target.value)}
                    >
                      {!pickupLocations.length && <option value="">Default (from Courier Settings)</option>}
                      {pickupLocations.map((l) => <option key={l} value={l}>{l}</option>)}
                    </select>
                    <button
                      type="button"
                      onClick={() => setShowAddPickup(true)}
                      className="shrink-0 px-3 py-2 rounded-xl text-xs font-bold border border-indigo-200 text-indigo-700 hover:bg-indigo-50 whitespace-nowrap"
                    >
                      + New location
                    </button>
                  </div>
                  {!isB2B && (
                    <div className="mt-2">
                      <button type="button" onClick={() => setSellerOverride(sellerOverride ? null : { name: "", address: "", gst: "" })} className="text-xs font-semibold text-indigo-600 hover:underline">
                        {sellerOverride ? "Use saved sender" : "Change sender"}
                      </button>
                      {sellerOverride && (
                        <div className="mt-2 rounded-xl border border-indigo-100 bg-indigo-50/40 p-3 space-y-2">
                          <p className="text-[10px] text-slate-500">Only for this shipment (seller name / address / GST printed on the label). Leave a box empty to keep the saved one. Courier Settings is not changed.</p>
                          <input className="w-full border p-2 rounded-lg text-xs bg-white" placeholder="Sender name" value={sellerOverride.name} onChange={(e) => setSellerOverride((p) => ({ ...p, name: e.target.value }))} />
                          <textarea className="w-full border p-2 rounded-lg text-xs bg-white resize-none" rows="2" placeholder="Sender address" value={sellerOverride.address} onChange={(e) => setSellerOverride((p) => ({ ...p, address: e.target.value }))} />
                          <input className="w-full border p-2 rounded-lg text-xs bg-white" placeholder="Sender GST (optional)" value={sellerOverride.gst} onChange={(e) => setSellerOverride((p) => ({ ...p, gst: e.target.value }))} />
                        </div>
                      )}
                    </div>
                  )}
                  {showAddPickup && (
                    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-900/50 p-4" onClick={() => !addingPickup && setShowAddPickup(false)}>
                      <div className="w-full max-w-md bg-white rounded-2xl shadow-xl p-6 space-y-4" onClick={(e) => e.stopPropagation()}>
                        <div>
                          <h3 className="text-base font-bold text-slate-800">Add pickup location</h3>
                          <p className="text-xs text-slate-500 mt-1">Enter the name exactly as it is registered in your Delhivery account (spelling, capitals and spaces must match).</p>
                        </div>
                        <input
                          autoFocus
                          className="w-full border p-2.5 rounded-xl text-sm focus:ring-2 focus:ring-indigo-500 outline-none"
                          placeholder="e.g. Main Warehouse"
                          value={newPickupName}
                          onChange={(e) => setNewPickupName(e.target.value)}
                          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); handleAddPickupLocation(); } }}
                        />
                        <div className="flex justify-end gap-2">
                          <button type="button" disabled={addingPickup} onClick={() => setShowAddPickup(false)} className="px-4 py-2 rounded-xl text-sm font-semibold text-slate-600 hover:bg-slate-100 disabled:opacity-50">Cancel</button>
                          <button type="button" disabled={addingPickup || !newPickupName.trim()} onClick={handleAddPickupLocation} className="px-4 py-2 rounded-xl text-sm font-bold bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50">{addingPickup ? "Adding..." : "Add"}</button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}
              {isDelhiveryCourier && !logisticsForm.trackingId && !isDeliveredLogisticsLocked && (
                <CourierAccountGate key={isB2B ? "delhivery_b2b" : "delhivery_b2c"} provider={isB2B ? "delhivery_b2b" : "delhivery_b2c"} label="Delhivery account" onChange={onDelhiveryAccount} />
              )}
              {isDelhiveryCourier && !isB2B && !logisticsForm.trackingId && !isDeliveredLogisticsLocked && (
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-2xl">
                  <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Delivery address (from the order; change it if needed)</label>
                  <textarea rows={2} className="w-full border p-2 rounded-lg text-sm focus:ring-2 focus:ring-indigo-500 outline-none bg-white" value={delAddress} onChange={(e) => setDelAddress(e.target.value)} placeholder="Full delivery address" />
                  <p className="mt-1 text-[11px] text-slate-400">Used for this booking only; the order itself is not changed.</p>
                </div>
              )}
              {isDelhiveryCourier && !isB2B && !logisticsForm.trackingId && !isDeliveredLogisticsLocked && (
                <WeightLimitNote grams={indiaPostSuggestion?.weight} limit={COURIER_WEIGHT_LIMITS.delhiveryB2C} />
              )}
              {isDelhiveryCourier && isB2B && !logisticsForm.trackingId && !isDeliveredLogisticsLocked && (
                <div className="p-4 bg-slate-50 border border-slate-200 rounded-2xl space-y-3">
                  <p className="text-xs font-bold text-slate-700 uppercase tracking-wide">B2B freight details</p>
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                    {[
                      ["invoiceNumber", "Invoice number", "text", ""],
                      ["invoiceAmount", "Invoice amount (₹)", "number", ""],
                      ["ewaybill", "E-way bill (if above ₹50,000)", "text", ""],
                      ["pincode", "Delivery pincode", "text", "6 digits"],
                      ["city", "City", "text", ""],
                      ["state", "State", "text", ""],
                    ].map(([key, label, type, ph]) => (
                      <div key={key}>
                        <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">{label}</label>
                        <input
                          type={type}
                          min={type === "number" ? "0" : undefined}
                          step={type === "number" ? "any" : undefined}
                          className="w-full border p-2 rounded-lg text-sm focus:ring-2 focus:ring-indigo-500 outline-none bg-white"
                          placeholder={ph}
                          value={b2b[key]}
                          onChange={(e) => setB2b((p) => ({ ...p, [key]: e.target.value }))}
                        />
                      </div>
                    ))}
                    <div className="col-span-2 md:col-span-4">
                      <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Delivery address (from the order; change it if needed)</label>
                      <textarea rows={2} className="w-full border p-2 rounded-lg text-sm focus:ring-2 focus:ring-indigo-500 outline-none bg-white" value={delAddress} onChange={(e) => setDelAddress(e.target.value)} placeholder="Full delivery address" />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Payment</label>
                      <select className="w-full border p-2 rounded-lg text-sm focus:ring-2 focus:ring-indigo-500 outline-none bg-white" value={b2b.paymentMode} onChange={(e) => setB2b((p) => ({ ...p, paymentMode: e.target.value }))}>
                        <option value="Prepaid">Prepaid</option>
                        <option value="COD">COD</option>
                      </select>
                    </div>
                    {b2b.paymentMode === "COD" && (
                      <div>
                        <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">COD amount (₹)</label>
                        <input type="number" min="0" step="any" className="w-full border p-2 rounded-lg text-sm focus:ring-2 focus:ring-indigo-500 outline-none bg-white" value={b2b.codAmount} onChange={(e) => setB2b((p) => ({ ...p, codAmount: e.target.value }))} />
                      </div>
                    )}
                  </div>

                  <div className="rounded-xl border border-indigo-100 bg-white p-3 space-y-2.5">
                    <p className="text-[11px] font-bold uppercase tracking-wide text-indigo-700">Boxes</p>
                    <div className="grid grid-cols-2 md:grid-cols-5 gap-2.5">
                      <div>
                        <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">No. of boxes</label>
                        <input type="number" min="0" step="any" className="w-full border p-2 rounded-lg text-sm focus:ring-2 focus:ring-indigo-500 outline-none bg-white" placeholder="1"
                          value={b2b.boxCount} onChange={(e) => setB2b((p) => ({ ...p, boxCount: e.target.value }))} />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">{extraBoxes.length ? "Weight of these boxes (kg)" : "Total weight (kg)"}</label>
                        <input type="number" min="0" step="any" className="w-full border p-2 rounded-lg text-sm focus:ring-2 focus:ring-indigo-500 outline-none bg-white" placeholder="e.g. 12.5"
                          value={b2b.weightKg} onChange={(e) => setB2b((p) => ({ ...p, weightKg: e.target.value }))} />
                      </div>
                      {[["l", "Box length (cm)"], ["b", "Box width (cm)"], ["h", "Box height (cm)"]].map(([k, label]) => (
                        <div key={k}>
                          <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">{label}</label>
                          <input type="number" min="0" step="any" className={`w-full border p-2 rounded-lg text-sm focus:ring-2 focus:ring-indigo-500 outline-none bg-white ${!b2bDimsCm ? "border-amber-300" : ""}`} placeholder="cm"
                            value={b2bDims[k]} onChange={(e) => setB2bDims((d) => ({ ...d, [k]: e.target.value }))} />
                        </div>
                      ))}
                    </div>
                    <p className={`text-[11px] font-semibold ${b2bDimsCm ? "text-slate-400" : "text-amber-700"}`}>
                      {b2bDimsCm ? "Box size is from Item Master (Packing and weight) or what you typed. If it was typed, it is offered for saving after booking." : "Item Master has no box size for this item: enter length, width and height of one box so the freight is right (it is then offered for saving in Item Master)."}
                    </p>
                    {extraBoxes.map((x, i) => (
                      <div key={i} className="grid grid-cols-2 md:grid-cols-6 gap-2 items-end rounded-xl border border-indigo-100 bg-indigo-50/40 p-2.5">
                        {[["count", "Boxes of this kind", "1"], ["weightKg", "Weight of these boxes (kg)", "e.g. 8"], ["l", "Length (cm)", ""], ["b", "Width (cm)", ""], ["h", "Height (cm)", ""]].map(([k, label, ph]) => (
                          <div key={k}>
                            <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">{label}</label>
                            <input type="number" min="0" step="any" className="w-full border p-2 rounded-lg text-sm focus:ring-2 focus:ring-indigo-500 outline-none bg-white" placeholder={ph}
                              value={x[k]} onChange={(e) => setExtraBoxes((list) => list.map((row, j) => (j === i ? { ...row, [k]: e.target.value } : row)))} />
                          </div>
                        ))}
                        <button type="button" onClick={() => setExtraBoxes((list) => list.filter((_, j) => j !== i))} className="rounded-lg border border-rose-200 px-2 py-2 text-xs font-bold text-rose-600 hover:bg-rose-50">Remove</button>
                      </div>
                    ))}
                    <button type="button" onClick={() => setExtraBoxes((list) => [...list, { count: "1", weightKg: "", l: "", b: "", h: "" }])} className="rounded-lg border border-indigo-200 bg-white px-3 py-1.5 text-xs font-bold text-indigo-700 hover:bg-indigo-50">
                      + Add a different kind of box (other weight / size)
                    </button>
                    {b2bGroups && <p className="text-[11px] font-semibold text-slate-500">Total: {b2bTotalBoxes} boxes, {Math.round(b2bTotalGrams) / 1000} kg. The first kind is the fields in the first row above.</p>}
                    <WeightLimitNote grams={b2bTotalGrams} limit={COURIER_WEIGHT_LIMITS.delhiveryB2B} />
                  </div>
                  <div className="flex items-center gap-3 flex-wrap text-xs">
                    <button type="button" onClick={estimateFreight} disabled={freightInfo.busy}
                      className="px-3 py-1.5 rounded-lg font-bold border border-indigo-200 text-indigo-700 hover:bg-indigo-50 disabled:opacity-50">
                      {freightInfo.busy ? "Checking freight..." : "Check freight"}
                    </button>
                    {freightInfo.text && <span className="font-semibold text-indigo-700">{freightInfo.text} — filled in Freight Charges</span>}
                    {freightInfo.error && <span className="text-red-600">{freightInfo.error}</span>}
                    <CourierBalanceChip url="/delhivery-b2b/balance" refreshKey={logisticsForm.trackingId} className="ml-auto" />
                  </div>
                  <p className="text-[11px] text-slate-400">Receiver name, address and phone come from the order. The tracking ID will be the LR number Delhivery gives.</p>
                </div>
              )}
              {isDelhiveryCourier && isB2B && b2bPendingJob && !logisticsForm.trackingId && (
                <div className="p-3 bg-amber-50 border border-amber-100 rounded-xl text-xs flex items-center justify-between gap-3 flex-wrap">
                  <span className="text-amber-800">Delhivery accepted the shipment and is still processing it (job {b2bPendingJob}). Do not create it again.</span>
                  <button type="button" onClick={handleFetchB2BLr} disabled={isCreatingShipment} className="px-3 py-2 rounded-xl text-xs font-bold bg-amber-600 text-white hover:bg-amber-700 disabled:opacity-50">
                    {isCreatingShipment ? "Checking..." : "Fetch LR"}
                  </button>
                </div>
              )}
              <div>
                <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">
                  Tracking ID {isPorterCourier && <span className="text-slate-400 normal-case font-medium">(Optional)</span>}
                </label>
                <div className="flex gap-2">
                  <input type="text" className="w-full border p-2.5 rounded-xl text-sm font-mono focus:ring-2 focus:ring-indigo-500 outline-none" placeholder={isPorterCourier ? "Optional for Porter" : "Enter tracking number"} value={logisticsForm.trackingId} onChange={(e) => setLogisticsForm({...logisticsForm, trackingId: e.target.value})} disabled={isDeliveredLogisticsLocked} />
                  {isDelhiveryCourier && !(isB2B && b2bPendingJob && !logisticsForm.trackingId) && (
                    <button
                      type="button"
                      onClick={logisticsForm.trackingId ? handleTrackDelhiveryShipment : handleCreateDelhiveryShipment}
                      disabled={isCreatingShipment || isTrackingShipment || isDeliveredLogisticsLocked}
                      className="shrink-0 px-3 py-2 rounded-xl text-xs font-bold bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50 whitespace-nowrap"
                    >
                      {isCreatingShipment ? "Creating..." : isTrackingShipment ? "Tracking..." : logisticsForm.trackingId ? "Track" : `Create ${logisticsForm.shipmentMode} Shipment`}
                    </button>
                  )}
                  {isDelhiveryCourier && logisticsForm.trackingId && isB2B && (
                    <>
                      <button type="button" onClick={() => handlePrintDelhiveryLabel("std")} disabled={labelBusy}
                        className="shrink-0 px-3 py-2 rounded-xl text-xs font-bold border border-indigo-200 text-indigo-700 hover:bg-indigo-50 disabled:opacity-50 whitespace-nowrap flex items-center gap-1.5">
                        {labelBusy ? <Loader2 size={13} className="animate-spin" /> : <Printer size={13} />} Box labels
                      </button>
                      <button type="button" onClick={() => handlePrintDelhiveryLabel("std", "lr")} disabled={labelBusy}
                        className="shrink-0 px-3 py-2 rounded-xl text-xs font-bold border border-indigo-200 text-indigo-700 hover:bg-indigo-50 disabled:opacity-50 whitespace-nowrap flex items-center gap-1.5">
                        <Printer size={13} /> LR copy
                      </button>
                    </>
                  )}
                  {isDelhiveryCourier && logisticsForm.trackingId && !isB2B && (
                    <>
                      <button type="button" onClick={handleCancelDelhiveryShipment} disabled={isCreatingShipment || isDeliveredLogisticsLocked}
                        title="Cancels this booking at Delhivery; the order can then be booked again"
                        className="shrink-0 px-3 py-2 rounded-xl text-xs font-bold border border-red-200 text-red-700 hover:bg-red-50 disabled:opacity-50 whitespace-nowrap">
                        Cancel shipment
                      </button>
                      <button type="button" onClick={() => handlePrintDelhiveryLabel("A4")} disabled={labelBusy}
                        className="shrink-0 px-3 py-2 rounded-xl text-xs font-bold border border-indigo-200 text-indigo-700 hover:bg-indigo-50 disabled:opacity-50 whitespace-nowrap flex items-center gap-1.5">
                        {labelBusy ? <Loader2 size={13} className="animate-spin" /> : <Printer size={13} />} Label A4
                      </button>
                      <button type="button" onClick={() => handlePrintDelhiveryLabel("4R")} disabled={labelBusy}
                        className="shrink-0 px-3 py-2 rounded-xl text-xs font-bold border border-indigo-200 text-indigo-700 hover:bg-indigo-50 disabled:opacity-50 whitespace-nowrap flex items-center gap-1.5">
                        <Printer size={13} /> Label 4x6
                      </button>
                    </>
                  )}
                </div>
                {bookingStatus && (
                  <div className={`mt-2 p-2.5 rounded-xl text-xs border flex items-start justify-between gap-2 ${
                    bookingStatus.kind === "error" ? "bg-red-50 border-red-200 text-red-700"
                      : bookingStatus.kind === "ok" ? "bg-emerald-50 border-emerald-200 text-emerald-700"
                        : bookingStatus.kind === "info" ? "bg-amber-50 border-amber-200 text-amber-800"
                          : "bg-slate-50 border-slate-200 text-slate-600"}`}>
                    <span className="flex items-center gap-1.5">{bookingStatus.kind === "busy" && <Loader2 size={13} className="animate-spin" />}{bookingStatus.text}</span>
                    {bookingStatus.kind !== "busy" && <button type="button" onClick={() => setBookingStatus(null)} className="font-bold opacity-60 hover:opacity-100">×</button>}
                  </div>
                )}
                {shipmentTrackInfo && (
                  <div className="mt-2 p-2.5 bg-indigo-50 border border-indigo-100 rounded-xl text-xs">
                    <p className="font-bold text-indigo-700">{shipmentTrackInfo.status || "Unknown status"}</p>
                    {shipmentTrackInfo.statusLocation && <p className="text-slate-500">{shipmentTrackInfo.statusLocation}</p>}
                    {shipmentTrackInfo.statusDateTime && <p className="text-slate-400">{shipmentTrackInfo.statusDateTime}</p>}
                  </div>
                )}
              </div>

              <ParcelDetailsModal
                key={parcelAsk ? "open" : "closed"}
                open={!!parcelAsk}
                needWeight={parcelAsk?.needWeight}
                needSize={parcelAsk?.needSize}
                weight={parcelAsk?.weight}
                dims={parcelAsk?.dims}
                maxGrams={parcelAsk?.maxGrams}
                maxNote={parcelAsk?.maxNote}
                onSubmit={answerParcel}
                onCancel={() => answerParcel(null)}
              />
              <BookingConfirmModal
                open={!!bookingConfirm}
                title={bookingConfirm?.title}
                rows={bookingConfirm?.rows}
                amount={bookingConfirm?.amount ?? null}
                amountNote={bookingConfirm?.amountNote}
                warning={bookingConfirm?.warning}
                onConfirm={() => answerBooking(true)}
                onCancel={() => answerBooking(false)}
              />

              {isIndiaPostCourier && (
                <IndiaPostDispatchPanel
                  key={logisticsBatch?.[0]?.orderGuid || logisticsBatch?.[0]?._orderId}
                  orderGuid={logisticsBatch?.[0]?.orderGuid || logisticsBatch?.[0]?._orderId}
                  item={logisticsBatch?.[0]}
                  suggested={indiaPostSuggestion}
                  trackingId={logisticsForm.trackingId}
                  disabled={isDeliveredLogisticsLocked}
                  onReleased={() => { setLogisticsForm((prev) => ({ ...prev, trackingId: "" })); setShipmentTrackInfo(null); toast.success("Shipment released. You can book it again."); }}
                  onCreated={(s) => { setLogisticsForm((prev) => ({ ...prev, trackingId: s.barcode, freightCharges: s.tariff != null ? s.tariff : prev.freightCharges })); offerSaveUnitPacking({ weightGrams: s.weight, dims: { l: s.length, b: s.breadth, h: s.height } }); }}
                />
              )}

              {isDelhiveryCourier && logisticsForm.trackingId && !isDeliveredLogisticsLocked && (
                <div className="p-4 bg-amber-50 rounded-2xl border border-amber-100">
                  <label className="block text-xs font-bold text-amber-700 mb-2 uppercase tracking-wide flex items-center gap-2">
                    <Truck size={14} /> Request Delhivery Pickup
                  </label>
                  <div className="grid grid-cols-3 gap-2">
                    <input
                      type="date"
                      className="border p-2 rounded-lg text-xs focus:ring-2 focus:ring-amber-500 outline-none"
                      value={pickupForm.pickupDate}
                      onChange={(e) => setPickupForm({ ...pickupForm, pickupDate: e.target.value })}
                    />
                    <input
                      type="time"
                      className="border p-2 rounded-lg text-xs focus:ring-2 focus:ring-amber-500 outline-none"
                      value={pickupForm.pickupTime}
                      onChange={(e) => setPickupForm({ ...pickupForm, pickupTime: e.target.value })}
                    />
                    <input
                      type="number"
                      min="1"
                      className="border p-2 rounded-lg text-xs focus:ring-2 focus:ring-amber-500 outline-none"
                      placeholder="Packages"
                      value={pickupForm.packageCount}
                      onChange={(e) => setPickupForm({ ...pickupForm, packageCount: e.target.value })}
                    />
                  </div>
                  <button
                    type="button"
                    onClick={handleRequestDelhiveryPickup}
                    disabled={isRequestingPickup}
                    className="mt-2 w-full px-3 py-2 rounded-xl text-xs font-bold bg-amber-600 text-white hover:bg-amber-700 disabled:opacity-50"
                  >
                    {isRequestingPickup ? "Requesting..." : "Request Pickup"}
                  </button>
                  {pickupResult && (
                    <p className={`mt-2 text-xs font-semibold ${pickupResult.ok ? "text-emerald-700" : "text-red-600"}`}>{pickupResult.message}</p>
                  )}
                </div>
              )}

              </AccordionSection>

              {logisticsForm.logisticsStatus === "Delivered" && (
                <AccordionSection icon={UploadCloud} title="Delivery proof (POD)" summary={logisticsForm.podFile ? logisticsForm.podFile.name : (logisticsForm.existingPodName ? "POD uploaded" : "")} required open={logSec.delivery} onToggle={() => toggleLogSec("delivery")} nextTitle="Packaging & installation" onNext={() => goLogNext("packaging")}>
                <div className="p-4 bg-orange-50 rounded-2xl border border-orange-100">
                  <label className="block text-xs font-bold text-orange-700 mb-2 uppercase tracking-wide flex items-center gap-2">
                    <UploadCloud size={14} /> Delivery Proof (POD)
                  </label>
                  {logisticsBatch?.some(item => item.podFilename) && !logisticsForm.dpodFile && (
                    <p className="text-xs text-emerald-700 bg-emerald-50 border border-emerald-100 rounded-lg px-2.5 py-1.5 mb-2 flex items-center gap-1.5">
                      <CheckCircle size={12} /> POD already uploaded — choose a file below only to replace it.
                    </p>
                  )}
                  <input
                    type="file"
                    onChange={handleFileChange}
                    className="block w-full text-sm text-slate-500
                      file:mr-4 file:py-2.5 file:px-4
                      file:rounded-xl file:border-0
                      file:text-sm file:font-semibold
                      file:bg-orange-100 file:text-orange-700
                      hover:file:bg-orange-200 transition cursor-pointer"
                  />
                  <p className="text-xs text-orange-600 mt-2">Required before marking any order as Delivered.</p>
                  <div className="mt-4 pt-3 border-t border-orange-100">
                    <label className="block text-xs font-bold text-orange-700 mb-1.5 uppercase tracking-wide">
                      Delivered Date <span className="normal-case font-semibold text-orange-400">(optional)</span>
                    </label>
                    <input
                      type="date"
                      value={logisticsForm.deliveredDate || ""}
                      max={new Date().toISOString().slice(0, 10)}
                      onChange={(e) => setLogisticsForm((prev) => ({ ...prev, deliveredDate: e.target.value }))}
                      className="w-full border border-orange-200 bg-white p-2 rounded-xl text-sm focus:ring-2 focus:ring-orange-400 outline-none"
                    />
                  </div>
                </div>
                </AccordionSection>
              )}

              <AccordionSection icon={Package} title="Packaging & installation" summary={logisticsForm.includePackaging === "yes" ? "Packaging cost included" : ""} open={logSec.packaging} onToggle={() => toggleLogSec("packaging")}>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
                <div className="p-4 bg-pink-50 rounded-2xl border border-pink-100">
                  <div className="flex items-center justify-between mb-2">
                    <label className="text-xs font-bold text-pink-700 flex items-center gap-2"><Package size={14} /> Include Packaging Cost?</label>
                    <select className="text-xs border-pink-200 rounded-lg p-1 outline-none bg-white text-pink-700 font-bold" value={logisticsForm.includePackaging} onChange={handlePackagingToggle} disabled={isDeliveredLogisticsLocked}>
                      <option value="no">No</option>
                      <option value="yes">Yes</option>
                    </select>
                  </div>
                  {logisticsForm.includePackaging === "yes" && (
                    <input type="number" className="w-full border border-pink-200 p-2 rounded-xl text-sm focus:ring-2 focus:ring-pink-500 outline-none" placeholder="Enter packaging cost" value={logisticsForm.packagingCost} onChange={(e) => setLogisticsForm({...logisticsForm, packagingCost: e.target.value})} disabled={isDeliveredLogisticsLocked} />
                  )}
                </div>

                <div className="p-4 bg-amber-50 rounded-2xl border border-amber-100">
                  <label className="text-xs font-bold text-amber-700 flex items-center gap-2 mb-2"><RotateCcw size={14} /> Send Back to Billing</label>
                  <p className="text-[10px] text-amber-600 mb-2">If information is incorrect, add a reason and send this back to Billing.</p>
                  <input
                    type="text"
                    className="w-full border border-amber-200 p-2 rounded-xl text-sm focus:ring-2 focus:ring-amber-500 outline-none mb-3 bg-white"
                    placeholder="Reason for sending back (Required)"
                    value={logisticsForm.sendBackRemark}
                    onChange={(e) => setLogisticsForm({...logisticsForm, sendBackRemark: e.target.value})}
                    disabled={isDeliveredLogisticsLocked}
                  />

                  <button
                    type="button"
                    onClick={handleSendBackToBilling}
                    disabled={!logisticsForm.sendBackRemark?.trim() || isDeliveredLogisticsLocked || isSendingBackToBilling}
                    className="w-full py-2 bg-white border border-amber-300 text-amber-700 font-bold rounded-xl hover:bg-amber-100 transition shadow-sm disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {isSendingBackToBilling ? "Sending..." : "Send Back"}
                  </button>
                </div>
              </div>
              </AccordionSection>

              <div className="flex gap-3 pt-3 pb-1 sticky bottom-0 bg-white border-t border-slate-100">
                <button type="button" onClick={() => setLogisticsBatch(null)} className="flex-1 py-3 bg-slate-100 text-slate-600 font-bold rounded-xl hover:bg-slate-200 transition">Cancel</button>
                {logisticsBatch?.[0]?._orderId && (
                  <button type="button" onClick={() => setMailFor({ orderGuid: logisticsBatch[0]._orderId, label: logisticsBatch[0].orderid || logisticsBatch[0].customer || "", auto: false })}
                    title="Write or send a mail for this order (tracking mail, warranty mail, any template)"
                    className="flex-1 py-3 bg-white border border-indigo-200 text-indigo-700 font-bold rounded-xl hover:bg-indigo-50 transition flex items-center justify-center gap-1.5"><Mail size={15} /> Send mail</button>
                )}
                <button type="submit" disabled={isSavingLogistics} className="flex-1 py-3 bg-indigo-600 text-white font-bold rounded-xl hover:bg-indigo-700 transition shadow-lg shadow-indigo-200 disabled:opacity-50 disabled:cursor-not-allowed">{isSavingLogistics ? "Saving..." : "Save Update"}</button>
              </div>
            </form>
        </div>
        }
      />
      </>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 p-4 md:p-6 pb-24 space-y-6 relative">
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <div className="p-2 bg-gradient-to-br from-amber-500 to-orange-600 rounded-lg shadow-md shadow-amber-500/25 text-white">
              <Truck size={18} />
            </div>
            <h1 className="text-2xl font-extrabold text-slate-800 tracking-tight">Dispatch Dashboard</h1>
          </div>
          <p className="text-sm text-slate-500 font-medium">Manage shipments & track order status</p>
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6 gap-3 sm:gap-4">
        <StatCard icon={Box} label="Dispatch" value={dashboardStats.totalDispatch} color="bg-indigo-50 text-indigo-600" onClick={() => handleTabChange("active")} />
        <StatCard icon={Clock} label="Packing in Process" value={dashboardStats.packingCount} color="bg-amber-50 text-amber-600" onClick={() => handleTabChange("active")} />
        <StatCard icon={Truck} label="In Transit" value={dashboardStats.inTransitCount} color="bg-blue-50 text-blue-600" onClick={() => handleTabChange("in_transit")} />
        <StatCard icon={FileText} label="POD Pending" value={dashboardStats.podPendingCount} color="bg-amber-50 text-amber-700" onClick={() => handleTabChange("pod_pending")} />
        <StatCard icon={CheckCircle} label="Delivered" value={dashboardStats.deliveredCount} color="bg-emerald-50 text-emerald-600" onClick={() => handleTabChange("delivered")} />
        <StatCard icon={RotateCcw} label="RTO" value={dashboardStats.rtoCount} color="bg-red-50 text-red-600" onClick={() => handleTabChange("rto")} />
        {isAdmin && (
            <StatCard className="col-span-2 md:col-span-2" icon={Banknote} label=" Charges" value={`₹${dashboardStats.totalFreight.toLocaleString("en-IN")}`} color="bg-purple-50 text-purple-600" subText=" Freight Cost" />
        )}
        {(isAdmin || isAccountant || isSupervisor) && (
            <StatCard className="col-span-2 md:col-span-2" icon={Package} label="Cost" value={`₹${dashboardStats.totalPackagingCost.toLocaleString("en-IN")}`} color="bg-pink-50 text-pink-600" subText=" Packaging Cost" />
        )}
        <div className="col-span-full flex flex-wrap items-center justify-between gap-3 mt-1">
            <div className="flex flex-nowrap overflow-x-auto max-w-full w-fit bg-slate-100 p-1 rounded-xl">
              <button onClick={() => handleTabChange("active")} className={`flex items-center gap-1.5 whitespace-nowrap shrink-0 px-4 py-2 rounded-lg text-xs font-semibold transition-all ${activeTabView === "active" ? "bg-white text-emerald-700 shadow-sm" : "text-slate-500 hover:text-slate-700"}`}><CheckCircle size={14} /> Active</button>
              <button onClick={() => handleTabChange("in_transit")} className={`flex items-center gap-1.5 whitespace-nowrap shrink-0 px-4 py-2 rounded-lg text-xs font-semibold transition-all ${activeTabView === "in_transit" ? "bg-white text-blue-700 shadow-sm" : "text-slate-500 hover:text-slate-700"}`}><Truck size={14} /> In Transit</button>
              <button onClick={() => handleTabChange("pod_pending")} className={`flex items-center gap-1.5 whitespace-nowrap shrink-0 px-4 py-2 rounded-lg text-xs font-semibold transition-all ${activeTabView === "pod_pending" ? "bg-white text-amber-700 shadow-sm" : "text-slate-500 hover:text-slate-700"}`}><FileText size={14} /> POD Pending{podPendingGroupCount > 0 ? ` (${podPendingGroupCount})` : ""}</button>
              <button onClick={() => handleTabChange("delivered")} className={`flex items-center gap-1.5 whitespace-nowrap shrink-0 px-4 py-2 rounded-lg text-xs font-semibold transition-all ${activeTabView === "delivered" ? "bg-white text-emerald-700 shadow-sm" : "text-slate-500 hover:text-slate-700"}`}><CheckCircle size={14} /> Delivered</button>
              <button onClick={() => handleTabChange("rto")} className={`flex items-center gap-1.5 whitespace-nowrap shrink-0 px-4 py-2 rounded-lg text-xs font-semibold transition-all ${activeTabView === "rto" ? "bg-white text-rose-700 shadow-sm" : "text-slate-500 hover:text-slate-700"}`}><RotateCcw size={14} /> RTO</button>
              <button onClick={() => handleTabChange("cancelled")} className={`flex items-center gap-1.5 whitespace-nowrap shrink-0 px-4 py-2 rounded-lg text-xs font-semibold transition-all ${activeTabView === "cancelled" ? "bg-white text-red-700 shadow-sm" : "text-slate-500 hover:text-slate-700"}`}><XCircle size={14} /> Cancelled</button>
            </div>
          {canManagePackaging && (
              <button onClick={() => setShowPackagingModal(true)} className="flex items-center gap-2 bg-pink-50 text-pink-700 px-4 py-2 rounded-xl text-xs font-bold border border-pink-100 hover:bg-pink-100 transition shadow-sm"><Package size={14} />Packaging Cost & Dimensions</button>
          )}
        </div>
      </div>

      {showPreview && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-in fade-in duration-200">
          <div className="bg-white rounded-3xl shadow-2xl w-full max-w-5xl h-[90vh] flex flex-col overflow-hidden animate-in zoom-in duration-200">
            <div className="p-6 border-b border-slate-100 flex justify-between items-center bg-slate-50/50">
              <div className="flex items-center gap-3">
                <div className="bg-indigo-600 p-2.5 rounded-xl text-white shadow-lg shadow-indigo-100">
                  <FileText size={22} />
                </div>
                <div>
                  <h3 className="text-xl font-black text-slate-800 tracking-tight">{previewTitle}</h3>
                  <p className="text-xs font-bold text-slate-500 uppercase tracking-widest mt-0.5">Verification Mode</p>
                </div>
              </div>
              <button onClick={() => setShowPreview(false)} className="p-2.5 hover:bg-slate-200 rounded-xl text-slate-400 hover:text-slate-600 transition-all"><X size={24} /></button>
            </div>
            <div className="flex-1 bg-slate-100 overflow-auto p-4 flex justify-center items-center">
              {previewUrl.toLowerCase().endsWith('.pdf') ? (
                <iframe src={`${previewUrl}#toolbar=0`} className="w-full h-full rounded-2xl border-0 shadow-xl bg-white" title="PDF Preview" />
              ) : (
                <img src={previewUrl} alt="Document Preview" className="max-w-full max-h-full object-contain rounded-2xl shadow-2xl" onError={(e) => { e.target.src = "https://placehold.co/600x400?text=Preview+Not+Available"; }} />
              )}
            </div>
            <div className="p-4 border-t border-slate-100 flex justify-end bg-slate-50/50">
              <button onClick={() => setShowPreview(false)} className="bg-slate-800 text-white px-10 py-3 rounded-2xl font-black text-sm hover:bg-slate-900 transition-all shadow-lg shadow-slate-200 active:scale-95">Close Preview</button>
            </div>
          </div>
        </div>
      )}

      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap gap-2 w-full items-center">
          <div className="relative flex-1 min-w-[220px] max-w-sm group">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input className="w-full border border-slate-200 pl-9 pr-3 py-2.5 rounded-xl text-sm focus:ring-2 focus:ring-amber-500 outline-none transition-all shadow-sm" placeholder="Search orders..." value={searchTerm} onChange={(e) => { setSearchTerm(e.target.value); setCurrentPage(1); }} />
            {searchTerm && <button onClick={() => setSearchTerm("")} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"><X size={14} /></button>}
          </div>
          <div className="relative">
            <select
              value={platformFilter}
              onChange={(e) => { setPlatformFilter(e.target.value); setCurrentPage(1); }}
              className="appearance-none border border-slate-200 bg-white pl-3 pr-8 py-2.5 rounded-xl text-xs font-bold text-slate-700 focus:ring-2 focus:ring-amber-500 outline-none shadow-sm cursor-pointer"
            >
              <option value="All">All Platforms</option>
              {platformOptions.map((p) => (
                <option key={p.name} value={p.name}>{p.name}</option>
              ))}
            </select>
            <ChevronDown size={13} className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
          </div>
          <div className="relative">
            <select
              value={courierFilter}
              onChange={(e) => { setCourierFilter(e.target.value); setCurrentPage(1); }}
              className="appearance-none border border-slate-200 bg-white pl-3 pr-8 py-2.5 rounded-xl text-xs font-bold text-slate-700 focus:ring-2 focus:ring-amber-500 outline-none shadow-sm cursor-pointer"
              title="Delivery platform / courier partner"
            >
              <option value="All">All Delivery Platforms</option>
              {courierOptions.map((c) => (
                <option key={c.key} value={c.key}>{c.label}</option>
              ))}
              <option value="__none__">Not assigned</option>
            </select>
            <ChevronDown size={13} className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
          </div>
          <div className="relative">
            <select
              value={freightFilter}
              onChange={(e) => { setFreightFilter(e.target.value); setCurrentPage(1); }}
              className="appearance-none border border-slate-200 bg-white pl-3 pr-8 py-2.5 rounded-xl text-xs font-bold text-slate-700 focus:ring-2 focus:ring-amber-500 outline-none shadow-sm cursor-pointer"
              title="Freight charges added on the order or not"
            >
              <option value="All">Freight: All</option>
              <option value="added">Freight added</option>
              <option value="none">Freight not added</option>
            </select>
            <ChevronDown size={13} className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
          </div>
          <DayFilterSelect
            value={dayFilter}
            onChange={(v) => { setDayFilter(v); setCurrentPage(1); }}
            customStart={customStart}
            onCustomStartChange={setCustomStart}
            customEnd={customEnd}
            onCustomEndChange={setCustomEnd}
          />
          <button onClick={toggleSelectionMode} className={`flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-sm font-medium transition-all ${isSelectionMode ? "bg-slate-800 text-white shadow-lg" : "bg-white border border-slate-200 text-slate-600 hover:bg-slate-50 shadow-sm"}`}>{isSelectionMode ? <X size={14} /> : <CheckSquare size={14} />}{isSelectionMode ? "Cancel" : "Select"}</button>
        </div>
        <FilterChips
          onClearAll={clearAllFilters}
          chips={[
            platformFilter !== "All" && { key: "platform", label: "Platform", value: platformFilter, onClear: () => { setPlatformFilter("All"); setCurrentPage(1); } },
            courierFilter !== "All" && { key: "delivery", label: "Delivery", value: courierFilter === "__none__" ? "Not assigned" : (courierOptions.find((c) => c.key === courierFilter)?.label || courierFilter), onClear: () => { setCourierFilter("All"); setCurrentPage(1); } },
            freightFilter !== "All" && { key: "freight", label: "Freight", value: freightFilter === "added" ? "Added" : "Not added", onClear: () => { setFreightFilter("All"); setCurrentPage(1); } },
            dayFilter !== "all" && { key: "date", label: "Date", value: dayFilter === "custom" ? [customStart, customEnd].filter(Boolean).join(" to ") || "Custom" : (dayOptionList.find((o) => o.key === dayFilter)?.label || dayFilter), onClear: () => { setDayFilter("all"); setCustomStart(""); setCustomEnd(""); setCurrentPage(1); } },
          ].filter(Boolean)}
        />
      </div>

      <div className={`bg-white rounded-2xl border shadow-sm overflow-hidden ${currentTabTheme.container}`}>
        <div className="overflow-x-auto min-h-[300px]">
          <table className="w-full text-sm">
            <thead className={`text-[10px] uppercase font-bold tracking-wider border-b ${currentTabTheme.head}`}>
              <tr>
                {isSelectionMode && <th className="w-10 p-3 text-center"><input type="checkbox" onChange={handleSelectAll} checked={currentDispatches.length > 0 && selectedIndices.length === currentDispatches.length} className="w-4 h-4 rounded border-slate-300 text-amber-600 focus:ring-amber-500" /></th>}
                <th className="w-10 p-3 text-center">#</th>
                <th className="p-3 text-left">Order ID</th>
                <th className="p-3 text-left">Platform</th>
                <th className="p-3 text-left">Model</th>
                <th className="p-3 text-center">Order Value</th>
                <th className="p-3 text-center">Dispatch Date</th>
                <th className="p-3 text-center">Last Delivery</th>
                <th className="p-3 text-left">Contact No.</th>
                <th className="p-3 text-left">Status</th>
                {!isSelectionMode && <th className="w-24 p-3 text-center">Action</th>}
              </tr>
            </thead>
            <tbody key={activeTabView} className={`ims-fade divide-y ${currentTabTheme.divider}`}>
              {currentDispatches.length === 0 ? (
                <tr><td colSpan="100" className="p-4"><EmptyState icon={Package} title="No records found" hint="Try different search criteria" actionLabel={anyFilterOn || searchTerm ? "Clear filters and search" : undefined} onAction={clearAllFilters} /></td></tr>
              ) : (
                currentDispatches.map((group, index) => {
                  const item = group[0];
                  const isMultiple = group.length > 1;
                  const dbModelName = item.modelName;
                  const lookupId = item.serialNumberId || item.serialNumberGuid || item.serialGuid || item.serialId;
                  const { model: calculatedModel } = getDetails(lookupId, item);
                  const displayModel = dbModelName || calculatedModel || "-";
                  const isSelected = selectedIndices.includes(index);
                  // const hasReturnedItems = group.some((groupItem) => checkIsReturned(groupItem));
                  const isCancelled = item.isDeleted || item.status === "Order Cancelled";
                  const totalSellPrice = group.reduce((sum, i) => {
                    const returned = checkIsReturned(i);
                    if (returned) return sum;
                    // sellingPrice is per-unit; serialized rows are always
                    // quantity 1 (one row per serial) but non-serialized rows
                    // collapse multiple units into a single row, so this must
                    // multiply by quantity or it undercounts those lines.
                    return sum + (Number(i.sellingPrice) || 0) * (Number(i.quantity) || 1);
                  }, 0);
                  let displayStatus = getEffectiveDispatchStatus(item) || "Packing in Process";
                  if (item.status === "Order Cancelled") displayStatus = "Cancelled";
                  if (displayStatus === "Ready for Dispatch") displayStatus = "Packing in Process";
                  const statusStyle = statusChipClass(displayStatus === "Cancelled" ? "Order Cancelled" : displayStatus);
                  const rowUrgencyClass = getRowUrgencyClasses(group);
                  const deadlineDate = item.lastDeliveryDate;
                  const urgencyInfo = getDeadlineUrgency(deadlineDate, getEffectiveDispatchStatus(item));
                  const selectedRowClass = isCancelled ? TAB_THEMES.cancelled.selectedRow : currentTabTheme.selectedRow;
                  const hoverRowClass = isCancelled ? TAB_THEMES.cancelled.hoverRow : currentTabTheme.hoverRow;
                  const [colorClass, intensity] = (item.rowColor || "").split("|");
                  return (
                    <tr key={index} style={{ "--row-opacity": intensity ? parseInt(intensity) / 100 : undefined, backgroundColor: tagRowBackground(item.tags) }} className={`transition-all ${rowUrgencyClass} ${isSelected ? selectedRowClass : !rowUrgencyClass ? hoverRowClass : (urgencyInfo.level === "overdue" || urgencyInfo.level === "today" ? "hover:bg-red-100/70" : urgencyInfo.level === "critical" ? "hover:bg-orange-100/50" : "hover:bg-amber-100/50")} ${colorClass || (item.rowColor && !item.rowColor.includes('|') ? item.rowColor : '')}`} onClick={() => isSelectionMode && handleSelectOne(index)}>
                      {isSelectionMode && <td className="p-3 text-center"><input type="checkbox" checked={isSelected} onChange={() => handleSelectOne(index)} onClick={(e) => e.stopPropagation()} className="w-4 h-4 rounded border-slate-300 text-amber-600 focus:ring-amber-500" /></td>}
                      <td className="p-3 text-center text-slate-400 font-medium">{(currentPage - 1) * itemsPerPage + index + 1}</td>
                      <td className="p-3">
                        <button onClick={(e) => handleViewOrder(e, group)} className={`text-xs font-mono font-bold text-left hover:underline ${isCancelled ? "text-slate-400 line-through" : "text-indigo-600"}`}>{item.orderid || item.customerName || item.customer || "-"}</button>
                      </td>
                      <td className="p-3"><span className={`text-xs font-semibold text-indigo-600 bg-indigo-50 px-2 py-1 rounded-md ${isCancelled ? "line-through text-slate-400 bg-slate-100" : ""}`}>{item.firmName}</span></td>
                      <td className="p-3"><span className="text-xs text-slate-600 font-medium">{isMultiple ? `Multiple (${group.length})` : displayModel}</span></td>
                      <td className="p-3 text-center"><span className={`text-xs font-bold ${isCancelled ? "text-slate-400 line-through" : "text-emerald-600"}`}>₹{totalSellPrice.toLocaleString("en-IN")}</span></td>
                      <td className="p-3 text-center"><span className="text-[11px] text-slate-500 font-mono">{item.dispatchDate ? format(new Date(item.dispatchDate), "dd MMM yyyy") : "-"}</span></td>
                      <td className="p-3 text-center">
                        <div className="flex flex-col items-center gap-1">
                          <span className={`text-[11px] font-mono ${urgencyInfo.level === "overdue" ? "text-red-600 font-bold" : urgencyInfo.level === "today" ? "text-red-600 font-bold" : urgencyInfo.level === "critical" ? "text-orange-600 font-bold" : urgencyInfo.level === "warning" ? "text-amber-600 font-semibold" : "text-slate-500"}`}>{deadlineDate ? format(new Date(deadlineDate), "dd MMM yyyy") : "-"}</span>
                          <DeadlineBadge lastDeliveryDate={deadlineDate} status={getEffectiveDispatchStatus(item)} />
                        </div>
                      </td>
                      <td className="p-3">{item.contactNumber ? <div className="flex items-center gap-1 text-slate-600 text-xs"><Phone size={10} className="text-slate-400" /> {item.contactNumber}</div> : <span className="text-xs text-slate-400">-</span>}</td>
                      <td className="p-3"><span className={`text-[10px] font-bold px-2 py-0.5 rounded border w-fit whitespace-nowrap ${statusStyle}`}>{displayStatus}</span></td>
                      {!isSelectionMode && (
                        <td className="p-3 text-center">
                          <div className="flex items-center justify-center gap-1.5">
                            <button onClick={(e) => openAppearanceModal(e, item)} className="p-1.5 bg-white border border-slate-200 text-slate-400 hover:text-indigo-600 hover:border-indigo-200 rounded-lg transition-all shadow-sm" title="Appearance & Tags"><Palette size={13} /></button>
                            {isCancelled ? (canManage ? <button onClick={(e) => { e.stopPropagation(); handleSingleRestoreClick(group); }} className="flex items-center gap-1 px-2 py-1.5 bg-emerald-50 text-emerald-700 rounded-lg hover:bg-emerald-100 transition text-[10px] font-bold mx-auto"><RotateCcw size={12} /> Restore</button> : <span className="text-[9px] text-slate-400">Admin</span>) : (
                              <>
                                {canManage && <button onClick={(e) => { e.stopPropagation(); handleLogisticsClick(group); }} title="Update Logistics" className="p-1.5 text-indigo-500 hover:text-indigo-700 hover:bg-indigo-50 rounded-lg transition"><Truck size={14} /></button>}
                                <button onClick={(e) => { e.stopPropagation(); handleSingleDeleteClick(group); }} title="Soft Delete" className={`p-1.5 rounded-lg transition ${canManage ? "text-slate-400 hover:text-red-500 hover:bg-red-50" : "text-slate-200 cursor-not-allowed"}`} disabled={!canManage}><Trash2 size={14} /></button>
                              </>
                            )}
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
          <Pagination currentPage={currentPage} pageSize={itemsPerPage} totalRecords={allGroupedDispatches.length} onPageChange={setCurrentPage} onPageSizeChange={(n) => { setItemsPerPage(n); setCurrentPage(1); }} />
      </div>

      {selectedIndices.length > 0 && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 bg-slate-900 text-white px-5 py-2.5 rounded-full shadow-2xl flex items-center gap-4 z-50">
          <span className="font-bold text-xs bg-slate-800 px-3 py-1 rounded-full border border-slate-700">{selectedIndices.length} Selected</span>
          {activeTabView !== "cancelled" ? <button onClick={handleBulkDeleteClick} className="flex items-center gap-1.5 text-xs hover:text-red-400 transition font-medium"><Trash2 size={14} /> Cancel</button> : <button onClick={handleBulkRestoreClick} className="flex items-center gap-1.5 text-xs hover:text-emerald-400 transition font-medium"><RotateCcw size={14} /> Restore</button>}
          <button onClick={() => { setSelectedIndices([]); setIsSelectionMode(false); }} className="text-slate-500 hover:text-white transition"><X size={16} /></button>
        </div>
      )}

      {showDeleteModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm p-5">
            <h3 className="text-lg font-bold text-slate-800 mb-2 text-center flex items-center justify-center gap-2"><AlertCircle className="text-red-500" /> Confirm Cancel</h3>
            <textarea className="w-full border p-3 rounded-xl text-sm mb-3 focus:ring-2 focus:ring-red-500 outline-none" rows="2" placeholder="Reason is required..." value={deleteReason} onChange={(e) => setDeleteReason(e.target.value)} autoFocus />
            {(deleteChargesTotal.freight > 0 || deleteChargesTotal.packaging > 0) && (
              <label className="flex items-start gap-2 mb-4 p-2.5 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-800 cursor-pointer">
                <input type="checkbox" className="mt-0.5" checked={clearChargesOnCancel} onChange={(e) => setClearChargesOnCancel(e.target.checked)} />
                <span>
                  This order has <b>₹{deleteChargesTotal.freight.toLocaleString("en-IN")}</b> freight
                  {deleteChargesTotal.packaging > 0 && <> and <b>₹{deleteChargesTotal.packaging.toLocaleString("en-IN")}</b> packaging</>} charges.
                  Also clear these charges on cancel?
                </span>
              </label>
            )}
            <div className="flex gap-2"><button onClick={() => setShowDeleteModal(false)} className="flex-1 py-2 bg-slate-100 rounded-xl text-sm font-bold text-slate-600">Keep</button><button onClick={confirmDelete} disabled={isDeleting} className="flex-1 py-2 bg-red-600 text-white rounded-xl text-sm font-bold hover:bg-red-700 transition flex items-center justify-center gap-2">{isDeleting ? "Cancelling..." : "Cancel Items"}</button></div>
          </div>
        </div>
      )}

      {showRestoreModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm p-5">
            <h3 className="text-lg font-bold text-slate-800 mb-2 text-center">Confirm Restore</h3>
            <div className="flex gap-2"><button onClick={() => setShowRestoreModal(false)} className="flex-1 py-2 bg-slate-100 rounded-xl text-sm font-bold text-slate-600">Cancel</button><button onClick={confirmRestore} disabled={isRestoring} className="flex-1 py-2 bg-emerald-600 text-white rounded-xl text-sm font-bold disabled:opacity-50">{isRestoring ? "Restoring..." : "Restore"}</button></div>
          </div>
        </div>
      )}

      {showPackagingModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-[96vw] p-6 flex flex-col max-h-[94vh] h-[94vh]">
            <div className="flex justify-between items-center mb-4 shrink-0 gap-3">
              <h3 className="text-lg font-bold text-slate-800 flex items-center gap-2"><Package className="text-pink-500" size={20} /> Packaging Cost & Dimensions <span className="text-xs font-bold text-slate-400">({packagingList.length} products)</span></h3>
              <div className="flex items-center gap-2">
                <input ref={packagingImportInputRef} type="file" accept=".xlsx,.xls" className="hidden" onChange={handleImportPackagingFileChosen} />
                <button
                  onClick={handleExportPackaging}
                  disabled={exportingPackaging}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-50 text-emerald-700 hover:bg-emerald-100 transition-colors disabled:opacity-50"
                  title="Export to Excel"
                >
                  {exportingPackaging ? <Loader2 size={13} className="animate-spin" /> : <FileDown size={13} />} Export
                </button>
                <button
                  onClick={() => packagingImportInputRef.current?.click()}
                  disabled={importingPackaging}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-indigo-50 text-indigo-700 hover:bg-indigo-100 transition-colors disabled:opacity-50"
                  title="Import from an Excel file in the same format as Export"
                >
                  {importingPackaging ? <Loader2 size={13} className="animate-spin" /> : <FileSpreadsheet size={13} />} Import
                </button>
                <button onClick={() => setShowPackagingModal(false)} className="p-2 hover:bg-slate-100 rounded-full"><X size={18} /></button>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 mb-3 shrink-0">
              <div className="relative flex-1 min-w-[220px] max-w-md">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  value={packagingSearch}
                  onChange={(e) => setPackagingSearch(e.target.value)}
                  placeholder="Search product, model or brand..."
                  className="w-full pl-9 pr-3 py-2 border border-slate-200 rounded-xl text-sm bg-slate-50 focus:bg-white outline-none focus:ring-2 focus:ring-pink-200"
                />
              </div>
              {[["all", "All"], ["serialized", "Serialized"], ["nonSerialized", "Non-serialized"]].map(([key, label]) => (
                <button
                  key={key}
                  onClick={() => setPackagingType(key)}
                  className={`px-3 py-2 rounded-xl text-xs font-bold border transition-colors ${packagingType === key ? "bg-pink-50 border-pink-300 text-pink-700" : "bg-white border-slate-200 text-slate-500 hover:bg-slate-50"}`}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="flex-1 overflow-auto border border-slate-200 rounded-xl min-h-0">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 text-xs text-slate-500 uppercase font-bold sticky top-0 z-10">
                  <tr>
                    <th className="px-4 py-3 w-12">#</th>
                    <th className="px-4 py-3">Product</th>
                    <th className="px-4 py-3">Model / Variant</th>
                    <th className="px-4 py-3">Brand</th>
                    <th className="px-4 py-3">Type</th>
                    <th className="px-4 py-3 text-right">Cost</th>
                    <th className="px-3 py-3 text-right">L (cm)</th>
                    <th className="px-3 py-3 text-right">W (cm)</th>
                    <th className="px-3 py-3 text-right">H (cm)</th>
                    <th className="px-3 py-3 text-right">Weight (kg)</th>
                    <th className="px-4 py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {packagingLoading && packagingList.length === 0 && (
                    <tr><td colSpan={11} className="px-4 py-10 text-center text-slate-400"><Loader2 size={18} className="inline animate-spin mr-2" />Loading products...</td></tr>
                  )}
                  {!packagingLoading && visiblePackagingModels.length === 0 && (
                    <tr><td colSpan={11} className="px-4 py-10 text-center text-slate-400 text-sm">No products found{packagingSearch || packagingType !== "all" ? " for this filter" : ""}.</td></tr>
                  )}
                  {visiblePackagingModels.map((model, idx) => {
                    const isEditing = editingModelId === model.guid;
                    return (
                      <tr key={model.guid} className="hover:bg-slate-50">
                        <td className="px-4 py-3 text-xs font-semibold text-slate-400">{idx + 1}</td>
                        <td className="px-4 py-3 font-semibold text-slate-800 max-w-[320px]">{model.itemName}</td>
                        <td className="px-4 py-3 font-medium text-slate-600 max-w-[380px]">{model.name}</td>
                        <td className="px-4 py-3 text-slate-500 whitespace-nowrap">{model.company || "—"}</td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <span className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full ${model.isSerialized ? "bg-indigo-50 text-indigo-600" : "bg-amber-50 text-amber-600"}`}>
                            {model.isSerialized ? "Serialized" : "Non-serialized"}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right font-mono">{isEditing ? <input type="number" className="w-20 border border-indigo-300 rounded px-2 py-1 text-right text-xs focus:ring-2 focus:ring-indigo-500 outline-none" value={tempCost} onChange={(e) => setTempCost(e.target.value)} autoFocus /> : <span className={model.packagingCost > 0 ? "text-pink-600 font-bold" : "text-slate-400"}>₹{Number(model.packagingCost || 0).toLocaleString()}</span>}</td>
                        <td className="px-3 py-3 text-right font-mono">{isEditing ? <input type="number" min="0" step="0.1" className="w-16 border border-indigo-300 rounded px-2 py-1 text-right text-xs focus:ring-2 focus:ring-indigo-500 outline-none" value={tempLength} onChange={(e) => setTempLength(e.target.value)} placeholder="L" /> : <span className={model.packageLength ? "text-slate-700" : "text-slate-300"}>{model.packageLength || "-"}</span>}</td>
                        <td className="px-3 py-3 text-right font-mono">{isEditing ? <input type="number" min="0" step="0.1" className="w-16 border border-indigo-300 rounded px-2 py-1 text-right text-xs focus:ring-2 focus:ring-indigo-500 outline-none" value={tempWidth} onChange={(e) => setTempWidth(e.target.value)} placeholder="W" /> : <span className={model.packageWidth ? "text-slate-700" : "text-slate-300"}>{model.packageWidth || "-"}</span>}</td>
                        <td className="px-3 py-3 text-right font-mono">{isEditing ? <input type="number" min="0" step="0.1" className="w-16 border border-indigo-300 rounded px-2 py-1 text-right text-xs focus:ring-2 focus:ring-indigo-500 outline-none" value={tempHeight} onChange={(e) => setTempHeight(e.target.value)} placeholder="H" /> : <span className={model.packageHeight ? "text-slate-700" : "text-slate-300"}>{model.packageHeight || "-"}</span>}</td>
                        <td className="px-3 py-3 text-right font-mono">{isEditing ? <input type="number" min="0" step="0.1" className="w-16 border border-indigo-300 rounded px-2 py-1 text-right text-xs focus:ring-2 focus:ring-indigo-500 outline-none" value={tempWeight} onChange={(e) => setTempWeight(e.target.value)} placeholder="Wt" /> : <span className={model.packageWeight ? "text-slate-700" : "text-slate-300"}>{model.packageWeight || "-"}</span>}</td>
                        <td className="px-4 py-3 text-right">{isEditing ? <button onClick={() => saveModelCost(model.guid)} className="p-1.5 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700"><Save size={14} /></button> : <button onClick={() => startEditingModel(model)} className="p-1.5 text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 rounded-lg"><Edit2 size={14} /></button>}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="mt-4 flex justify-end shrink-0"><button onClick={() => setShowPackagingModal(false)} className="px-4 py-2 bg-slate-800 text-white rounded-xl text-sm font-bold shadow-md">Done</button></div>
          </div>
        </div>
      )}

      {packagingImportResults && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4" onClick={() => setPackagingImportResults(null)}>
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg overflow-hidden max-h-[80vh] flex flex-col" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between p-4 border-b border-slate-200 shrink-0">
              <h3 className="text-lg font-bold text-slate-800 flex items-center gap-2"><FileSpreadsheet size={18} className="text-indigo-600" /> Import Results</h3>
              <button onClick={() => setPackagingImportResults(null)} className="p-1.5 hover:bg-slate-100 rounded-lg text-slate-500"><X size={18} /></button>
            </div>
            <div className="px-4 py-3 border-b border-slate-100 flex gap-3 text-xs font-bold shrink-0">
              <span className="text-emerald-700">Updated: {packagingImportResults.success.length}</span>
              <span className="text-rose-700">Failed: {packagingImportResults.failed.length}</span>
            </div>
            <div className="flex-1 overflow-y-auto p-4 text-xs space-y-1">
              {packagingImportResults.failed.map((r, i) => (
                <div key={i} className="flex justify-between gap-2 py-1 border-b border-slate-50">
                  <span className="text-slate-600">Row {r.row} — {r.item}</span>
                  <span className="text-rose-600 font-semibold shrink-0">{r.reason}</span>
                </div>
              ))}
              {packagingImportResults.failed.length === 0 && (
                <p className="text-slate-400">All rows updated successfully.</p>
              )}
            </div>
            <div className="p-4 border-t border-slate-200 flex justify-end shrink-0">
              <button onClick={() => setPackagingImportResults(null)} className="px-4 py-2 bg-slate-800 text-white rounded-xl text-sm font-bold shadow-md">Close</button>
            </div>
          </div>
        </div>
      )}

      {mailFor && <DispatchMailModal orderGuid={mailFor.orderGuid} label={mailFor.label} auto={mailFor.auto} onClose={() => setMailFor(null)} />}

      {viewOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4 animate-in fade-in duration-200">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden animate-in zoom-in duration-200">
            <div className="bg-slate-50 p-5 border-b border-slate-100 flex justify-between items-start">
              <div>
                <h2 className="text-xl font-extrabold text-slate-800 flex items-center gap-2">
                  <Receipt className="text-indigo-600" size={20} /> Order Details
                </h2>
                <div className="flex items-center gap-3 mt-1 text-sm text-slate-500 font-medium">
                  <span className="font-mono bg-white border px-2 py-0.5 rounded-lg shadow-sm text-slate-700">
                    {viewOrder[0].orderid || viewOrder[0].customerName || viewOrder[0].customer}
                  </span>
                  <span className="text-slate-300">•</span>
                  <span>Order: {viewOrder[0].orderDate ? format(new Date(viewOrder[0].orderDate), "dd MMM yyyy") : "-"}</span>
                  <span className="text-slate-300">•</span>
                  <span>Dispatch: {viewOrder[0].dispatchDate ? format(new Date(viewOrder[0].dispatchDate), "dd MMM yyyy") : "-"}</span>
                  {viewOrder[0]._orderId && (
                    <button type="button" onClick={() => setMailFor({ orderGuid: viewOrder[0]._orderId, label: viewOrder[0].orderid || viewOrder[0].customer || "", auto: false })}
                      className="ml-2 flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-white px-2.5 py-1 text-xs font-bold text-indigo-700 hover:bg-indigo-50"><Mail size={13} /> Send mail</button>
                  )}
                </div>
              </div>
              <button 
                onClick={() => setViewOrder(null)} 
                className="p-2 hover:bg-slate-200 rounded-xl transition-all text-slate-400 hover:text-slate-600 shadow-sm hover:shadow"
              >
                <X size={20} />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-8 bg-white">
              {/* What the buyer ordered (GeM contract) next to what is being sent */}
              <OrderedVsSent orderid={viewOrder[0].orderid} bid={viewOrder[0].bidNumber} items={viewOrder} />

              {/* Product List Section */}
              <section>
                <h3 className="text-sm font-black text-slate-800 uppercase tracking-widest mb-4 flex items-center gap-2 border-l-4 border-indigo-500 pl-3">
                  <Box size={16} /> Product List ({viewOrder.length})
                </h3>
                <div className="border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
                  <table className="w-full text-sm text-left">
                    <thead className="bg-slate-50 text-slate-500 text-[10px] font-bold uppercase tracking-wider border-b border-slate-200">
                      <tr>
                        <th className="px-6 py-4 w-10">#</th>
                        <th className="px-6 py-4">Model</th>
                        <th className="px-6 py-4">Serial</th>
                        <th className="px-6 py-4">Status</th>
                        <th className="px-6 py-4 text-right">Price</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {viewOrder.map((item, i) => {
                        const { serial, model: lookedUpModel } = getDetails(item.serialNumberId || item.serialNumberGuid || item.serialGuid || item.serialId, item);
                        // A non-serialized line has no serial to look the model up from — use the item's own name
                        // (same as the dispatch list does) and show its quantity instead of "N/A".
                        const isNonSerialized = serial === "N/A" && !item.serialNumberId && !item.serialNumberGuid && !item.serialGuid && !item.serialId;
                        const model = item.modelName || (lookedUpModel !== "-" ? lookedUpModel : "") || item.itemName || "-";
                        return (
                          <tr key={i} className="hover:bg-slate-50/50 transition-colors">
                            <td className="px-6 py-4 text-slate-400 font-medium">{i + 1}</td>
                            <td className="px-6 py-4 font-bold text-slate-700">
                              {model}
                              {item.companyName && <span className="block text-[11px] font-medium text-slate-400">{item.companyName}</span>}
                            </td>
                            <td className="px-6 py-4 font-mono font-bold text-indigo-600">
                              {isNonSerialized ? (
                                <span className="font-sans text-xs font-bold text-amber-700 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-full">Non-serialized · Qty {Number(item.quantity) || 1}</span>
                              ) : serial}
                            </td>
                            <td className="px-6 py-4">
                              <span className={`px-2.5 py-1 rounded-full text-xs font-bold border ${statusChipClass(getEffectiveDispatchStatus(item))}`}>
                                {getEffectiveDispatchStatus(item)}
                              </span>
                            </td>
                            <td className="px-6 py-4 text-right font-black text-slate-700">
                              {/* sellingPrice is per unit - a non-serialized line can hold several units, so show the line total */}
                              ₹{((Number(item.sellingPrice) || 0) * (Number(item.quantity) || 1)).toLocaleString()}
                              {(Number(item.quantity) || 1) > 1 && (
                                <span className="block text-[11px] font-medium text-slate-400">{Number(item.quantity)} × ₹{Number(item.sellingPrice).toLocaleString()}</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </section>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                {/* Logistics Info Section */}
                <section className="bg-slate-50/50 p-6 rounded-3xl border border-slate-100 shadow-inner">
                  <h3 className="text-xs font-black text-slate-800 uppercase tracking-widest mb-4 flex items-center gap-2">
                    <Truck size={16} className="text-indigo-600" /> Logistics Info
                  </h3>
                  <div className="grid grid-cols-2 gap-y-5 gap-x-4">
                    <div>
                      <p className="text-[10px] text-slate-400 uppercase font-black tracking-widest mb-1">Partner</p>
                      <p className="font-bold text-slate-800 text-sm">{viewOrder[0].courierPartner || "Not assigned"}</p>
                    </div>
                    <div>
                      <p className="text-[10px] text-slate-400 uppercase font-black tracking-widest mb-1">Tracking ID</p>
                      <p className="font-mono font-bold text-slate-800 text-sm">{viewOrder[0].trackingId || "Pending"}</p>
                    </div>
                    <div>
                      <p className="text-[10px] text-slate-400 uppercase font-black tracking-widest mb-1">Freight</p>
                      <p className="font-black text-emerald-600 text-sm">₹{Number(viewOrder[0].freightCharges || 0).toLocaleString()}</p>
                    </div>
                    <div>
                      <p className="text-[10px] text-slate-400 uppercase font-black tracking-widest mb-1">Packaging</p>
                      <p className="font-black text-pink-600 text-sm">₹{Number(viewOrder[0].packagingCost || 0).toLocaleString()}</p>
                    </div>
                  </div>
                </section>

                {/* Shipping Details Section */}
                <section className="bg-slate-50/50 p-6 rounded-3xl border border-slate-100 shadow-inner">
                  <h3 className="text-xs font-black text-slate-800 uppercase tracking-widest mb-4 flex items-center gap-2">
                    <MapPin size={16} className="text-indigo-600" /> Shipping Details
                  </h3>
                  <div className="space-y-4">
                    {(() => {
                      const isECommerce = ["amazon", "flipkart"].includes(String(viewOrder[0].firmName || "").trim().toLowerCase());
                      return (
                        <>
                          {isECommerce && (
                            <div className="bg-white border border-slate-200 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-3 gap-4 mb-2">
                              <div>
                                <p className="text-[10px] text-slate-400 uppercase font-black tracking-widest mb-1">Invoice Number</p>
                                <p className="font-bold text-slate-800 text-sm">{viewOrder[0].invoiceNumber || "-"}</p>
                              </div>
                              <div>
                                <p className="text-[10px] text-slate-400 uppercase font-black tracking-widest mb-1">Invoice Date</p>
                                <p className="font-bold text-slate-800 text-sm">{viewOrder[0].invoiceDate ? format(new Date(viewOrder[0].invoiceDate), "dd MMM yyyy") : "-"}</p>
                              </div>
                              <div>
                                <p className="text-[10px] text-slate-400 uppercase font-black tracking-widest mb-1">GST Number</p>
                                <p className="font-mono font-bold text-slate-800 text-sm">{viewOrder[0].gstNumber || "-"}</p>
                              </div>
                            </div>
                          )}
                          {!isECommerce && (
                            <>
                              <div>
                                <p className="text-[10px] text-slate-400 uppercase font-black tracking-widest mb-1">Consignee Name</p>
                                <p className="font-bold text-slate-800 text-sm flex items-center gap-2">
                                  <User size={12} className="text-slate-400" /> {viewOrder[0].consigneeName || "N/A"}
                                </p>
                              </div>
                              <div>
                                <p className="text-[10px] text-slate-400 uppercase font-black tracking-widest mb-1">Contact</p>
                                <p className="font-bold text-slate-800 text-sm flex items-center gap-2">
                                  <Phone size={12} className="text-slate-400" /> {viewOrder[0].contactNumber || "N/A"}
                                </p>
                              </div>
                              <div>
                                <p className="text-[10px] text-slate-400 uppercase font-black tracking-widest mb-1">Address</p>
                                <p className="font-medium text-slate-600 text-sm leading-relaxed">{viewOrder[0].shippingAddress || "No address provided"}</p>
                              </div>
                            </>
                          )}
                          <OrderStageRemarks key={viewOrder[0]._orderId || viewOrder[0].guid} order={viewOrder[0]} field="dispatch" onSaved={() => onRefresh && onRefresh()} />
                        </>
                      );
                    })()}
                  </div>
                </section>
              </div>

              {/* Document Previews Section */}
              <section className="bg-slate-900 rounded-3xl p-8 text-white shadow-xl shadow-slate-200">
                <h3 className="text-xs font-black text-white/60 uppercase tracking-widest mb-6 flex items-center gap-2">
                  <FileText size={16} /> Audit Documents
                </h3>
                  {(() => {
                    const isECommerce = ["amazon", "flipkart"].includes(String(viewOrder[0].firmName || "").trim().toLowerCase());
                    return (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                        {/* Invoice Document */}
                        <div className="bg-white/5 rounded-2xl p-5 border border-white/10 hover:bg-white/10 transition-colors group">
                          <p className="text-[10px] text-white/40 uppercase font-black tracking-widest mb-3">
                            {isECommerce ? "Original Invoice (From Order)" : "Invoice"}
                          </p>
                          {viewOrder[0].invoiceFilename ? (
                            <div className="flex flex-col gap-3">
                              <button
                                onClick={() => {
                                  setPreviewUrl(getUploadFileUrl(viewOrder[0].invoiceFilename));
                                  setPreviewTitle(isECommerce ? "Original Invoice" : "Order Invoice");
                                  setShowPreview(true);
                                }}
                                className="w-full inline-flex items-center justify-center gap-2 text-xs font-black bg-indigo-600 hover:bg-indigo-500 text-white px-4 py-2.5 rounded-xl transition-all shadow-lg shadow-indigo-900/20 active:scale-95"
                              >
                                <FileText size={14} /> View Document
                              </button>
                              <span className="text-[10px] text-emerald-400 flex items-center justify-center gap-1 font-bold">
                                <CheckCircle size={10} /> Document Verified
                              </span>
                            </div>
                          ) : (
                            <p className="text-white/30 text-xs font-bold italic py-2 text-center bg-white/5 rounded-lg border border-white/5">Not uploaded</p>
                          )}
                        </div>

                        {/* E-Way Bill / Accountant Document */}
                        <div className="bg-white/5 rounded-2xl p-5 border border-white/10 hover:bg-white/10 transition-colors group">
                          <p className="text-[10px] text-white/40 uppercase font-black tracking-widest mb-3">
                            {isECommerce ? "Accountant Upload (Doc/Challan)" : "E-Way Bill"}
                          </p>
                          {viewOrder[0].ewayBillFilename ? (
                            <div className="flex flex-col gap-3">
                              <button
                                onClick={() => {
                                  setPreviewUrl(getUploadFileUrl(viewOrder[0].ewayBillFilename));
                                  setPreviewTitle(isECommerce ? "Accountant Document" : "E-Way Bill");
                                  setShowPreview(true);
                                }}
                                className="w-full inline-flex items-center justify-center gap-2 text-xs font-black bg-amber-600 hover:bg-amber-500 text-white px-4 py-2.5 rounded-xl transition-all shadow-lg shadow-amber-900/20 active:scale-95"
                              >
                                <FileText size={14} /> View Document
                              </button>
                              <span className="text-[10px] text-emerald-400 flex items-center justify-center gap-1 font-bold">
                                <CheckCircle size={10} /> Document Verified
                              </span>
                            </div>
                          ) : (
                            <p className="text-white/30 text-xs font-bold italic py-2 text-center bg-white/5 rounded-lg border border-white/5">Not uploaded</p>
                          )}
                        </div>

                        {String(viewOrder[0].firmName || "").trim().toLowerCase() === "gem" && (
                          <div className="bg-white/5 rounded-2xl p-5 border border-white/10 hover:bg-white/10 transition-colors group">
                            <p className="text-[10px] text-white/40 uppercase font-black tracking-widest mb-3">
                              Delivery Proof (POD)
                            </p>
                            {viewOrder[0].podFilename ? (
                              <div className="flex flex-col gap-3">
                                <button
                                  onClick={() => {
                                    setPreviewUrl(getUploadFileUrl(viewOrder[0].podFilename));
                                    setPreviewTitle("Delivery Proof (POD)");
                                    setShowPreview(true);
                                  }}
                                  className="w-full inline-flex items-center justify-center gap-2 text-xs font-black bg-orange-600 hover:bg-orange-500 text-white px-4 py-2.5 rounded-xl transition-all shadow-lg shadow-orange-900/20 active:scale-95"
                                >
                                  <FileText size={14} /> View POD
                                </button>
                                <span className="text-[10px] text-emerald-400 flex items-center justify-center gap-1 font-bold">
                                  <CheckCircle size={10} /> Document Verified
                                </span>
                              </div>
                            ) : (
                              <p className="text-white/30 text-xs font-bold italic py-2 text-center bg-white/5 rounded-lg border border-white/5">Not uploaded</p>
                            )}
                          </div>
                        )}

                        {/* Gate Pass */}
                        <div className="bg-white/5 rounded-2xl p-5 border border-white/10 hover:bg-white/10 transition-colors group">
                          <p className="text-[10px] text-white/40 uppercase font-black tracking-widest mb-3">Gate Pass</p>
                          <button
                            onClick={() => downloadGatepass(viewOrder[0]._orderId, viewOrder[0].orderid || viewOrder[0].customerName || viewOrder[0].customer)}
                            className="w-full inline-flex items-center justify-center gap-2 text-xs font-black bg-emerald-700 hover:bg-emerald-600 text-white px-4 py-2.5 rounded-xl transition-all shadow-lg shadow-emerald-900/20 active:scale-95"
                          >
                            <FileText size={14} /> Download Gate Pass
                          </button>
                        </div>
                      </div>
                    );
                  })()}
              </section>

              {/* Installation Section */}
              {(viewOrder[0].installationRequired === 1 || viewOrder[0].installationRequired === true) && (
                <section className="bg-indigo-50/50 p-6 rounded-3xl border border-indigo-100">
                  <h3 className="text-xs font-black text-indigo-800 uppercase tracking-widest mb-4 flex items-center gap-2">
                    <Info size={16} className="text-indigo-600" /> Installation Info
                  </h3>
                  <div className="grid grid-cols-2 gap-6">
                    <div>
                      <p className="text-[10px] text-indigo-400 uppercase font-black tracking-widest mb-1">Technician</p>
                      <div className="flex items-center gap-2">
                        <div className="bg-indigo-100 p-1.5 rounded-lg text-indigo-600"><User size={14} /></div>
                        <p className="font-bold text-indigo-900 text-sm">{viewOrder[0].technicianName || "Pending Assignment"}</p>
                      </div>
                    </div>
                    <div>
                      <p className="text-[10px] text-indigo-400 uppercase font-black tracking-widest mb-1">Current Status</p>
                      <p className="font-black text-indigo-900 text-sm uppercase">{viewOrder[0].installationStatus || "Waiting"}</p>
                    </div>
                  </div>
                </section>
              )}
            </div>

            <div className="bg-slate-50 p-4 border-t border-slate-100 flex justify-end">
              <button 
                onClick={() => setViewOrder(null)} 
                className="px-8 py-3 bg-slate-800 text-white font-black text-sm rounded-2xl hover:bg-slate-900 transition-all shadow-xl shadow-slate-200 active:scale-95"
              >
                Close Details
              </button>
            </div>
          </div>
        </div>
      )}
      <AppearanceModal 
        isOpen={appearanceModalOpen} 
        onClose={() => setAppearanceModalOpen(false)} 
        item={appearanceItem} 
        type="dispatch" 
        onUpdated={onRefresh} 
      />
    </div>
  );
}


