"use client";

import api from "@/lib/client/apiClient";

export const orderTimelineService = {
  list: async ({ q = "", platform = "", page = 1, pageSize = 25 } = {}) => (await api.get("/order-timeline", { params: { q, platform, page, pageSize } })).data,
  get: async (source, guid) => (await api.get(`/order-timeline/${source}/${guid}`)).data,
};
