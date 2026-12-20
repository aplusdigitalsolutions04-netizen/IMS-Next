"use client";

import api from "@/lib/client/apiClient";

export const contractGroupsService = {
  list: async (companyGuid) => (await api.get(`/contract-groups?_t=${Date.now()}${companyGuid ? `&companyGuid=${encodeURIComponent(companyGuid)}` : ""}`)).data,
  summary: async () => (await api.get(`/contract-groups/summary?_t=${Date.now()}`)).data,
  suggest: async (fields, includeSingle = false) => (await api.post("/contract-groups/suggest", { fields, includeSingle })).data.clusters,
  create: async (payload) => (await api.post("/contract-groups", payload)).data,
  get: async (id) => (await api.get(`/contract-groups/${id}?_t=${Date.now()}`)).data,
  update: async (id, data) => (await api.put(`/contract-groups/${id}`, data)).data,
  remove: async (id) => (await api.delete(`/contract-groups/${id}`)).data,
  addSources: async (id, payload) => (await api.post(`/contract-groups/${id}/add`, payload)).data,
  // Groups of the same buyer that can be merged, and the merge itself (people who can see every company).
  mergePreview: async () => (await api.get("/contract-groups/merge")).data.clusters,
  merge: async (payload) => (await api.post("/contract-groups/merge", payload)).data,
  // After a contract is uploaded: the groups it belongs to by their combination.
  matchContract: async (contractGuid) => (await api.post("/contract-groups/match", { contractGuid })).data.groups,
  addClient: async (id) => (await api.post(`/contract-groups/${id}/client`)).data,
  updateRow: async (id, rowId, data) => (await api.put(`/contract-groups/${id}/rows/${rowId}`, data)).data,
  removeRow: async (id, rowId, reason) => (await api.delete(`/contract-groups/${id}/rows/${rowId}`, { data: { reason } })).data,
  includeAgain: async (id, sourceGuid, reason) => (await api.post(`/contract-groups/${id}/add`, { contractGuids: [sourceGuid], orderGuids: [], reason })).data,
  // many rows at once: { action: "status" | "highlight" | "exclude", rowGuids, ... }
  bulkRows: async (id, body) => (await api.post(`/contract-groups/${id}/rows/bulk`, body)).data,
  // commission paid: one payment for several rows, and reverting one row or a whole payment
  pay: async (id, body) => (await api.post(`/contract-groups/${id}/payments`, body)).data,
  revertPayment: async (id, params) => (await api.delete(`/contract-groups/${id}/payments`, { params })).data,
  refreshRow: async (id, rowId) => (await api.post(`/contract-groups/${id}/rows/${rowId}`)).data,
  addStatus: async (data) => (await api.post("/contract-groups/commission-statuses", data)).data,
  updateStatus: async (data) => (await api.put("/contract-groups/commission-statuses", data)).data,
  deleteStatus: async (guid) => (await api.delete(`/contract-groups/commission-statuses?guid=${encodeURIComponent(guid)}`)).data,
  addColumn: async (data) => (await api.post("/contract-groups/columns", data)).data,
  deleteColumn: async (guid) => (await api.delete(`/contract-groups/columns?guid=${encodeURIComponent(guid)}`)).data,
};

export const MATCH_FIELD_OPTIONS = [
  { key: "buyerAddress", label: "Address" },
  { key: "buyerGstin", label: "GSTIN" },
  { key: "buyerEmail", label: "Email ID" },
  { key: "department", label: "Department" },
  { key: "organisation", label: "Organisation" },
  { key: "ministry", label: "Ministry" },
  { key: "buyerPincode", label: "Pincode (from address)" },
  { key: "officeZone", label: "Office / Zone" },
  { key: "buyerContact", label: "Buyer contact no." },
  { key: "consigneeAddress", label: "Consignee address" },
  { key: "consigneeEmail", label: "Consignee email" },
  { key: "consigneeContact", label: "Consignee contact no." },
];
