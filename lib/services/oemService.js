"use client";

import api from "@/lib/client/apiClient";

export const oemService = {
  getOems: async () => {
    const res = await api.get(`/oem?_t=${new Date().getTime()}`);
    return res.data;
  },

  addOem: async (data) => {
    const res = await api.post("/oem", data);
    return res.data;
  },

  updateOem: async (id, data) => {
    const res = await api.put(`/oem/${id}`, data);
    return res.data;
  },

  // The company names an OEM can belong to
  getCompanies: async () => (await api.get(`/oem-companies?_t=${new Date().getTime()}`)).data,
  addCompany: async (name) => (await api.post("/oem-companies", { name })).data,
  updateCompany: async (id, name) => (await api.put(`/oem-companies/${id}`, { name })).data,
  deleteCompany: async (id) => (await api.delete(`/oem-companies/${id}`)).data,

  deleteOem: async (id) => {
    const res = await api.delete(`/oem/${id}`);
    return res.data;
  },
};
