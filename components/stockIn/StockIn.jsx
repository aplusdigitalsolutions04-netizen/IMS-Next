"use client";
import React, { useState, useEffect } from "react";
import Swal from "sweetalert2";
import {
  PackagePlus, Search, Store, FileText, Trash2, Edit2, Edit,
  Settings, Save, Loader2, ListOrdered, CheckCircle2, Upload, FileDown, Filter, X, Lock,
  Plus, ScanLine, Eye, UploadCloud, Check, Building2, Boxes, IndianRupee, Package, FileCheck2
} from "lucide-react";
import * as XLSX from 'xlsx';
import StockInModals from "./StockInModals";
import QuickCreateItem from "./QuickCreateItem";
import { inventoryService } from "@/lib/services/inventoryService";
import { legacyApi } from "@/lib/client/http";
import { printerService } from "@/lib/services/api";
import DayFilterSelect from "@/components/common/DayFilterSelect";
import { getDayFilterRange, useDayFilterOptions } from "@/lib/client/dayFilter";
import FilterChips from "@/components/common/FilterChips";
import EmptyState from "@/components/common/EmptyState";
import { toLocalDateStr as toYmd } from "@/lib/dateUtils";
import { roundOff } from "@/lib/roundOff";
import { getStoredUser } from "@/lib/client/auth";
import Pagination from "@/components/common/Pagination";


// In a real crypto JS environment we'd use crypto.randomUUID()
const generateUUID = () => {
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function(c) {
        var r = Math.random() * 16 | 0, v = c === 'x' ? r : (r & 0x3 | 0x8);
        return v.toString(16);
    });
};

// Admin always has it (a session created before this flag existed won't carry
// it, so check the role rather than relying on the flag alone).
const hasDuePermission = () => {
  const u = getStoredUser();
  return String(u?.role || "").toLowerCase() === "admin" || !!u?.allow_due_purchase_bill;
};

