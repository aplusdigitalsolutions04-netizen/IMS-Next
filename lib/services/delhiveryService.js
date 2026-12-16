"use client";

import api from "@/lib/client/apiClient";

export const delhiveryService = {
  getConfigStatus: async () => {
    const res = await api.get("/delhivery/config-status");
    return res.data;
  },

  createShipment: async (data) => {
    const res = await api.post("/delhivery/create-shipment", data);
    return res.data;
  },

  getPickupLocations: async (mode = "B2C") => {
    const res = await api.get(`/delhivery/pickup-locations?mode=${mode}`);
    return res.data;
  },

  addPickupLocation: async (name, mode = "B2C") => {
    const res = await api.post("/delhivery/pickup-locations", { name, mode });
    return res.data;
  },

  fetchB2BJob: async (jobId) => {
    const res = await api.get(`/delhivery-b2b/create-shipment?jobId=${encodeURIComponent(jobId)}`);
    return res.data;
  },

  getB2BBalance: async () => {
    const res = await api.get("/delhivery-b2b/balance");
    return res.data;
  },

  estimateB2BFreight: async (data) => {
    const res = await api.post("/delhivery-b2b/freight-estimate", data);
    return res.data;
  },

  trackB2BShipment: async (lrn) => {
    const res = await api.get(`/delhivery-b2b/track?lrn=${encodeURIComponent(lrn)}`);
    return res.data;
  },

  requestB2BPickup: async (data) => {
    const res = await api.post("/delhivery-b2b/pickup-request", data);
    return res.data;
  },

  // size: sm | md | a4 | std for the box labels, or type "lr" for the LR copy PDF
  getB2BLabelBlob: async (lrn, { size = "std", type } = {}) => {
    const q = type === "lr" ? "type=lr" : `size=${size}`;
    const res = await api.get(`/delhivery-b2b/label?lrn=${encodeURIComponent(lrn)}&${q}`, { responseType: "blob" });
    return res.data;
  },

  getLabelBlob: async (waybill, size = "A4") => {
    const res = await api.get(`/delhivery/label?waybill=${encodeURIComponent(waybill)}&size=${size}`, { responseType: "blob" });
    return res.data;
  },

  createB2BShipment: async (data) => {
    const res = await api.post("/delhivery-b2b/create-shipment", data);
    return res.data;
  },

  detectShipmentMode: async (waybill) => {
    const res = await api.get(`/delhivery/detect-mode?waybill=${encodeURIComponent(waybill)}`);
    return res.data;
  },

  cancelShipment: async (waybill) => {
    const res = await api.post("/delhivery/cancel-shipment", { waybill });
    return res.data;
  },

  trackShipment: async (waybill) => {
    const res = await api.get(`/delhivery/track/${encodeURIComponent(waybill)}`);
    return res.data;
  },

  checkPincode: async (data) => {
    const res = await api.post("/delhivery/check-pincode", data);
    return res.data;
  },

  requestPickup: async (data) => {
    const res = await api.post("/delhivery/pickup-request", data);
    return res.data;
  },
};
