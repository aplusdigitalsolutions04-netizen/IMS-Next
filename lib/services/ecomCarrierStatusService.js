"use client";

import api from "@/lib/client/apiClient";

export const ecomCarrierStatusService = {
  list: async ({ deleted = false } = {}) => (await api.get("/ecom/carrier-statuses", { params: deleted ? { deleted: 1 } : {} })).data,
  add: async (name) => (await api.post("/ecom/carrier-statuses", { name })).data,
  update: async (guid, payload) => (await api.put(`/ecom/carrier-statuses/${guid}`, payload)).data,
  remove: async (guid) => (await api.delete(`/ecom/carrier-statuses/${guid}`)).data,
  restore: async (guid) => (await api.post(`/ecom/carrier-statuses/${guid}/restore`)).data,
  // { data: [{code, name}] active ones for the dropdown, all: { code: name } }
  options: async () => (await api.get("/ecom/carrier-status-options")).data,
};