const StockIn = ({ onRefresh, initialDayFilter = "all", initialCustomStart = "", initialCustomEnd = "" }) => {
  const [stockInId, setStockInId] = useState("");
  const [vendors, setVendors] = useState([]);
  const [vendorId, setVendorId] = useState("");
  const [invoiceNo, setInvoiceNo] = useState("");
  const [invoiceDate, setInvoiceDate] = useState("");
  // Due Purchase Bill: stock is taken in before the bill arrives, so vendor /
  // invoice no / date are optional and get filled in later from the Due tab.
  const [isDue, setIsDue] = useState(false);
  // Optional nearest-rupee round off of the bill total (saved with the stock-in).
  const [roundOffOn, setRoundOffOn] = useState(false);
  const roundOffRef = React.useRef(false);
  const applyRoundOff = (v) => { roundOffRef.current = !!v; setRoundOffOn(!!v); };
  // Admin-granted (Roles → Edit Permissions → "Due Purchase Bill"); Admin always has it.
  // ...and switched on for the active company in Company Master (from GetStockInCounts).
  const [dueEnabled, setDueEnabled] = useState(false);
  const dueEnabledRef = React.useRef(null); // null = not known yet (counts still loading)
  const canDue = hasDuePermission() && dueEnabled;
  // Top-level tabs: "entry" = the Stock In form, "history" = the Drafts /
  // Finalized / Due Purchase Bill list (filter chosen by activeFilter).
  const [view, setView] = useState(initialDayFilter !== "all" ? "history" : "entry");
  const [dueCount, setDueCount] = useState(0);
  const [dueBillTarget, setDueBillTarget] = useState(null);
  const [dueBillForm, setDueBillForm] = useState({ vendorId: "", invoiceNo: "", invoiceDate: "", invoiceFile: "" });
  const [uploadingDueFile, setUploadingDueFile] = useState(false);
  const [savingDueBill, setSavingDueBill] = useState(false);
  const headerComplete = isDue || (!!vendorId && !!invoiceNo && !!invoiceDate);
  const [barcodeInput, setBarcodeInput] = useState("");
  const [parsingInvoice, setParsingInvoice] = useState(false);
  const fileInputRef = React.useRef(null);
  
  const [stockItems, setStockItems] = useState([]);
  
  // History Filters and counts
  const [activeFilter, setActiveFilter] = useState(() => {
    const saved = parseInt(localStorage.getItem('stockInFilter') || "0");
    // A remembered Due tab is meaningless (and its API is forbidden) without the permission.
    return saved === 2 && !hasDuePermission() ? 1 : saved;
  });
  const [draftCount, setDraftCount] = useState(0);
  const [finalCount, setFinalCount] = useState(0);
  const [historyItems, setHistoryItems] = useState([]);
  const [isFinalized, setIsFinalized] = useState(false);
  const [invoiceFile, setInvoiceFile] = useState(null);
  const [uploadingFile, setUploadingFile] = useState(false);
  const [startDate, setStartDate] = useState(() => {
    if (initialDayFilter === "custom") return initialCustomStart;
    const range = getDayFilterRange(initialDayFilter);
    return range ? toYmd(range.start) : "";
  });
  const [endDate, setEndDate] = useState(() => {
    if (initialDayFilter === "custom") return initialCustomEnd;
    const range = getDayFilterRange(initialDayFilter);
    return range ? toYmd(range.end) : "";
  });
  const [exporting, setExporting] = useState(false);
  const [showDateFilter, setShowDateFilter] = useState(false);
  const [dayFilter, setDayFilter] = useState(initialDayFilter);

  const dayOptionList = useDayFilterOptions();
  const handleDayFilterChange = (key) => {
    setDayFilter(key);
    setCurrentPage(1);
    if (key === "custom") return; // wait for custom start/end inputs below
    const range = getDayFilterRange(key);
    setStartDate(range ? toYmd(range.start) : "");
    setEndDate(range ? toYmd(range.end) : "");
  };

  // Pagination states
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [totalRecords, setTotalRecords] = useState(0);

  // Modals
  const [showAddVendor, setShowAddVendor] = useState(false);
  const [createItemName, setCreateItemName] = useState(null); // null = closed; a string = the Create item box is open with that name
  const [newVendorFirmName, setNewVendorFirmName] = useState("");

  const [showSerialModal, setShowSerialModal] = useState(false);
  const [serialPopupIndex, setSerialPopupIndex] = useState(-1);
  const [serialNumbersToSave, setSerialNumbersToSave] = useState([]);
  // One Care Pack applies to the whole batch being entered in the popup,
  // not per-serial — set alongside Target Godown, sent with every new
  // serial this save writes. Defaults to "1 Year" (opt-out, not opt-in);
  // reopening a batch that already has serials saved restores whatever was
  // actually saved for it instead (see openSerialPopup below), including an
  // explicit "no Care Pack" choice.
  const [batchCarePack, setBatchCarePack] = useState("1 Year");
  const [batchCarePackPrice, setBatchCarePackPrice] = useState("");

  const [showVariantModal, setShowVariantModal] = useState(false);
  const [barcodeVariants, setBarcodeVariants] = useState([]);
  const [currentScannedBarcode, setCurrentScannedBarcode] = useState("");

  // Toggle between the barcode-scan box (default) and a name-search box —
  // only one shows at a time, switched via the search icon button next to
  // the "Barcode Scan" label. Lets a line be added by item name for stock
  // that never got a barcode mapped, reusing the exact same
  // processVariantSelection/Unit-selection flow a barcode scan uses (just
  // with no `code` to attach).
  const [showItemSearch, setShowItemSearch] = useState(false);
  const [itemSearchQuery, setItemSearchQuery] = useState("");
  const [itemSearchResults, setItemSearchResults] = useState([]);
  const [searchingItems, setSearchingItems] = useState(false);

  const [units, setUnits] = useState([]);
  const [godowns, setGodowns] = useState([]);
  const [showUnitModal, setShowUnitModal] = useState(false);
  const [pendingVariantData, setPendingVariantData] = useState(null);

  const [showInvoicePreview, setShowInvoicePreview] = useState(false);
  const [previewFileUrl, setPreviewFileUrl] = useState("");

  // ----------------------------------------------------
  // INITIALIZATION
  // ----------------------------------------------------
  useEffect(() => {
    fetchVendors();
    fetchCounts();
    fetchHistory(activeFilter);
    loadDraftContext();
    fetchUnits();
    fetchGodowns();
  }, [activeFilter, startDate, endDate]);

  useEffect(() => {
    fetchHistory(activeFilter, startDate, endDate, currentPage, pageSize);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentPage, pageSize]);

  useEffect(() => {
    // Setup global hotkeys matching CSHTML feature
    const handleKeyDown = (e) => {
      if (!e.altKey) return;
      
      switch (e.key.toLowerCase()) {
        case "d": e.preventDefault(); handleFilterChange(0); break;
        case "f": e.preventDefault(); handleFilterChange(1); break;
        case "b": {
          e.preventDefault(); 
          const barcodeField = document.getElementById("barcode-scanner");
          if(barcodeField) barcodeField.focus();
          break;
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const fetchVendors = async (selectedId = null) => {
    try {
      const res = await legacyApi.get("/Inventory/GetVendorDropdown");
      const data = res.data?.data || [];
      setVendors(data || []);
      if (selectedId) setVendorId(selectedId);
    } catch (e) {
      console.error(e);
    }
  };

  const fetchGodowns = async () => {
    try {
      const gRes = await printerService.getGodowns();
      setGodowns(Array.isArray(gRes) ? gRes : (gRes.value || []));
    } catch (e) {
      console.error("Failed to fetch godowns", e);
    }
  };

  const fetchUnits = async () => {
    try {
      const res = await legacyApi.get("/Inventory/GetUnitDropdown");
      const data = res.data?.data || [];
      setUnits(data || []);
    } catch (e) {
      console.error("Failed to load units:", e);
    }
  };

  const fetchCounts = async () => {
    try {
      const data = await inventoryService.getStockInCounts();
      setDraftCount(Number(data?.draftCount || 0));
      setFinalCount(Number(data?.finalizedCount || 0));
      setDueCount(Number(data?.dueCount || 0));
      const wasKnown = dueEnabledRef.current !== null;
      dueEnabledRef.current = !!data?.dueEnabled;
      setDueEnabled(!!data?.dueEnabled);
      if (!data?.dueEnabled) setActiveFilter((f) => (f === 2 ? 1 : f));
      else if (!wasKnown && activeFilter === 2) fetchHistory(2);
    } catch (e) {
      console.error(e);
    }
  };

  const fetchHistory = async (status, start = startDate, end = endDate, page = currentPage, limit = pageSize) => {
    // The Due tab is company-gated server-side; don't ask until the counts
    // call has told us it is enabled (fetchCounts re-triggers this if so).
    if (Number(status) === 2 && !dueEnabledRef.current) return;
    try {
      const response = await inventoryService.getStockInList(status, start, end, page, limit);
      setHistoryItems(response?.data || []);
      setTotalRecords(response?.total || 0);
    } catch (e) {
      console.error(e);
    }
  };

  const handleFilterChange = (status) => {
    setActiveFilter(status);
    localStorage.setItem('stockInFilter', status);
    setCurrentPage(1); // Reset to page 1
    fetchHistory(status, startDate, endDate, 1, pageSize);
  };

  // from/to are passed by Export Today / Yesterday (state set a moment earlier is not visible yet); a plain click
  // passes the click event instead, so only accept strings.
  const handleExportExcel = async (from, to) => {
    const start = typeof from === "string" ? from : startDate;
    const end = typeof to === "string" ? to : endDate;
    if (!start || !end) {
      Swal.fire("Date Required", "Please select a date range to export", "warning");
      return;
    }
    setExporting(true);
    try {
      // The list call is paginated and answers { data, total } - ask for every row of the range, not page 1 of 10.
      const res = await inventoryService.getStockInList(activeFilter, start, end, 1, 100000);
      const data = Array.isArray(res) ? res : (res?.data || []);
      if (!data.length) {
        Swal.fire("No Data", "No records found for the selected range", "info");
        return;
      }

      const tabName = Number(activeFilter) === 0 ? "Draft" : Number(activeFilter) === 2 ? "DuePurchaseBill" : "Finalized";
      const reportData = data.map((h, i) => ({
        "#": i + 1,
        "Invoice No": h.invoiceNo,
        "Date": h.invoiceDate ? String(h.invoiceDate).split("T")[0] : "-",
        "Vendor": h.vendorFirmName || h.vendorName || "-",
        "Items": h.itemNames || "-",
        "Total Qty": Number(h.totalQty) || 0,
        "Total Amount": Number(h.totalAmount) || 0,
        "Status": Number(h.status) === 0 ? "Draft" : (h.isDue ? "Due Purchase Bill" : "Finalized"),
      }));

      const ws = XLSX.utils.json_to_sheet(reportData);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, "StockIn_Report");
      XLSX.writeFile(wb, `StockIn_${tabName}_${start}_to_${end}.xlsx`);

      Swal.fire("Exported", `${data.length} record(s) downloaded as Excel`, "success");
    } catch (e) {
      console.error(e);
      Swal.fire("Error", e?.response?.data?.message || e?.message || "Failed to export excel", "error");
    } finally {
      setExporting(false);
    }
  };

  // Quick exports use their own date and leave the list's filter alone.
  const handleExportToday = () => handleExportExcel(new Date().toLocaleDateString("en-CA"), new Date().toLocaleDateString("en-CA"));

  const handleExportYesterday = () => {
    const y = new Date();
    y.setDate(y.getDate() - 1);
    const dateStr = y.toLocaleDateString("en-CA");
    handleExportExcel(dateStr, dateStr);
  };

  const applyCustomFilter = () => {
    if (!startDate || !endDate) {
      Swal.fire("Date Required", "Please select both start and end dates", "warning");
      return;
    }
    setDayFilter("custom"); // keep the dropdown in step with the dates
    setCurrentPage(1);
    fetchHistory(activeFilter, startDate, endDate, 1, pageSize);
  };

  const clearDateFilter = () => {
    setDayFilter("all");
    setStartDate("");
    setEndDate("");
    setCurrentPage(1);
    fetchHistory(activeFilter, "", "", 1, pageSize);
  };

  // ----------------------------------------------------
  // DRAFT MANAGEMENT
  // ----------------------------------------------------
  const loadDraftContext = async () => {
    try {
      const data = await inventoryService.getLastDraftStockIn();
      
      if (data.length === 0) {
        setStockInId(generateUUID());
        return; // fresh draft
      }

      const draft = data[0];
      setStockInId(draft.stockInId);
      setVendorId(draft.vendorId);
      setInvoiceNo(draft.invoiceNo);
      setIsDue(!!draft.isDue);
      applyRoundOff(draft.isRoundOff);
      if (draft.invoiceDate) {
        setInvoiceDate(draft.invoiceDate.split("T")[0]);
      }
      setInvoiceFile(draft.invoiceFile || null);

      // Fetch details for this draft
      const detailData = await inventoryService.getStockInDetails(draft.stockInId);
      const items = detailData.map((r) => ({
        stockInDetailId: r.stockInDetailId,
        itemVariantId: r.itemVariantId,
        unitId: r.unitId,
        variantPackBarcodeId: r.variantPackBarcodeId,
        barcode: r.barcode,
        itemName: r.itemName,
        variantCode: r.variantCode,
        modelGuid: r.modelGuid,
        godownGuid: r.godownGuid,
        unitName: r.unitName,
        qty: Number(r.qty || 0),
        pcs: Number(r.pcs || 1),
        rate: Number(r.rate || 0),
        amount: Number(r.amount || 0),
        hasSerialNumber: !!r.hasSerialNumber,
        serialCount: Number(r.serialCount || 0),
        rowColor: r.rowColor,
        tags: r.tags
      }));

      setStockItems(items);
      setIsFinalized(false);
    } catch (e) {
      console.error("Failed to load draft context", e);
      setStockInId(generateUUID());
    }
  };
  const resetForm = () => {
    setStockInId(generateUUID());
    setVendorId("");
    setInvoiceNo("");
    setInvoiceDate("");
    setIsDue(false);
    applyRoundOff(false);
    setStockItems([]);
    setIsFinalized(false);
    setBarcodeInput("");
    setInvoiceFile(null);
  };

  const loadSpecificDraft = async (id) => {
    if (!id) return;
    setView("entry");
    setStockInId(id);
    setStockItems([]);

    try {
      const data = await inventoryService.getStockInDetails(id);
      if (!data || data.length === 0) return;

      const h = data[0];
      setVendorId(h.vendorId);
      setInvoiceNo(h.invoiceNo);
      setIsDue(!!h.isDue);
      applyRoundOff(h.isRoundOff);
      if (h.invoiceDate) setInvoiceDate(h.invoiceDate.split("T")[0]);
      setInvoiceFile(h.invoiceFile || null);

      const items = data
        .filter(r => r.stockInDetailId)
        .map((r) => ({
          stockInDetailId: r.stockInDetailId,
          itemVariantId: r.itemVariantId,
          unitId: r.unitId,
          variantPackBarcodeId: r.variantPackBarcodeId,
          barcode: r.barcode,
          itemName: r.itemName,
          variantCode: r.variantCode,
          modelGuid: r.modelGuid,
          godownGuid: r.godownGuid,
          unitName: r.unitName,
          qty: Number(r.qty || 0),
          pcs: Number(r.pcs || 1),
          rate: Number(r.rate || 0),
          amount: Number(r.amount || 0),
          hasSerialNumber: !!r.hasSerialNumber,
          serialCount: Number(r.serialCount || 0),
          rowColor: r.rowColor,
          tags: r.tags
        }));

      setStockItems(items);
      setIsFinalized(h.stockInStatus === 1 || h.stockInStatus === 'Finalized');
      
      // Optional: scroll to top
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (error) {
      console.error(error);
    }
  };

  const autoSaveDraft = async (itemObj, itemsList, specificIndex, onComplete, header) => {
    // `header` (optional) = Vendor / Invoice No. / Date / file just read from an invoice, used before the state has caught up
    const h = { vendorId, invoiceNo, invoiceDate, invoiceFile, ...(header || {}) };
    // Only save if header is complete
    if (!(isDue || (!!h.vendorId && !!h.invoiceNo && !!h.invoiceDate))) {
      if (onComplete) onComplete();
      return;
    }

    try {
      const payload = {
        StockInId: stockInId,
        StockInDetailId: itemObj.stockInDetailId || null,
        VendorId: h.vendorId,
        InvoiceNo: h.invoiceNo,
        InvoiceDate: h.invoiceDate,
        Remarks: "",
        IsDue: isDue,
        RoundOff: roundOffRef.current,
        InvoiceFile: h.invoiceFile || "",
        ItemVariantId: itemObj.itemVariantId,
        modelGuid: itemObj.modelGuid || null,
        godownGuid: itemObj.godownGuid || null,
        UnitId: itemObj.unitId,
        VariantPackBarcodeId: itemObj.variantPackBarcodeId || null,
        Barcode: itemObj.barcode,
        StockInQty: itemObj.qty,
        DefaultPcsQty: itemObj.pcs,
        FinalPcsQty: itemObj.qty * itemObj.pcs,
        PurchaseRate: Number(itemObj.rate)
      };

      const result = await inventoryService.saveDraft(payload);

      if (result?.data?.data?.stockInDetailId) {
        // Update the detail ID in state using a functional update
        setStockItems(prev => {
          const newItems = [...prev];
          if (newItems[specificIndex] && newItems[specificIndex].barcode === itemObj.barcode) {
             newItems[specificIndex].stockInDetailId = result.data.data.stockInDetailId;
          }
          return newItems;
        });
      }
      
      if (onComplete) onComplete(result?.data?.data?.stockInDetailId || itemObj.stockInDetailId);

    } catch (e) {
      console.error("Autosave draft failed", e);
    }
  };

  const handleDeleteDraft = (id) => {
    Swal.fire({
      title: "Delete Draft Stock In?",
      text: "This will permanently delete the draft invoice.",
      icon: "warning",
      showCancelButton: true,
      confirmButtonText: "Yes, Delete"
    }).then(async (r) => {
      if (r.isConfirmed) {
        try {
          await inventoryService.deleteDraftStockIn(id);
          Swal.fire("Deleted", "Draft deleted", "success");
          fetchHistory(activeFilter);
          fetchCounts();
        } catch (e) {
          Swal.fire("Error", "Failed to delete", "error");
        }
      }
    });
  };

  // ----------------------------------------------------
  // BARCODE & LINE ITEMS
  // ----------------------------------------------------

  const handleBarcodeEnterPress = async (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      
      if (!headerComplete) {
        Swal.fire("Header Required", "Please select Vendor, Invoice No and Date (or mark as Due Purchase Bill) before scanning", "warning");
        setBarcodeInput("");
        return;
      }
      
      const code = barcodeInput.trim();
      if (!code) return;

      try {
        const data = await inventoryService.resolveBarcodeForStockIn(code, stockInId);

        if (!data || (Array.isArray(data) && data.length === 0)) {
          Swal.fire("Barcode Not Found", "No data found for this barcode. Map item/variant first.", "error");
          setBarcodeInput("");
          return;
        }

        if (Array.isArray(data) && data.length > 1) {
          setBarcodeVariants(data);
          setCurrentScannedBarcode(code);
          setShowVariantModal(true);
        } else {
          const variantData = Array.isArray(data) ? data[0] : data;
          processVariantSelection(variantData, code);
        }

        setBarcodeInput("");

      } catch (error) {
         console.error("Barcode lookup failed", error);
         const msg = error.response?.data?.message || error.message || "Server connection error";
         Swal.fire("Error", `Barcode lookup failed: ${msg}`, "error");
         setBarcodeInput("");
      }
    }
  };

  // Debounced live search as the user types in the name-search box —
  // mirrors handleBarcodeEnterPress's header-required gate, just without
  // needing an Enter keypress.
  useEffect(() => {
    if (!showItemSearch) return;
    const q = itemSearchQuery.trim();
    if (q.length < 2) return;
    const handle = setTimeout(async () => {
      setSearchingItems(true);
      try {
        const data = await inventoryService.searchVariantsForStockIn(q);
        setItemSearchResults(data);
      } catch (error) {
        console.error("Item search failed", error);
        setItemSearchResults([]);
      } finally {
        setSearchingItems(false);
      }
    }, 300);
    return () => clearTimeout(handle);
  }, [itemSearchQuery, showItemSearch]);

  const handleItemSearchSelect = (variantData) => {
    if (!headerComplete) {
      Swal.fire("Header Required", "Please select Vendor, Invoice No and Date (or mark as Due Purchase Bill) before adding items", "warning");
      return;
    }
    // No barcode to attach — same processVariantSelection a scan uses, just
    // with code=null (a manually-added line merges with another manually-
    // added line of the same variant+unit, never with a barcode-scanned one).
    processVariantSelection(variantData, null);
    setItemSearchQuery("");
    setItemSearchResults([]);
  };

  // Printer model barcode — skip unit selection, add directly with modelGuid
  const processModelItem = (data) => {
    if (!headerComplete) {
      Swal.fire("Header Required", "Please fill Vendor, Invoice No and Date (or mark as Due Purchase Bill) first", "warning");
      return;
    }
    setStockItems(prev => {
      const updatedList = [...prev];
      const existIndex = updatedList.findIndex(x => x.modelGuid === data.modelGuid);

      if (existIndex >= 0) {
        const updated = { ...updatedList[existIndex], qty: updatedList[existIndex].qty + 1 };
        updated.amount = updated.qty * updated.rate;
        updatedList[existIndex] = updated;
        setTimeout(() => autoSaveDraft(updated, updatedList, existIndex), 0);
      } else {
        const newItem = {
          stockInDetailId: null,
          itemVariantId: null,
          modelGuid: data.modelGuid,
          godownGuid: null,
          unitId: null,
          variantPackBarcodeId: null,
          barcode: null,
          itemName: data.itemName,
          variantCode: data.itemName,
          unitName: "",
          qty: 1,
          pcs: 1,
          rate: Number(data.lastPurchaseRate || 0),
          amount: Number(data.lastPurchaseRate || 0),
          hasSerialNumber: !!data.hasSerialNumber,
          serialCount: 0,
          tags: "Printer Model"
        };
        updatedList.push(newItem);
        const addedIndex = updatedList.length - 1;
        setTimeout(() => autoSaveDraft(newItem, updatedList, addedIndex), 0);
      }
      return updatedList;
    });
  };

  const processVariantSelection = (data, code) => {
        setShowVariantModal(false);
        // Printer model barcode — skip unit modal
        if (data.isModelItem && data.modelGuid) {
          processModelItem(data);
          return;
        }
        setPendingVariantData({ data, code });
        setShowUnitModal(true);
  };

  const processUnitSelection = (selectedUnit) => {
        setShowUnitModal(false);
        if (!pendingVariantData) return;
        const { data, code } = pendingVariantData;
        
        setStockItems(prev => {
          let updatedList = [...prev];
          // Check if item exists with same barcode, variant AND unit
          const existIndex = updatedList.findIndex(x => x.barcode === code && x.itemVariantId === data.itemVariantId && x.unitId === selectedUnit.unitId);

          if (existIndex >= 0) {
            // Update exist
            updatedList[existIndex] = {
              ...updatedList[existIndex],
              qty: updatedList[existIndex].qty + 1
            };
            updatedList[existIndex].amount = updatedList[existIndex].qty * updatedList[existIndex].rate;
            
            setTimeout(() => {
                autoSaveDraft(updatedList[existIndex], updatedList, existIndex, () => {
                    if (updatedList[existIndex].hasSerialNumber && updatedList[existIndex].qty > updatedList[existIndex].serialCount) {
                        openSerialPopup(existIndex, updatedList[existIndex], updatedList);
                    }
                });
            }, 0);
          } else {
            // Add new
            const newItem = {
               stockInDetailId: data.stockInDetailId || null,
               itemVariantId: data.itemVariantId,
               unitId: selectedUnit.unitId,
               variantPackBarcodeId: data.variantPackBarcodeId,
               barcode: code,
               itemName: data.itemName,
               variantCode: data.variantCode,
               unitName: selectedUnit.unitName,
               qty: 1,
               pcs: Number(selectedUnit.baseUnitQty) || 1,
               rate: Number(data.lastPurchaseRate || 0),
               amount: Number(data.lastPurchaseRate || 0),
               hasSerialNumber: !!data.hasSerialNumber,
               serialCount: 0
            };
            updatedList.push(newItem);
            
            setTimeout(() => {
                const addedIndex = updatedList.length - 1;
                autoSaveDraft(newItem, updatedList, addedIndex, () => {
                    // auto popup disabled, user will click when ready
                });
            }, 0);
          }
          return updatedList;
        });
        setPendingVariantData(null);
  };

  const updateItemQty = (index, value) => {
    let newQty = Number(value);
    if (!Number.isInteger(newQty) || newQty <= 0) return;

    setStockItems(prev => {
      let list = [...prev];
      let item = list[index];

      // Block logic — once serial numbers are entered against the current
      // quantity, the quantity is locked (both up and down) until those
      // serials are deleted, so the qty always matches the serial count.
      if (item.hasSerialNumber && item.serialCount > 0 && newQty !== item.qty) {
        Swal.fire("Not Allowed", "Serial numbers already exist for this quantity. Delete serials first to change quantity.", "warning");
        return list; // Break early, no change
      }

      item.qty = newQty;
      item.amount = item.qty * item.rate;

      autoSaveDraft(item, list, index);

      return list;
    });
  };

  const updateItemRate = (index, value) => {
    let newRate = parseFloat(value);
    if (isNaN(newRate) || newRate < 0) newRate = 0;

    setStockItems(prev => {
       let list = [...prev];
       let item = list[index];
       item.rate = newRate;
       item.amount = item.qty * item.rate;
       
       autoSaveDraft(item, list, index);
       return list;
    });
  };

  const removeRow = (index) => {
    const item = stockItems[index];

    if (!item.stockInDetailId) {
      setStockItems(prev => prev.filter((_, i) => i !== index));
      return;
    }

    Swal.fire({
      title: "Remove item?",
      text: "This will permanently remove the item from draft",
      icon: "warning",
      showCancelButton: true
    }).then(async (r) => {
       if (r.isConfirmed) {
         try {
           await inventoryService.deleteStockInDetail(item.stockInDetailId);
           setStockItems(prev => prev.filter((_, i) => i !== index));
         } catch (e) {
           Swal.fire("Error", "Failed to remove item", "error");
         }
       }
    });
  };

  const totals = stockItems.reduce((acc, obj) => {
    acc.qty += obj.qty;
    acc.amount += obj.amount;
    return acc;
  }, { qty: 0, amount: 0 });
  const roundedTotal = roundOffOn ? roundOff(totals.amount) : { rounded: totals.amount, diff: 0 };

  // ----------------------------------------------------
  // SERIAL NUMBERS
  // ----------------------------------------------------
  const _hydrateSerialCount = async (itemObj, index, list) => {
    if (!itemObj.hasSerialNumber || !itemObj.stockInDetailId) return;

    try {
      const data = await inventoryService.getSerialNumbers(itemObj.stockInDetailId);
      
      const count = data?.length || 0;
      
      setStockItems(prev => {
         const newList = [...prev];
         if (newList[index]) {
            newList[index].serialCount = count;
            
            // Absolute min
            if (newList[index].qty < count) {
                newList[index].qty = count;
                newList[index].amount = newList[index].qty * newList[index].rate;
            }
         }
         return newList;
      });

    } catch (e) {
      console.error(e);
    }
  };

  const openSerialPopup = (index, targetItem = null, stateList = stockItems) => {
    const i = typeof index === 'number' ? index : serialPopupIndex;
    if (i < 0) return;
    
    // We optionally take the item from direct args or from state
    const item = targetItem || stateList[i];

    if (!item.qty || item.qty <= 0) {
       Swal.fire("Quantity Required", "Please enter quantity first before adding serial numbers", "warning");
       return;
    }

    setSerialPopupIndex(i);

    if (!item.stockInDetailId) {
       // Autosave draft if detail id doesn't exist yet, passing openSerialPopup as callback with newly received detailId
       autoSaveDraft(item, stateList, i, (newDetailId) => {
          // fetch serials will happen inside openSerialPopup when recalled
          const hydratedItem = { ...item, stockInDetailId: newDetailId };
          openSerialPopup(i, hydratedItem, stateList); 
       });
       return;
    }

    inventoryService.getSerialNumbers(item.stockInDetailId).then(data => {
       const serials = data || [];
       
       // Construct array based on current qty needed
       const inputs = [];
       for (let qtyI = 0; qtyI < item.qty; qtyI++) {
          inputs.push({
             serialValue: serials[qtyI]?.serialNumber || '',
             serialId: serials[qtyI]?.serialId || ''
          });
       }
       setSerialNumbersToSave(inputs);
       // Care Pack is one value for the whole batch — reflect whatever the
       // already-saved serials (if any) were given, so reopening the popup
       // doesn't silently reset it. Only default to "1 Year" when there's
       // nothing saved yet (a genuinely fresh batch) — if serials already
       // exist, an explicitly empty carePack on them means "no Care Pack"
       // was a deliberate choice, not something to override back to 1 Year.
       setBatchCarePack(serials.length > 0 ? (serials[0]?.carePack || '') : '1 Year');
       setBatchCarePackPrice(serials.length > 0 && serials[0]?.carePackPrice != null ? String(serials[0].carePackPrice) : '');
       setShowSerialModal(true);
    });
  };

  const handleSerialInputChange = (localIndex, value) => {
     const newList = [...serialNumbersToSave];
     newList[localIndex].serialValue = value;
     
     const valueMap = {};
     newList.forEach((item, idx) => {
         item.isDuplicate = false; 
         const val = item.serialValue.trim();
         if (val) {
             if (valueMap[val] !== undefined) {
                 item.isDuplicate = true;
                 newList[valueMap[val]].isDuplicate = true; 
             } else {
                 valueMap[val] = idx;
             }
         }
     });

     setSerialNumbersToSave(newList);
  };

  const handleDeleteSerial = async (serialId, localIndex) => {
     if(serialId) {
       try {
         await inventoryService.deleteSerialNumber(serialId);
       } catch(e) {
           console.error(e);
           // The backend refuses to delete a serial that's no longer
           // Available (e.g. already Dispatched against a real order) —
           // that rejection has to stop this function here, or the row
           // below still gets spliced out of the popup and the line's qty
           // still gets decremented, silently desyncing the Stock-In draft
           // from a serial that's actually still there.
           Swal.fire("Can't Remove", e?.response?.data?.message || "Failed to remove this serial.", "error");
           return;
       }
     }

     const newList = [...serialNumbersToSave];
     newList.splice(localIndex, 1);
     setSerialNumbersToSave(newList);
     
     setStockItems(prev => {
        const up = [...prev];
        up[serialPopupIndex].qty = newList.length;
        up[serialPopupIndex].amount = up[serialPopupIndex].qty * up[serialPopupIndex].rate;
        
        autoSaveDraft(up[serialPopupIndex], up, serialPopupIndex);
        return up;
     });
  };

  const handleSerialInputKeyDown = (e, localIndex) => {
     if (e.key === "Enter") {
        e.preventDefault();
        const nextInput = document.getElementById(`serial-input-${localIndex + 1}`);
        if (nextInput) {
           nextInput.focus();
        } else {
           saveSerialNumbersClick();
        }
     }
  };

  const saveSerialNumbersClick = async () => {
    const hasDuplicates = serialNumbersToSave.some(x => x.isDuplicate);
    if (hasDuplicates) {
        Swal.fire("Duplicates Found", "Please remove duplicate serial numbers from the list before saving.", "error");
        return;
    }

    const validSerials = serialNumbersToSave.map(x => x.serialValue.trim()).filter(x => x);
    const newSerialsToSave = serialNumbersToSave
      .filter(x => !x.serialId && x.serialValue.trim())
      .map(x => ({ serialNumber: x.serialValue.trim(), carePack: batchCarePack || null, carePackPrice: batchCarePackPrice !== "" ? Number(batchCarePackPrice) : null }));

    // Always read current item from live state (avoids stale closure)
    const currentItem = stockItems[serialPopupIndex];
    if (!currentItem) return;

    if (validSerials.length !== currentItem.qty) {
       Swal.fire("Mismatch", `Exactly ${currentItem.qty} serial number(s) required`, "error");
       return;
    }

    // Immutable serialCount update helper
    const updateSerialCount = (count) => {
      setStockItems(prev => {
        const updated = [...prev];
        if (updated[serialPopupIndex]) {
          updated[serialPopupIndex] = { ...updated[serialPopupIndex], serialCount: count };
        }
        return updated;
      });
    };

    // All already saved — just sync count and close
    if (newSerialsToSave.length === 0) {
        updateSerialCount(validSerials.length);
        setShowSerialModal(false);
        return;
    }

    try {
      const res = await inventoryService.saveStockInSerials({
        stockInDetailId: currentItem.stockInDetailId,
        itemVariantId: currentItem.itemVariantId,
        serialNumbers: newSerialsToSave
      });

      const msg = res?.message?.toLowerCase() || "";
      if (msg.includes("saved") || msg.includes("success")) {
         updateSerialCount(validSerials.length);
         setShowSerialModal(false);

         // Serial numbers that were SOLD earlier are accepted as a re-purchase (the old sale stays untouched).
         // Pre-fill this line's rate with their last landing price (the user can still change it) and tell the user.
         const rep = Array.isArray(res?.repurchased) ? res.repurchased : [];
         if (rep.length) {
           const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
           const prices = [...new Set(rep.map((r) => Number(r.lastLandingPrice) || 0).filter((p) => p > 0))];
           let rateNote = "";
           if (prices.length === 1) {
             const newRate = prices[0];
             const next = { ...currentItem, rate: newRate, amount: Number(currentItem.qty) * newRate, serialCount: validSerials.length };
             // functional update: updateSerialCount() above is queued as well and must not be overwritten by a stale copy of the list
             setStockItems((prev) => prev.map((x, idx) => (idx === serialPopupIndex ? { ...x, rate: newRate, amount: Number(x.qty) * newRate } : x)));
             autoSaveDraft(next, stockItems.map((x, idx) => (idx === serialPopupIndex ? next : x)), serialPopupIndex);
             rateNote = `<p class="mt-2">Rate of this line is set to the last landing price <b>₹ ${prices[0]}</b>. If this time the price is different, change it in the Rate box.</p>`;
           } else if (prices.length > 1) {
             rateNote = `<p class="mt-2">These serials had different last prices, so the Rate was left as it is. Check the Rate box.</p>`;
           }
           const rows = rep.slice(0, 15).map((r) => `<li><b>${esc(r.serialNumber)}</b> - sold${r.soldTo ? ` to ${esc(r.soldTo)}` : ""}${r.orderId ? ` (order ${esc(r.orderId)})` : ""}${r.lastLandingPrice ? `, last price ₹ ${esc(r.lastLandingPrice)}` : ""}</li>`).join("");
           Swal.fire({
             icon: "info",
             title: `Re-purchase: ${rep.length} serial${rep.length === 1 ? "" : "s"}`,
             html: `<div style="text-align:left;font-size:14px"><p>These serial numbers were sold earlier and are now bought again. The old sale stays as it is in Dispatch.</p><ul style="margin:8px 0 0 18px;list-style:disc">${rows}</ul>${rep.length > 15 ? `<p>...and ${rep.length - 15} more</p>` : ""}${rateNote}</div>`,
           });
         }
      } else {
         Swal.fire("Error", res?.message || "Failed to save serials", "error");
      }
    } catch (e) {
       console.error("serials failed", e);
       Swal.fire("Error", e.response?.data?.message || "Failed to save serials", "error");
    }
  };

  // ----------------------------------------------------
  // FINALIZE
  // ----------------------------------------------------
  const finalizeStockIn = () => {
     if (!headerComplete || stockItems.length === 0) {
        Swal.fire("Required", "Vendor, Invoice No, Invoice Date (unless Due Purchase Bill) and at least one item are required", "warning");
        return;
     }

     const invalidSerial = stockItems.find(x => x.hasSerialNumber && x.qty !== x.serialCount);
     if (invalidSerial) {
        Swal.fire("Mismatch", "Qty and serial numbers must be equal for all serial-tracked items", "error");
        return;
     }

     Swal.fire({
       title: "Finalize Stock In?",
       text: isDue ? "Stock will be added now. The purchase bill will appear under the Due Purchase Bill tab until you add its details." : "Once finalized, this invoice cannot be edited.",
       icon: "warning",
       showCancelButton: true,
       confirmButtonText: "Yes, Finalize"
     }).then(async (r) => {
       if (r.isConfirmed) {
         try {
            const res = await inventoryService.finalizeStockIn(stockInId);

            if (res?.data?.message?.toLowerCase().includes("success")) {
               Swal.fire("Success", "Finalized successfully", "success").then(() => {
                  resetForm();
                  fetchCounts();
                  fetchHistory(activeFilter);
                  if (onRefresh) onRefresh(); // Refresh serials/models in parent so Serial tab updates immediately
               });
            } else {
               Swal.fire("Error", res?.data?.message || "Failed to finalize", "error");
            }
         } catch(e) {
           console.error(e);
           Swal.fire("Error", "Something went wrong finalize", "error");
         }
       }
     });
  };

  const handleDueFilePick = () => {
    const el = document.createElement("input");
    el.type = "file";
    el.accept = ".pdf,image/*";
    el.onchange = async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      setUploadingDueFile(true);
      const formData = new FormData();
      formData.append("file", file);
      try {
        const res = await legacyApi.post("/Inventory/UploadInvoice", formData);
        setDueBillForm((prev) => ({ ...prev, invoiceFile: res.data.filePath }));
      } catch (err) {
        Swal.fire("Error", "File upload failed", "error");
      } finally {
        setUploadingDueFile(false);
      }
    };
    el.click();
  };

  const handleSaveDueBill = async () => {
    const { vendorId: v, invoiceNo: n, invoiceDate: d } = dueBillForm;
    if (!v || !n.trim() || !d) {
      Swal.fire("Required", "Vendor, Invoice No and Invoice Date are required", "warning");
      return;
    }
    setSavingDueBill(true);
    try {
      await inventoryService.updateDueBill({ stockInId: dueBillTarget.stockInId, vendorId: v, invoiceNo: n.trim(), invoiceDate: d, invoiceFile: dueBillForm.invoiceFile || undefined });
      setDueBillTarget(null);
      Swal.fire("Saved", "Purchase bill details added.", "success");
      fetchCounts();
      fetchHistory(activeFilter);
    } catch (e) {
      Swal.fire("Error", e.response?.data?.message || "Failed to save bill details", "error");
    } finally {
      setSavingDueBill(false);
    }
  };

  const handleRevertStockIn = async () => {
    Swal.fire({
      title: "Revert Stock-In?",
      text: "This will remove the items from live inventory and unlock this invoice for editing.",
      icon: "warning",
      showCancelButton: true,
      confirmButtonText: "Yes, Revert",
      confirmButtonColor: "#ef4444"
    }).then(async (r) => {
      if (r.isConfirmed) {
        try {
          await inventoryService.revertStockIn(stockInId);
          Swal.fire("Reverted!", "Invoice is now in draft mode and editable.", "success");
          fetchHistory(activeFilter);
          fetchCounts();
          loadSpecificDraft(stockInId); // Reload to unlock
        } catch (e) {
          Swal.fire("Error", e.response?.data?.message || "Failed to revert. Some serials might be already sold.", "error");
        }
      }
    });
  };

  // ----------------------------------------------------
  // ADD VENDOR POPUP
  // ----------------------------------------------------
  const handleSaveVendorPopup = async () => {
    let name = newVendorFirmName.trim();
    if (!name) {
      Swal.fire("Required", "Vendor name required", "warning");
      return;
    }
    try {
      const res = await inventoryService.saveVendor({ VendorFirmName: name });
      if (res?.message === "Success") {
         Swal.fire("Success", "Vendor Added", "success");
         setShowAddVendor(false);
         setNewVendorFirmName("");
         
         // Pass vendorId to auto-select
         fetchVendors(res.vendorId);
      }
    } catch(e) {
      Swal.fire("Error", "Could not save vendor", "error");
    }
  };

  // Reads an invoice (PDF / Excel / photo): fills Vendor, Invoice No. and Date, and offers the items that match the Item Master.
  // `fileName` is the stored name of the attached invoice, passed on so the saved draft carries it. `quiet` = the invoice was just
  // attached, so a failure is a gentle note (the file is attached either way) instead of an error box.
  const autoFillFromInvoice = async (file, { fileName, quiet = false } = {}) => {
    if (!file || isFinalized) return;

    const formData = new FormData();
    formData.append("invoice", file);

    setParsingInvoice(true);
    try {
      const res = await inventoryService.parseInvoice(formData);

      if (res?.message === "Success") {
        const { invoiceNo: pNo, invoiceDate: pDate, vendorId: pVendor, sellerName, vendorCandidates = [], sellerIsOwn = false, sellerOwnName = "", items, unmatched = [] } = res.data;

        // what the header will be after this: the values read, else what is already typed
        const header = { vendorId, invoiceNo, invoiceDate, invoiceFile: fileName || invoiceFile };
        if (pNo) { setInvoiceNo(pNo); header.invoiceNo = pNo; }
        if (pDate) {
          // Try to normalize to YYYY-MM-DD
          try {
            const d = new Date(pDate);
            if (!isNaN(d.getTime())) { const ymd = d.toISOString().split("T")[0]; setInvoiceDate(ymd); header.invoiceDate = ymd; }
          } catch (err) { /* ignore */ }
        }
        if (pVendor) { setVendorId(pVendor); header.vendorId = pVendor; }

        // The invoice names a vendor that is not in the list: offer to add it (nothing is added unless the person says so)
        if (!pVendor && !header.vendorId && sellerName && vendorCandidates.length === 0 && !sellerIsOwn) {
          const ask = await Swal.fire({
            icon: "question",
            title: "Vendor not in your list",
            html: `<div style="text-align:left;font-size:14px">The invoice is from <b>${String(sellerName).replace(/[<>&]/g, "")}</b>, which is not in your vendors.<br/>Add it as a new vendor?</div>`,
            showCancelButton: true,
            showDenyButton: true,
            confirmButtonText: "Yes, add vendor",
            denyButtonText: "Edit name first",
            cancelButtonText: "Not now",
          });
          if (ask.isConfirmed) {
            try {
              const added = await inventoryService.saveVendor({ VendorFirmName: String(sellerName).trim() });
              if (added?.message === "Success" && added.vendorId) {
                setVendorId(added.vendorId);
                header.vendorId = added.vendorId;
                fetchVendors(added.vendorId);
                Swal.fire({ toast: true, position: "top-end", icon: "success", title: "Vendor added and selected", showConfirmButton: false, timer: 1800 });
              }
            } catch (e) {
              Swal.fire("Error", e.response?.data?.message || "Could not add the vendor", "error");
            }
          } else if (ask.isDenied) {
            setNewVendorFirmName(String(sellerName).trim());
            setShowAddVendor(true);
          }
        }

        const filled = [pNo && "Invoice No.", pDate && "Date", header.vendorId && "Vendor"].filter(Boolean);
        const notes = [];
        if (sellerIsOwn) notes.push(`This invoice is issued by your own company (${sellerOwnName || sellerName}), so it is a sales invoice, not a vendor's purchase invoice. For Stock In, attach the vendor's bill.`);
        else if (!header.vendorId && vendorCandidates.length) notes.push(`Vendor "${sellerName}" looks like several of your vendors (${vendorCandidates.join(", ")}): please pick the right one.`);
        else if (!header.vendorId && sellerName) notes.push(`Vendor "${sellerName}" is not selected yet: pick or add it.`);
        if (unmatched.length) notes.push(`${unmatched.length} line(s) did not match any Item Master item: ${unmatched.slice(0, 4).join("; ")}${unmatched.length > 4 ? "; ..." : ""}`);

        if (items && items.length > 0) {
          const r = await Swal.fire({
            title: "Invoice read",
            html: `<div style="text-align:left;font-size:14px">${filled.length ? `Filled: <b>${filled.join(", ")}</b>.<br/>` : ""}Found <b>${items.length}</b> matching item(s). Add them to the list?${notes.length ? `<br/><br/><span style="color:#b45309">${notes.join("<br/>")}</span>` : ""}</div>`,
            icon: "info",
            showCancelButton: true,
            confirmButtonText: "Yes, Add Items",
          });
          if (r.isConfirmed) {
            const newItems = items.map((item) => ({
              stockInDetailId: null,
              itemVariantId: item.itemVariantId,
              unitId: item.unitId,
              variantPackBarcodeId: item.variantPackBarcodeId,
              barcode: item.barcode || "",
              itemName: item.itemName,
              variantCode: item.variantCode,
              unitName: item.unitName,
              qty: item.qty || 1,
              pcs: item.defaultPcsQty || 1,
              rate: item.rate || 0,
              amount: (item.qty || 1) * (item.rate || 0),
              hasSerialNumber: false, // Stock In always books as Current Stock (quantity) now — no serial tracking here
              serialCount: 0,
            }));

            setStockItems((prev) => [...prev, ...newItems]);
            // Save each new item as a draft (with the header just read, which the state does not hold yet)
            const base = stockItems.length;
            newItems.forEach((it, idx) => {
              setTimeout(() => autoSaveDraft(it, [...stockItems, ...newItems], base + idx, undefined, header), 100 * idx);
            });
          }
        } else {
          Swal.fire({
            icon: "info",
            title: "Invoice read",
            html: `<div style="text-align:left;font-size:14px">${filled.length ? `Filled: <b>${filled.join(", ")}</b>.<br/>` : "Nothing could be filled from this file.<br/>"}No matching items were found.${notes.length ? `<br/><br/><span style="color:#b45309">${notes.join("<br/>")}</span>` : ""}</div>`,
          });
        }
      }
    } catch (err) {
      console.error(err);
      const msg = err.response?.data?.message || err.message || "Failed to read the invoice";
      if (quiet) {
        Swal.fire({ toast: true, position: "top-end", icon: "info", title: "Invoice attached. Auto-fill: " + msg, showConfirmButton: false, timer: 4500 });
      } else {
        Swal.fire("Error", msg, "error");
      }
    } finally {
      setParsingInvoice(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleInvoiceUpload = (e) => autoFillFromInvoice(e.target.files?.[0]);


  const openTab = (status) => {
    setView("history");
    handleFilterChange(status);
  };

  // ---- layout helpers for the redesigned page (they only use the state and handlers that already exist) ----
  // Uploads the vendor's invoice file (the same call the paperclip button used) from a click or from a drop.
  const attachInvoiceFile = async (file) => {
    if (!file || isFinalized) return;
    setUploadingFile(true);
    const formData = new FormData();
    formData.append("file", file);
    try {
      const res = await legacyApi.post(`/Inventory/UploadInvoice`, formData);
      setInvoiceFile(res.data.filePath);
      // Trigger an autosave if we have enough header info
      if (stockItems.length > 0) autoSaveDraft(stockItems[0], stockItems, 0, undefined, { invoiceFile: res.data.filePath });
      // The invoice is attached; now read it and fill Vendor / Invoice No. / Date / items (PDF, Excel or photo)
      if (/\.(pdf|xlsx?|jpe?g|png)$/i.test(file.name || "")) {
        Swal.fire({ toast: true, position: "top-end", icon: "success", title: "Invoice attached. Reading it...", showConfirmButton: false, timer: 1600 });
        setUploadingFile(false);
        await autoFillFromInvoice(file, { fileName: res.data.filePath, quiet: true });
      } else {
        Swal.fire("Success", "Invoice attached successfully", "success");
      }
    } catch (err) {
      Swal.fire("Error", "File upload failed", "error");
    } finally {
      setUploadingFile(false);
    }
  };
  const pickInvoiceFile = () => {
    if (isFinalized || uploadingFile) return;
    const el = document.createElement("input");
    el.type = "file";
    el.accept = ".pdf,.xlsx,.xls,image/*";
    el.onchange = (e) => attachInvoiceFile(e.target.files?.[0]);
    el.click();
  };
  const removeInvoiceFile = async () => {
    if (isFinalized || !invoiceFile) return;
    const ok = await Swal.fire({ title: "Remove the attached invoice?", text: "It is only detached from this entry.", icon: "question", showCancelButton: true, confirmButtonText: "Remove" });
    if (ok.isConfirmed) setInvoiceFile(null);
  };
  // "Save as Draft": the page already saves every item as a draft while you work; this saves them all again right now.
  const saveAsDraft = async () => {
    if (isFinalized) return;
    if (!headerComplete) {
      Swal.fire("Details missing", "Fill the Vendor, Invoice No. and Invoice Date first.", "info");
      return;
    }
    if (stockItems.length === 0) {
      Swal.fire("Nothing to save", "Add at least one item first.", "info");
      return;
    }
    for (let i = 0; i < stockItems.length; i++) {
      // eslint-disable-next-line no-await-in-loop
      await autoSaveDraft(stockItems[i], stockItems, i);
    }
    fetchCounts();
    Swal.fire({ toast: true, position: "top-end", icon: "success", title: "Draft saved", showConfirmButton: false, timer: 1800 });
  };
  const focusScanner = () => {
    setShowItemSearch(false);
    setItemSearchQuery("");
    setItemSearchResults([]);
    setTimeout(() => document.getElementById("barcode-scanner")?.focus(), 50);
  };
  // 1 = invoice details, 2 = add items, 3 = review and save
  const currentStep = isFinalized ? 4 : !headerComplete ? 1 : stockItems.length === 0 ? 2 : 3;
  const STEPS = [
    { n: 1, title: "Invoice Details", sub: "Add vendor & invoice" },
    { n: 2, title: "Add Items", sub: "Scan or search items" },
    { n: 3, title: "Review & Save", sub: "Confirm and finalize" },
  ];

  return (
    <div className="rounded-2xl border border-slate-100 bg-gradient-to-b from-slate-50/80 to-white p-6 shadow-sm min-h-screen md:p-8">
      {/* PAGE HEADER: title, and the New Stock In / Drafts / Finalized buttons */}
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-indigo-50 text-indigo-600 ring-1 ring-indigo-100">
            <Package size={26} />
          </div>
          <div>
            <h1 className="text-2xl font-extrabold tracking-tight text-slate-800">Stock In</h1>
            <p className="mt-0.5 text-sm font-medium text-slate-500">Receive items from vendors and add to inventory</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          {[
            { key: "entry", label: "New Stock In", icon: Plus, onClick: () => setView("entry"), base: "bg-indigo-700 text-white border-indigo-700 hover:bg-indigo-800 shadow-md shadow-indigo-500/20", off: "" },
            { key: 0, label: `Drafts (${draftCount})`, onClick: () => openTab(0), base: "bg-white text-indigo-700 border-indigo-200 hover:bg-indigo-50", off: "" },
            { key: 1, label: `Finalized (${finalCount})`, onClick: () => openTab(1), base: "bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100", off: "" },
            { key: 2, label: `Due Purchase Bill (${dueCount})`, onClick: () => openTab(2), base: "bg-amber-50 text-amber-700 border-amber-200 hover:bg-amber-100", needsDue: true },
          ].filter((t) => !t.needsDue || canDue).map((t) => {
            const active = t.key === "entry" ? view === "entry" : (view === "history" && activeFilter === t.key);
            return (
              <button
                key={t.key}
                onClick={t.onClick}
                className={`inline-flex items-center gap-2 rounded-xl border px-4 py-2.5 text-sm font-bold transition-all hover:-translate-y-px ${t.base} ${active && t.key !== "entry" ? "ring-2 ring-offset-1 ring-indigo-300" : ""}`}
              >
                {t.icon && <t.icon size={16} />} {t.label}
              </button>
            );
          })}
        </div>
      </div>

      {view === "entry" && (
      <>
      {/* STEPS (they follow what is filled in; nothing here changes how the entry works) */}
      <div className="mb-6 flex items-center justify-center gap-3 px-2">
        {STEPS.map((st, i) => {
          const done = currentStep > st.n;
          const active = currentStep === st.n;
          return (
            <React.Fragment key={st.n}>
              <div className="flex items-center gap-3">
                <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-sm font-extrabold transition-all ${done ? "bg-emerald-500 text-white" : active ? "bg-indigo-600 text-white ring-4 ring-indigo-100" : "bg-white text-slate-400 ring-1 ring-slate-200"}`}>
                  {done ? <Check size={16} strokeWidth={3} /> : st.n}
                </span>
                <div className="hidden sm:block">
                  <p className={`text-sm font-bold leading-tight ${active || done ? "text-slate-800" : "text-slate-400"}`}>{st.title}</p>
                  <p className="text-[11px] font-medium text-slate-400">{st.sub}</p>
                </div>
              </div>
              {i < STEPS.length - 1 && <span className={`h-0.5 w-10 rounded-full sm:w-24 ${done ? "bg-emerald-300" : "bg-slate-200"}`} />}
            </React.Fragment>
          );
        })}
      </div>

      {/* INVOICE DETAILS */}
      <div className="mb-6 rounded-2xl border border-indigo-100 bg-gradient-to-br from-indigo-50/70 via-white to-violet-50/60 p-6 shadow-sm">
        <div className="mb-5 flex flex-wrap items-center gap-3">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-white text-indigo-600 shadow-sm ring-1 ring-indigo-100"><FileText size={18} /></span>
          <h3 className="text-lg font-extrabold text-slate-800">Invoice Details</h3>
          <span className="rounded-full bg-blue-100 px-2.5 py-0.5 text-[10px] font-bold text-blue-700">Draft ID: {stockInId.split("-")[0]}...</span>
          <button
            onClick={() => fileInputRef.current?.click()}
            disabled={parsingInvoice || isFinalized}
            className="ml-auto inline-flex items-center gap-2 rounded-xl border border-indigo-300 bg-white px-4 py-2 text-xs font-bold text-indigo-700 shadow-sm transition hover:bg-indigo-50 disabled:opacity-50"
          >
            {parsingInvoice ? <Loader2 size={14} className="animate-spin" /> : <ScanLine size={14} />}
            {parsingInvoice ? "Parsing..." : "Auto-Fill from Invoice (Excel/PDF)"}
          </button>
          <input type="file" ref={fileInputRef} className="hidden" accept=".xlsx,.xls,.pdf" onChange={handleInvoiceUpload} />
        </div>

        {!isFinalized && canDue && (
          <label className="mb-5 flex w-fit cursor-pointer items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-bold text-amber-700">
            <input type="checkbox" checked={isDue} onChange={(e) => setIsDue(e.target.checked)} className="h-4 w-4 accent-amber-600" />
            Due Purchase Bill — bill not received yet (stock in now, add Vendor / Invoice No / Date later)
          </label>
        )}

        <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
          <div>
            <label className="mb-1.5 flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-slate-500">
              <span>Vendor {isDue ? "" : <span className="text-rose-500">*</span>}</span>
              {!isFinalized && (
                <button onClick={() => setShowAddVendor(true)} className="text-xs font-semibold normal-case tracking-normal text-indigo-600 hover:text-indigo-800">+ Add Vendor</button>
              )}
            </label>
            <div className="relative">
              <Building2 size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <select
                value={vendorId}
                disabled={isFinalized}
                onChange={(e) => setVendorId(e.target.value)}
                className="w-full rounded-xl border border-slate-300 bg-white py-3 pl-10 pr-4 font-medium text-slate-800 shadow-sm outline-none transition focus:border-indigo-400 focus:ring-4 focus:ring-indigo-100 disabled:bg-slate-100 disabled:text-slate-500"
              >
                <option value="">Select Vendor</option>
                {vendors.map((v) => (
                  <option key={v.vendorId} value={v.vendorId}>
                    {v.status === false ? `${v.vendorFirmName} (Inactive)` : v.vendorFirmName}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-[11px] font-bold uppercase tracking-wider text-slate-500">Invoice No. {isDue ? "" : <span className="text-rose-500">*</span>}</label>
            <input
              type="text"
              value={invoiceNo}
              disabled={isFinalized}
              onChange={(e) => setInvoiceNo(e.target.value)}
              className="w-full rounded-xl border border-slate-300 bg-white px-4 py-3 font-mono font-medium text-slate-800 shadow-sm outline-none transition focus:border-indigo-400 focus:ring-4 focus:ring-indigo-100 disabled:bg-slate-100"
              placeholder="e.g. INV-1001"
            />
          </div>

          <div>
            <label className="mb-1.5 block text-[11px] font-bold uppercase tracking-wider text-slate-500">Invoice Date {isDue ? "" : <span className="text-rose-500">*</span>}</label>
            <input
              type="date"
              value={invoiceDate}
              disabled={isFinalized}
              onChange={(e) => setInvoiceDate(e.target.value)}
              className="w-full rounded-xl border border-slate-300 bg-white px-4 py-3 font-medium text-slate-800 shadow-sm outline-none transition focus:border-indigo-400 focus:ring-4 focus:ring-indigo-100 disabled:bg-slate-100"
            />
          </div>
        </div>

        <div className="mt-5">
          <label className="mb-1.5 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500"><Upload size={12} /> Attach Invoice File</label>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
            <div
              role="button"
              tabIndex={0}
              onClick={pickInvoiceFile}
              onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pickInvoiceFile(); } }}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => { e.preventDefault(); attachInvoiceFile(e.dataTransfer.files?.[0]); }}
              className={`flex items-center justify-between gap-4 rounded-2xl border-2 border-dashed border-indigo-200 bg-white/70 px-5 py-4 transition hover:border-indigo-400 hover:bg-indigo-50/50 ${isFinalized ? "pointer-events-none opacity-60" : "cursor-pointer"}`}
            >
              <div className="flex items-center gap-4">
                <UploadCloud size={34} className="text-indigo-400" />
                <div>
                  <p className="text-sm font-bold text-slate-700">Drag &amp; drop invoice here, or click to browse</p>
                  <p className="text-xs font-medium text-slate-400">PDF, Excel, JPG, PNG (Max 10 MB). It is read and filled in automatically.</p>
                </div>
              </div>
              <span className="inline-flex shrink-0 items-center gap-2 rounded-lg border border-indigo-200 bg-white px-3.5 py-2 text-xs font-bold text-indigo-700 shadow-sm">
                {uploadingFile ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />} Browse File
              </span>
            </div>

            {invoiceFile ? (
              <div className="flex items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
                <div className="flex min-w-0 items-center gap-3">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-rose-50 text-rose-500"><FileText size={20} /></span>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-bold text-slate-700" title={invoiceFile}>{String(invoiceFile).split("/").pop()}</p>
                    <p className="flex items-center gap-1 text-xs font-semibold text-emerald-600"><CheckCircle2 size={12} /> Attached</p>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    onClick={() => {
                      const baseUrl = process.env.NEXT_PUBLIC_API_URL || "";
                      window.open(`${baseUrl}/uploads/${invoiceFile}`, "_blank", "noopener,noreferrer");
                    }}
                    className="rounded-lg border border-slate-200 p-2 text-slate-500 transition hover:bg-indigo-50 hover:text-indigo-600"
                    title="View Invoice"
                  >
                    <Eye size={16} />
                  </button>
                  {!isFinalized && (
                    <button onClick={removeInvoiceFile} className="rounded-lg border border-slate-200 p-2 text-slate-500 transition hover:bg-rose-50 hover:text-rose-600" title="Remove attachment">
                      <Trash2 size={16} />
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <div className="flex items-center justify-center rounded-2xl border border-slate-200 bg-white/60 px-4 py-3 text-xs font-semibold text-slate-400">No file attached</div>
            )}
          </div>
        </div>
      </div>

      {/* ADD ITEMS: Barcode Scan / Search Item */}
      <div className="mb-6 rounded-2xl border border-indigo-100 bg-gradient-to-br from-indigo-50/80 via-white to-indigo-50/40 p-6 shadow-sm">
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-white text-indigo-600 shadow-sm ring-1 ring-indigo-100"><Boxes size={18} /></span>
          <h3 className="text-lg font-extrabold text-slate-800">Add Items to Stock In</h3>
        </div>

        <div className="mb-4 inline-flex flex-wrap items-center gap-1 rounded-xl border border-indigo-100 bg-white p-1 shadow-sm">
          <button
            type="button"
            disabled={isFinalized}
            onClick={focusScanner}
            className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-bold transition disabled:opacity-50 ${!showItemSearch ? "bg-indigo-600 text-white shadow-sm" : "text-slate-600 hover:bg-indigo-50"}`}
          >
            <ScanLine size={15} /> Barcode Scan
          </button>
          <button
            type="button"
            disabled={isFinalized}
            onClick={() => { setShowItemSearch(true); setItemSearchQuery(""); setItemSearchResults([]); }}
            className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-bold transition disabled:opacity-50 ${showItemSearch ? "bg-indigo-600 text-white shadow-sm" : "text-slate-600 hover:bg-indigo-50"}`}
          >
            <Search size={15} /> Search Item
          </button>
          <button
            type="button"
            disabled={isFinalized}
            onClick={() => setCreateItemName("")}
            className="inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-bold text-emerald-700 transition hover:bg-emerald-50 disabled:opacity-50"
          >
            <Plus size={15} /> Create Item
          </button>
        </div>

        {showItemSearch ? (
          <div className="relative">
            <Search size={20} className="absolute left-4 top-3.5 text-indigo-300" />
            {searchingItems && <Loader2 size={18} className="absolute right-4 top-3.5 animate-spin text-indigo-400" />}
            <input
              autoFocus
              value={itemSearchQuery}
              disabled={isFinalized}
              onChange={(e) => setItemSearchQuery(e.target.value)}
              className="w-full rounded-xl border-2 border-indigo-200 bg-white py-3 pl-12 pr-10 text-lg font-bold text-indigo-900 shadow-sm outline-none transition placeholder:text-base placeholder:font-medium placeholder:text-indigo-200 focus:border-indigo-400 focus:ring-4 focus:ring-indigo-100 disabled:border-slate-200 disabled:bg-slate-100 disabled:placeholder:text-slate-300"
              placeholder={isFinalized ? "Locked — Finalized Record" : "Type item or variant name…"}
            />
            {itemSearchQuery.trim().length >= 2 && (
              <div className="absolute z-20 mt-1 max-h-72 w-full overflow-y-auto rounded-xl border border-indigo-200 bg-white shadow-lg">
                {searchingItems ? (
                  <div className="flex items-center gap-2 p-3 text-sm text-slate-400"><Loader2 size={14} className="animate-spin" /> Searching...</div>
                ) : itemSearchResults.length === 0 ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm text-slate-500">
                    <span>No items found</span>
                    <button type="button" onClick={() => setCreateItemName(itemSearchQuery.trim())} className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-700">
                      <Plus size={13} /> Create &quot;{itemSearchQuery.trim()}&quot; as a new item
                    </button>
                  </div>
                ) : (
                  itemSearchResults.map((r) => (
                    <button
                      key={r.itemVariantId}
                      type="button"
                      onClick={() => handleItemSearchSelect(r)}
                      className="w-full border-b border-slate-100 px-4 py-2.5 text-left transition-colors last:border-0 hover:bg-indigo-50"
                    >
                      <div className="text-sm font-bold text-slate-800">{r.itemName}</div>
                      <div className="text-xs text-slate-500">{r.variantCode}{r.hasSerialNumber ? " · Serial Tracked" : ""}</div>
                    </button>
                  ))
                )}
              </div>
            )}
          </div>
        ) : (
          <div className="relative">
            <ScanLine size={20} className="absolute left-4 top-3.5 text-indigo-300" />
            <input
              id="barcode-scanner"
              value={barcodeInput}
              disabled={isFinalized}
              onChange={(e) => setBarcodeInput(e.target.value)}
              onKeyDown={handleBarcodeEnterPress}
              className="w-full rounded-xl border-2 border-indigo-200 bg-white py-3 pl-12 pr-24 font-mono text-lg font-bold text-indigo-900 shadow-sm outline-none transition placeholder:font-sans placeholder:text-base placeholder:font-medium placeholder:text-indigo-200 focus:border-indigo-400 focus:ring-4 focus:ring-indigo-100 disabled:border-slate-200 disabled:bg-slate-100 disabled:placeholder:text-slate-300"
              placeholder={isFinalized ? "Locked — Finalized Record" : "Scan barcode and press Enter…"}
            />
            <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 rounded-md bg-indigo-100 px-2 py-1 text-[11px] font-bold text-indigo-600">Alt + B</span>
          </div>
        )}
      </div>

      {/* ITEMS DATA GRID */}
      <div className="mb-6 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200">
                <th className="py-3 px-4 text-xs font-bold text-slate-500 tracking-wider w-12">#</th>
                <th className="py-3 px-4 text-xs font-bold text-slate-500 tracking-wider">Barcode</th>
                <th className="py-3 px-4 text-xs font-bold text-slate-500 tracking-wider">Item</th>
                <th className="py-3 px-4 text-xs font-bold text-slate-500 tracking-wider">Variant</th>
                <th className="py-3 px-4 text-xs font-bold text-slate-500 tracking-wider">Unit</th>
                <th className="py-3 px-4 text-xs font-bold text-slate-500 tracking-wider text-center w-24">Qty</th>
                <th className="py-3 px-4 text-xs font-bold text-slate-500 tracking-wider text-center w-20">PCS</th>
                <th className="py-3 px-4 text-xs font-bold text-slate-500 tracking-wider text-center w-28">Rate</th>
                <th className="py-3 px-4 text-xs font-bold text-slate-500 tracking-wider text-right w-32">Amount</th>
                <th className="py-3 px-4 text-xs font-bold text-slate-500 tracking-wider text-center w-[180px]">Action</th>
               </tr>
            </thead>
            <tbody>
              {stockItems.length > 0 ? (
                stockItems.map((item, index) => {
                  return (
                    <tr 
                      key={index} 
                      className="border-b border-slate-100 hover:bg-slate-50 transition-colors"
                    >
                      <td className="p-4 text-xs font-bold text-slate-400 tabular-nums">{index + 1}</td>
                      <td className="p-4">
                        <div className="flex items-center gap-3">
                          <div className="flex flex-col">
                            <span className="text-sm font-bold text-slate-800 tracking-tight leading-tight flex items-center gap-2">
                              {item.itemName} 
                              <span className="text-xs text-indigo-600 bg-indigo-50 px-2 py-0.5 rounded-full">{item.variantCode}</span>
                              {item.hasSerialNumber && (
                                 <span className="text-[10px] bg-amber-100 text-amber-700 px-1.5 py-0.5 rounded border border-amber-200">SERIALIZED</span>
                              )}
                            </span>
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-4 text-sm font-medium text-slate-800">{item.itemName}</td>
                      <td className="py-3 px-4 text-sm font-bold text-indigo-700"><span className="bg-indigo-50 px-2 py-0.5 rounded">{item.variantCode}</span></td>
                      <td className="py-3 px-4 text-sm font-medium text-slate-600">{item.unitName}</td>
                      
                      <td className="py-2 px-2 text-center">
                         {isFinalized ? (
                            <span className="text-sm font-bold text-slate-800">{item.qty}</span>
                         ) : item.hasSerialNumber && item.serialCount > 0 ? (
                            <span
                              className="inline-flex items-center justify-center gap-1 text-sm font-bold text-slate-500 cursor-not-allowed"
                              title="Serial numbers already entered — delete them first to change quantity"
                            >
                              {item.qty} <Lock size={12} />
                            </span>
                         ) : (
                            <input
                              type="number"
                              min="1"
                              className="w-full text-center border border-slate-200 rounded-lg py-1.5 focus:border-indigo-400 outline-none text-slate-800 font-bold"
                              value={item.qty || 0}
                              onChange={(e) => updateItemQty(index, e.target.value)}
                            />
                         )}
                      </td>
                      
                      <td className="py-3 px-4 text-center text-sm font-bold text-slate-500">{item.pcs || 1}</td>
                      
                      <td className="py-2 px-2 text-center">
                         {isFinalized ? (
                            <span className="text-sm font-bold text-slate-800 font-mono">{item.rate}</span>
                         ) : (
                            <input 
                              type="number"
                              min="0"
                              step="0.01"
                              className="w-full text-center border border-slate-200 rounded-lg py-1.5 focus:border-indigo-400 outline-none text-slate-800 font-bold font-mono"
                              value={item.rate || 0}
                              onChange={(e) => updateItemRate(index, e.target.value)}
                            />
                         )}
                      </td>
                      
                      <td className="py-3 px-4 text-right text-sm font-black text-rose-600 font-mono">
                        {(Number(item.amount) || 0).toFixed(2)}
                      </td>
                      
                      <td className="py-2 px-4 text-center">
                         <div className="flex items-center justify-center gap-1.5">
                            {item.hasSerialNumber && (
                               <button
                                 onClick={() => openSerialPopup(index)}
                                 className="bg-amber-100 hover:bg-amber-200 text-amber-700 px-2.5 py-1.5 rounded-lg text-xs font-bold transition-colors truncate max-w-[100px]"
                               >
                                 {isFinalized ? "View Serials" : `Serials (${item.serialCount})`}
                               </button>
                            )}
                            {!isFinalized && (
                               <button
                                 onClick={() => removeRow(index)}
                                 className="bg-red-50 hover:bg-red-100 text-red-600 px-2.5 py-1.5 rounded-lg text-xs font-bold transition-colors"
                               >
                                 Remove
                               </button>
                            )}
                         </div>
                      </td>

                    </tr>
                  );
                })
              ) : (
                <tr>
                   <td colSpan="10" className="bg-white px-6 py-14">
                      <div className="flex flex-col items-center text-center">
                        <span className="mb-3 flex h-16 w-16 items-center justify-center rounded-2xl bg-indigo-50 text-indigo-300"><Boxes size={34} /></span>
                        <p className="text-base font-extrabold text-slate-700">No items added yet</p>
                        <p className="mt-1 max-w-md text-sm font-medium text-slate-400">Scan a barcode, search an item, or use bulk add to add items to this Stock In.</p>
                        {!isFinalized && (
                          <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                            <button type="button" onClick={focusScanner} className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-bold text-slate-700 shadow-sm transition hover:border-indigo-300 hover:text-indigo-700"><ScanLine size={14} /> Scan Item</button>
                            <button type="button" onClick={() => { setShowItemSearch(true); setItemSearchQuery(""); setItemSearchResults([]); }} className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-bold text-slate-700 shadow-sm transition hover:border-indigo-300 hover:text-indigo-700"><Search size={14} /> Search Item</button>
                          </div>
                        )}
                      </div>
                   </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className="sticky bottom-3 z-20 mb-6 flex flex-col items-stretch gap-4 rounded-2xl bg-gradient-to-r from-slate-900 to-indigo-950 p-4 text-white shadow-xl shadow-slate-900/20 md:flex-row md:items-center md:justify-between md:p-5">
        <div className="flex flex-wrap items-center gap-6">
          <div className="flex items-center gap-3">
            <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-white/10 text-indigo-200"><Package size={20} /></span>
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Total Quantity</p>
              <p className="text-2xl font-extrabold leading-tight tabular-nums">{totals.qty}</p>
            </div>
          </div>
          <span className="hidden h-10 w-px bg-white/15 md:block" />
          <div className="flex items-center gap-3">
            <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-white/10 text-emerald-300"><IndianRupee size={20} /></span>
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Total Amount</p>
              <p className="font-mono text-2xl font-extrabold leading-tight tracking-tight text-emerald-400 tabular-nums">₹ {roundedTotal.rounded.toFixed(2)}</p>
              {roundedTotal.diff !== 0 && (
                <p className="font-mono text-[11px] text-slate-400">Sub Total ₹ {totals.amount.toFixed(2)} · Round Off {roundedTotal.diff > 0 ? "+" : ""}{roundedTotal.diff.toFixed(2)}</p>
              )}
            </div>
          </div>
          <label className={`flex items-center gap-2.5 text-sm font-bold text-slate-200 ${isFinalized ? "opacity-60" : "cursor-pointer"}`}>
            <input
              type="checkbox"
              checked={roundOffOn}
              disabled={isFinalized}
              onChange={(e) => {
                applyRoundOff(e.target.checked);
                if (stockItems.length > 0) autoSaveDraft(stockItems[0], stockItems, 0);
              }}
              className="peer sr-only"
            />
            <span className="relative h-6 w-11 rounded-full bg-white/20 transition peer-checked:bg-emerald-500 after:absolute after:left-0.5 after:top-0.5 after:h-5 after:w-5 after:rounded-full after:bg-white after:transition peer-checked:after:translate-x-5" />
            Round Off
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {isFinalized ? (
            <>
              <button
                onClick={handleRevertStockIn}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-amber-500 px-5 py-3 text-sm font-extrabold text-white shadow-md transition hover:bg-amber-600"
              >
                <Edit size={18} /> Edit (Revert)
              </button>
              <button
                onClick={resetForm}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 px-5 py-3 text-sm font-extrabold text-white shadow-md transition hover:-translate-y-0.5 hover:bg-indigo-700"
              >
                <PackagePlus size={18} /> New Inward
              </button>
            </>
          ) : (
            <>
              <button
                onClick={saveAsDraft}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-white px-5 py-3 text-sm font-extrabold text-slate-800 shadow-md transition hover:bg-slate-100"
              >
                <Save size={18} /> Save as Draft
              </button>
              <button
                onClick={finalizeStockIn}
                disabled={stockItems.length === 0}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-500 px-6 py-3 text-sm font-extrabold text-white shadow-md transition hover:-translate-y-0.5 hover:bg-emerald-600 disabled:opacity-50 disabled:hover:translate-y-0"
              >
                <CheckCircle2 size={18} /> Finalize Stock In
              </button>
            </>
          )}
        </div>
      </div>

      </>
      )}

      {/* FILTERS & HISTORY TABLE */}
      {view === "history" && (
      <div id="stockin-history">
         <div className="flex flex-wrap items-center justify-between gap-4 mb-6">
            <div className="text-sm font-black text-slate-500 uppercase tracking-wider">{activeFilter === 0 ? "Drafts" : activeFilter === 1 ? "Finalized" : "Due Purchase Bill"}</div>

            <div className="flex flex-wrap items-center gap-2">
               <button
                  onClick={handleExportToday}
                  disabled={exporting}
                  className="bg-slate-800 hover:bg-slate-900 text-white px-4 py-2 rounded-xl font-bold text-[10px] uppercase tracking-wider flex items-center gap-2 transition-all shadow-md shadow-slate-200 disabled:opacity-50"
               >
                  <FileDown size={14} /> Today
               </button>
               <button
                  onClick={handleExportYesterday}
                  disabled={exporting}
                  className="bg-slate-100 hover:bg-slate-200 text-slate-700 px-4 py-2 rounded-xl font-bold text-[10px] uppercase tracking-wider flex items-center gap-2 transition-all border border-slate-200 disabled:opacity-50"
               >
                  <FileDown size={14} /> Yesterday
               </button>

               <div className="h-6 w-[1px] bg-slate-200 mx-1 hidden sm:block"></div>

               <DayFilterSelect
                  value={dayFilter}
                  onChange={handleDayFilterChange}
                  customStart={startDate}
                  onCustomStartChange={setStartDate}
                  customEnd={endDate}
                  onCustomEndChange={setEndDate}
               />

               <button
                  onClick={() => setShowDateFilter(!showDateFilter)}
                  className={`flex items-center gap-2 px-4 py-2 rounded-xl font-bold text-[10px] uppercase tracking-wider transition-all border ${
                    showDateFilter 
                    ? "bg-rose-50 border-rose-200 text-rose-600" 
                    : "bg-white border-slate-200 text-slate-600 hover:bg-slate-50"
                  }`}
               >
                  <Filter size={14} /> {showDateFilter ? "Hide Custom Filter" : "Custom Filter"}
               </button>

               {showDateFilter && (
                 <div className="flex flex-wrap items-center gap-2 animate-in fade-in slide-in-from-right-4 duration-300">
                    <div className="flex items-center gap-2 bg-white border border-slate-200 px-3 py-1.5 rounded-xl">
                      <span className="text-[10px] font-black text-slate-400 uppercase">From</span>
                      <input 
                        type="date" 
                        value={startDate}
                        onChange={(e) => setStartDate(e.target.value)}
                        className="bg-transparent border-none outline-none text-xs font-bold text-slate-700 w-28"
                      />
                      <span className="text-[10px] font-black text-slate-400 uppercase ml-2">To</span>
                      <input 
                        type="date" 
                        value={endDate}
                        onChange={(e) => setEndDate(e.target.value)}
                        className="bg-transparent border-none outline-none text-xs font-bold text-slate-700 w-28"
                      />
                    </div>
                    <button 
                      onClick={applyCustomFilter}
                      className="bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-2 rounded-xl font-bold text-[10px] uppercase tracking-wider flex items-center gap-2 transition-all shadow-md shadow-indigo-100"
                    >
                      Apply
                    </button>
                    <button
                      onClick={clearDateFilter}
                      className="bg-white hover:bg-rose-50 text-rose-600 px-4 py-2 rounded-xl font-bold text-[10px] uppercase tracking-wider flex items-center gap-2 transition-all border border-rose-200"
                    >
                      Clear
                    </button>
                    <button 
                      onClick={handleExportExcel}
                      disabled={exporting}
                      className="bg-slate-100 hover:bg-slate-200 text-slate-700 px-4 py-2 rounded-xl font-bold text-[10px] uppercase tracking-wider flex items-center gap-2 transition-all border border-slate-200 disabled:opacity-50"
                    >
                      {exporting ? <Loader2 size={14} className="animate-spin" /> : <FileDown size={14} />}
                      Download
                    </button>
                 </div>
               )}

               <button onClick={() => fetchHistory(activeFilter)} className="text-slate-500 hover:text-indigo-600 transition-colors p-2 hover:bg-indigo-50 rounded-lg">
                 <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" /></svg>
               </button>
            </div>
         </div>

         <FilterChips
            className="mb-3"
            onClearAll={clearDateFilter}
            chips={[
               dayFilter !== "all" && { key: "date", label: "Date", value: dayFilter === "custom" ? [startDate, endDate].filter(Boolean).join(" to ") || "Custom" : (dayOptionList.find((o) => o.key === dayFilter)?.label || dayFilter), onClear: clearDateFilter },
            ].filter(Boolean)}
         />

         <div className="border border-slate-200 rounded-2xl overflow-hidden bg-white shadow-sm">
            <div className="overflow-x-auto">
               <table className="w-full text-left border-collapse">
                  <thead>
                     <tr className="bg-slate-50 border-b border-slate-200">
                        <th className="py-4 px-4 text-xs font-bold text-slate-500 uppercase tracking-wider text-center w-14">#</th>
                        <th className="py-4 px-6 text-xs font-bold text-slate-500 uppercase tracking-wider">Invoice No</th>
                        <th className="py-4 px-6 text-xs font-bold text-slate-500 uppercase tracking-wider">Date</th>
                        <th className="py-4 px-6 text-xs font-bold text-slate-500 uppercase tracking-wider">Vendor</th>
                        <th className="py-4 px-6 text-xs font-bold text-slate-500 uppercase tracking-wider">Items</th>
                        <th className="py-4 px-6 text-xs font-bold text-slate-500 uppercase tracking-wider text-center">Total Qty</th>
                        <th className="py-4 px-6 text-xs font-bold text-slate-500 uppercase tracking-wider text-right">Total Amount</th>
                        <th className="py-4 px-6 text-xs font-bold text-slate-500 uppercase tracking-wider text-center">Status</th>
                        <th className="py-4 px-6 text-xs font-bold text-slate-500 uppercase tracking-wider text-center w-[160px]">Action</th>
                     </tr>
                  </thead>
                  <tbody>
                     {historyItems.map((h, index) => {
                       return (
                         <tr 
                           key={h.stockInId || index} 
                           className="border-b border-slate-100 hover:bg-slate-50 transition-colors"
                         >
                          <td className="py-4 px-4 text-sm font-semibold text-slate-400 text-center">{(currentPage - 1) * pageSize + index + 1}</td>
                          <td className="py-4 px-6 text-sm font-bold text-slate-700">
                            <div className="flex items-center gap-3">
                               <div className="flex flex-col">
                                 <span className="bg-slate-100 rounded px-2 py-1 border border-slate-200">{h.invoiceNo}</span>
                               </div>
                            </div>
                          </td>
                          <td className="py-4 px-6 text-sm font-medium text-slate-600">{h.invoiceDate ? h.invoiceDate.split("T")[0] : "-"}</td>
                          <td className="py-4 px-6 text-sm font-bold text-indigo-700">{h.vendorFirmName || h.vendorName || "-"}</td>
                          <td className="py-4 px-6 text-sm font-medium text-slate-700">
                            {h.itemTypeCount > 1 ? (
                              <span className="text-indigo-600 bg-indigo-50 px-2 py-1 rounded-md text-xs font-bold border border-indigo-100">Multiple Items</span>
                            ) : (
                              <span className="truncate max-w-[200px] inline-block font-bold text-slate-700" title={h.itemNames || 'N/A'}>
                                {h.itemNames || 'N/A'}
                              </span>
                            )}
                          </td>
                          <td className="py-4 px-6 text-sm font-black text-slate-700 text-center">{Number(h.totalQty || 0)}</td>
                          <td className="py-4 px-6 text-sm font-mono font-bold text-emerald-600 text-right">₹ {Number(h.totalAmount || 0).toFixed(2)}</td>
                          <td className="py-4 px-6 text-center text-sm font-bold">
                            {h.status === 0 ? (
                               <span className="text-amber-600">Draft</span>
                            ) : h.isDue ? (
                               <span className="text-orange-600">Bill Due</span>
                            ) : (
                               <span className="text-emerald-600">Finalized</span>
                            )}
                          </td>
                          <td className="py-4 px-6 text-center">
                             <div className="flex gap-2 justify-center">
                               {h.invoiceFile && (
                                 <button 
                                   onClick={() => {
                                     const baseUrl = process.env.NEXT_PUBLIC_API_URL || "";
                                     window.open(`${baseUrl}/uploads/${h.invoiceFile}`, "_blank", "noopener,noreferrer");
                                   }} 
                                   className="bg-sky-50 text-sky-600 px-3 py-1.5 rounded-lg text-xs font-bold hover:bg-sky-100 transition-colors flex items-center gap-1.5"
                                   title="Preview Invoice File"
                                 >
                                   <FileText size={13} /> File
                                 </button>
                               )}
                               {h.status === 0 ? (
                                 <>
                                    <button onClick={() => loadSpecificDraft(h.stockInId)} className="bg-indigo-50 text-indigo-600 px-3 py-1.5 rounded-lg text-xs font-bold hover:bg-indigo-100 transition-colors" title="Edit Draft">Edit</button>
                                    <button onClick={() => handleDeleteDraft(h.stockInId)} className="bg-red-50 text-red-600 px-3 py-1.5 rounded-lg text-xs font-bold hover:bg-red-100 transition-colors" title="Delete Draft">Del</button>
                                 </>
                               ) : (
                                  <>
                                  {h.isDue && canDue ? (
                                    <button onClick={() => { setDueBillTarget(h); setDueBillForm({ vendorId: "", invoiceNo: "", invoiceDate: "", invoiceFile: h.invoiceFile || "" }); }} className="bg-amber-500 text-white px-3 py-1.5 rounded-lg text-xs font-bold hover:bg-amber-600 transition-colors" title="Add purchase bill details">Add Bill</button>
                                  ) : null}
                                  <button onClick={() => loadSpecificDraft(h.stockInId)} className="bg-emerald-50 text-emerald-700 px-4 py-1.5 rounded-lg text-xs font-black hover:bg-emerald-100 transition-all border border-emerald-100 flex items-center gap-2">
                                    <CheckCircle2 size={14} /> View Details
                                  </button>
                                  </>
                               )}
                             </div>
                          </td>
                       </tr>
                      );
                    })}
                     {historyItems.length === 0 && (
                        <tr><td colSpan="9" className="p-6"><EmptyState icon={FileDown} title="No records found" hint={dayFilter !== "all" ? "Try a different date range" : "Nothing here yet"} actionLabel={dayFilter !== "all" ? "Clear date filter" : undefined} onAction={dayFilter !== "all" ? clearDateFilter : undefined} /></td></tr>
                     )}
                  </tbody>
               </table>
            </div>

            {/* Pagination Controls */}
            {totalRecords > 0 && (
              <Pagination currentPage={currentPage} pageSize={pageSize} totalRecords={totalRecords} onPageChange={setCurrentPage} onPageSizeChange={(n) => { setPageSize(n); setCurrentPage(1); }} />
            )}
         </div>
      </div>
      )}

      {/* MODAL: ADD VENDOR */}
      {createItemName !== null && (
        <QuickCreateItem
          initialName={createItemName}
          onClose={() => setCreateItemName(null)}
          onCreated={(variantData) => { setCreateItemName(null); handleItemSearchSelect(variantData); }}
        />
      )}

      {showAddVendor && (
         <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4 z-50">
            <div className="bg-white rounded-2xl p-6 w-full max-w-sm shadow-xl animate-in fade-in zoom-in-95 duration-200">
               <h3 className="text-lg font-black text-slate-800 mb-4 flex items-center gap-2">
                 <Store className="text-indigo-600" /> Quick Add Vendor
               </h3>
               <label className="block text-xs font-bold text-slate-500 uppercase mb-2">Firm Name *</label>
               <input 
                 autoFocus
                 type="text"
                 className="w-full border border-slate-300 focus:border-indigo-500 rounded-xl px-4 py-3 outline-none text-slate-800 font-medium shadow-sm mb-6"
                 value={newVendorFirmName}
                 onChange={(e) => setNewVendorFirmName(e.target.value)}
                 onKeyDown={(e) => { if(e.key === "Enter") handleSaveVendorPopup(); }}
               />
               <div className="flex justify-end gap-3">
                  <button onClick={() => setShowAddVendor(false)} className="px-5 py-2 font-bold text-slate-600 hover:bg-slate-100 rounded-xl transition-all">Cancel</button>
                  <button onClick={handleSaveVendorPopup} className="bg-indigo-600 hover:bg-indigo-700 text-white px-6 py-2 rounded-xl text-sm font-bold shadow-md shadow-indigo-200">Save Vendor</button>
               </div>
            </div>
         </div>
      )}

      <StockInModals
        {...{
          autoSaveDraft, barcodeVariants, batchCarePack, batchCarePackPrice, currentScannedBarcode, godowns,
          handleDeleteSerial, handleSerialInputChange, handleSerialInputKeyDown,
          isFinalized, previewFileUrl, processUnitSelection, processVariantSelection,
          saveSerialNumbersClick, serialNumbersToSave, serialPopupIndex, setBatchCarePack, setBatchCarePackPrice,
          setPendingVariantData, setShowInvoicePreview, setShowSerialModal,
          setShowUnitModal, setShowVariantModal, setStockItems, showInvoicePreview,
          showSerialModal, showUnitModal, showVariantModal, stockItems, units,
        }}
      />

      {dueBillTarget && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/40 p-4">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-md p-6">
            <h3 className="text-lg font-black text-slate-800 mb-1">Add Purchase Bill Details</h3>
            <p className="text-xs text-slate-500 mb-4">Stock is already in inventory. Enter the bill to remove it from the Due list.</p>
            <label className="block text-xs font-bold text-slate-500 uppercase mb-1">Vendor *</label>
            <select value={dueBillForm.vendorId} onChange={(e) => setDueBillForm({ ...dueBillForm, vendorId: e.target.value })} className="w-full border border-slate-300 rounded-xl px-3 py-2 mb-3 text-sm">
              <option value="">Select Vendor</option>
              {vendors.map(v => (<option key={v.vendorId} value={v.vendorId}>{v.vendorFirmName}</option>))}
            </select>
            <label className="block text-xs font-bold text-slate-500 uppercase mb-1">Invoice No *</label>
            <input value={dueBillForm.invoiceNo} onChange={(e) => setDueBillForm({ ...dueBillForm, invoiceNo: e.target.value })} className="w-full border border-slate-300 rounded-xl px-3 py-2 mb-3 text-sm font-mono" />
            <label className="block text-xs font-bold text-slate-500 uppercase mb-1">Invoice Date *</label>
            <input type="date" value={dueBillForm.invoiceDate} onChange={(e) => setDueBillForm({ ...dueBillForm, invoiceDate: e.target.value })} className="w-full border border-slate-300 rounded-xl px-3 py-2 mb-3 text-sm" />
            <label className="block text-xs font-bold text-slate-500 uppercase mb-1">Bill File (optional)</label>
            <div className="flex items-center gap-2 mb-5">
              <input readOnly value={dueBillForm.invoiceFile || ""} placeholder="No file attached" className="flex-1 bg-slate-100 border border-slate-300 rounded-xl px-3 py-2 text-xs text-slate-500 truncate outline-none" />
              {dueBillForm.invoiceFile && (
                <button type="button" onClick={() => { const baseUrl = process.env.NEXT_PUBLIC_API_URL || ""; window.open(`${baseUrl}/uploads/${dueBillForm.invoiceFile}`, "_blank", "noopener,noreferrer"); }} className="bg-indigo-50 text-indigo-600 p-2.5 rounded-xl hover:bg-indigo-100" title="View file"><FileText size={16} /></button>
              )}
              <button type="button" onClick={handleDueFilePick} disabled={uploadingDueFile} className="bg-slate-800 text-white p-2.5 rounded-xl hover:bg-slate-700 disabled:opacity-50" title="Upload bill">
                {uploadingDueFile ? <Loader2 size={16} className="animate-spin" /> : <Upload size={16} />}
              </button>
            </div>
            <div className="flex justify-end gap-2">
              <button onClick={() => setDueBillTarget(null)} className="px-4 py-2 rounded-xl text-sm font-bold bg-slate-100 text-slate-700 hover:bg-slate-200">Cancel</button>
              <button onClick={handleSaveDueBill} disabled={savingDueBill} className="px-4 py-2 rounded-xl text-sm font-bold bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50">{savingDueBill ? "Saving..." : "Save Bill"}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default StockIn;


