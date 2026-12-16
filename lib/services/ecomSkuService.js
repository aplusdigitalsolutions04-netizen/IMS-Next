"use client";

import api from "@/lib/client/apiClient";

export const ecomSkuService = {
  list: async ({ q = "", platform = "", link = "", page = 1, pageSize = 25, deleted = false } = {}) => {
    const res = await api.get("/ecom/skus", { params: { q, platform, link, page, pageSize, ...(deleted ? { deleted: 1 } : {}) } });
    return { data: res.data?.data || [], total: res.data?.total || 0, counts: res.data?.counts || { total: 0, unlinked: 0, deleted: 0 } };
  },
  add: async (payload) => (await api.post("/ecom/skus", payload)).data,
  update: async (guid, payload) => (await api.put(`/ecom/skus/${guid}`, payload)).data,
  remove: async (guid) => (await api.delete(`/ecom/skus/${guid}`)).data,
  restore: async (guid) => (await api.post(`/ecom/skus/${guid}/restore`)).data,
  searchVariants: async (q) => {
    const res = await api.get("/ecom/variants", { params: { q } });
    return res.data?.data || [];
  },
};
