"use client";

import api from "@/lib/client/apiClient";

export const installerService = {
  list: async () => (await api.get(`/installers?_t=${Date.now()}`)).data, // { data, columns }
  work: async (id) => (await api.get(`/installers/${id}/work?_t=${Date.now()}`)).data, // { summary, jobs, addresses, states }
  add: async (body) => (await api.post("/installers", body)).data,
  update: async (id, body) => (await api.put(`/installers/${id}`, body)).data,
  remove: async (id) => (await api.delete(`/installers/${id}`)).data,
  addColumn: async (body) => (await api.post("/installer-columns", body)).data,
  updateColumn: async (id, body) => (await api.put(`/installer-columns/${id}`, body)).data,
  removeColumn: async (id) => (await api.delete(`/installer-columns/${id}`)).data,
};
