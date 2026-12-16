"use client";

import api from "@/lib/client/apiClient";

export const ecomReasonService = {
  list: async ({ deleted = false } = {}) => (await api.get("/ecom/reasons", { params: deleted ? { deleted: 1 } : {} })).data,
  add: async (name) => (await api.post("/ecom/reasons", { name })).data,
  update: async (guid, payload) => (await api.put(`/ecom/reasons/${guid}`, payload)).data,
  remove: async (guid) => (await api.delete(`/ecom/reasons/${guid}`)).data,
  restore: async (guid) => (await api.post(`/ecom/reasons/${guid}/restore`)).data,
  addDefaults: async () => (await api.post("/ecom/reasons/defaults")).data,
};
