"use client";

import api from "@/lib/client/apiClient";

export const shopifyService = {
  stores: async () => (await api.get("/shopify/stores")).data,
  addStore: async (payload) => (await api.post("/shopify/stores", payload)).data,
  updateStore: async (guid, payload) => (await api.put(`/shopify/stores/${guid}`, payload)).data,
  removeStore: async (guid) => (await api.delete(`/shopify/stores/${guid}`)).data,
  companies: async () => (await api.get("/companies")).data,
  orders: async (params = {}) => (await api.get("/shopify/orders", { params })).data,
  orderDetail: async (guid) => (await api.get(`/shopify/orders/${guid}`)).data.data,
  searchVariants: async (q) => (await api.get("/shopify/variants", { params: { q } })).data.data || [],
  fetchOld: async (payload) => (await api.post("/shopify/orders/fetch", payload, { timeout: 180000 })).data,
  startOAuth: async (guid, payload) => (await api.post(`/shopify/stores/${guid}/oauth`, payload)).data,
  serials: async (guid, variantId, q = "") => (await api.get(`/shopify/orders/${guid}/serials`, { params: { variantId, q } })).data.data || [],
  label: async (guid) => (await api.get(`/shopify/orders/${guid}/label`, { responseType: "blob" })).data,
  createOrder: async (payload) => (await api.post("/shopify/orders", payload)).data,
  courierOptions: async (delhiveryAccount) => (await api.get("/shopify/orders/couriers", { params: delhiveryAccount ? { delhiveryAccount } : {} })).data,
  actOnOrder: async (guid, payload) => (await api.patch(`/shopify/orders/${guid}`, payload)).data,
};
