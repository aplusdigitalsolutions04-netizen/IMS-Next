"use client";

import api from "@/lib/client/apiClient";

export const loginOtpSettingsService = {
  get: async () => {
    const res = await api.get("/admin/login-otp-settings");
    return res.data;
  },

  save: async (settings) => {
    const res = await api.put("/admin/login-otp-settings", settings);
    return res.data;
  },
};
