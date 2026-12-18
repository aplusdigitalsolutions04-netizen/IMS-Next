"use client";

import api from "@/lib/client/apiClient";

export const loginOtpSettingsService = {
  get: async () => {
    const res = await api.get("/admin/login-otp-settings");
    return res.data;
  },

  accounts: async () => {
    const res = await api.get("/admin/login-otp-settings/accounts");
    return res.data?.data || [];
  },

  addAccount: async (account) => {
    const res = await api.post("/admin/login-otp-settings/accounts", account);
    return res.data;
  },

  save: async (settings) => {
    const res = await api.put("/admin/login-otp-settings", settings);
    return res.data;
  },
};
