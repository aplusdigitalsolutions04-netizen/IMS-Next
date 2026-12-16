"use client";

import api from "@/lib/client/apiClient";

const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL || "";
const UPLOADS_BASE_URL = API_BASE_URL.replace(/\/api\/?$/, "").replace(/\/$/, "");

export const dashboardBannerService = {
  urlFor: (filename) => (filename ? `${UPLOADS_BASE_URL}/uploads/${encodeURIComponent(filename)}` : null),
  get: async () => (await api.get(`/dashboard-banner?_t=${Date.now()}`)).data,
  upload: async (file) => {
    const fd = new FormData();
    fd.append("file", file);
    return (await api.post("/dashboard-banner", fd, { headers: { "Content-Type": "multipart/form-data" } })).data;
  },
  saveText: async (title, subtitle) => (await api.put("/dashboard-banner", { title, subtitle })).data,
  saveLayout: async (sections, quickActions) => (await api.put("/dashboard-banner", { sections, quickActions })).data,
  remove: async () => (await api.delete("/dashboard-banner")).data,
};
