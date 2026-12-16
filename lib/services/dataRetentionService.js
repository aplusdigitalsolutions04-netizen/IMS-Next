"use client";

import api from "@/lib/client/apiClient";

export const dataRetentionService = {
  get: async () => (await api.get("/admin/data-retention")).data,
  save: async (days) => (await api.put("/admin/data-retention", days)).data,
  runNow: async () => (await api.post("/admin/data-retention/run")).data,
};
