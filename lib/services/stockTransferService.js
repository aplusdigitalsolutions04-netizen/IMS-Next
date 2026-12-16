"use client";

import api from "@/lib/client/apiClient";

export const stockTransferService = {
  list: async ({ dir = "out", status = "", q = "", deleted = false, page = 1, pageSize = 20 } = {}) => (await api.get("/stock-transfers", { params: { dir, status, q, page, pageSize, ...(deleted ? { deleted: 1 } : {}) } })).data,
  remove: async (id) => (await api.delete(`/stock-transfers/${id}`)).data,
  restore: async (id) => (await api.post(`/stock-transfers/${id}/restore`)).data,
  get: async (id) => (await api.get(`/stock-transfers/${id}`)).data.data,
  companies: async () => (await api.get("/stock-transfers/companies")).data.data,
  searchItems: async (q) => (await api.get("/stock-transfers/items", { params: { q } })).data.data,
  serialLookup: async (q) => (await api.get("/stock-transfers/serial-lookup", { params: { q } })).data.serials,
  serials: async (itemVariantId) => (await api.get("/stock-transfers/serials", { params: { itemVariantId } })).data.data,
  create: async (payload) => (await api.post("/stock-transfers", payload)).data,
  update: async (id, payload) => (await api.put(`/stock-transfers/${id}`, payload)).data,
  send: async (id) => (await api.post(`/stock-transfers/${id}/send`)).data,
  cancel: async (id) => (await api.post(`/stock-transfers/${id}/cancel`)).data,
  // form: FormData with invoiceNo, invoiceDate, prices (JSON) and the files invoice / challan / ewayBill
  bill: async (id, form) => (await api.post(`/stock-transfers/${id}/bill`, form, { headers: { "Content-Type": "multipart/form-data" } })).data,
  // Reads the invoice file: { invoice, checks: { buyer, seller, expected }, itemMatches }
  readInvoice: async (id, file) => {
    const form = new FormData();
    form.append("file", file);
    return (await api.post(`/stock-transfers/${id}/read-invoice`, form, { headers: { "Content-Type": "multipart/form-data" } })).data;
  },
  approve: async (id, payload) => (await api.post(`/stock-transfers/${id}/approve`, payload)).data,
  reject: async (id, reason) => (await api.post(`/stock-transfers/${id}/reject`, { reason })).data,
};
