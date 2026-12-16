"use client";

import api from "@/lib/client/apiClient";

export const contractWorkflowService = {
  getConfig: async () => (await api.get("/contract-workflow/config")).data,
  saveConfig: async (stages, orderTaskAssigneeGuid, extra = {}) => (await api.put("/contract-workflow/config", { stages, orderTaskAssigneeGuid: orderTaskAssigneeGuid || null, ...extra })).data,
  list: async (scope) => (await api.get(`/contract-workflow?scope=${scope}&_t=${Date.now()}`)).data,
  get: async (id) => (await api.get(`/contract-workflow/${id}?_t=${Date.now()}`)).data,
  mailDraft: async (id) => (await api.get(`/contract-workflow/${id}/mail-draft`)).data,
  bookingSetup: async (id) => (await api.get(`/contract-workflow/${id}/booking-setup`)).data,
  labelBlob: async (id, awb) => (await api.get(`/contract-workflow/${id}/label?awb=${encodeURIComponent(awb)}`, { responseType: "blob" })).data,
  orderStages: async () => (await api.get(`/contract-workflow/order-stages?_t=${Date.now()}`)).data,
  saveOrderStages: async (settings) => (await api.put("/contract-workflow/order-stages", settings)).data,
  uploadDocument: async (id, file) => {
    const fd = new FormData();
    fd.append("file", file);
    return (await api.post(`/contract-workflow/${id}/documents`, fd, { headers: { "Content-Type": "multipart/form-data" } })).data;
  },
  deleteDocument: async (id, docId) => (await api.delete(`/contract-workflow/${id}/documents?docId=${encodeURIComponent(docId)}`)).data,
  report: async (params) => (await api.get("/contract-workflow/report", { params })).data,
  act: async (id, body) => (await api.post(`/contract-workflow/${id}`, body)).data,
};
