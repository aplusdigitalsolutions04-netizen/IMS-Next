"use client";

import api from "@/lib/client/apiClient";

export const ecomOrderService = {
  // ---- uploads
  uploadFiles: async (files) => {
    const form = new FormData();
    for (const f of files) form.append("files", f);
    const res = await api.post("/ecom/uploads", form, { headers: { "Content-Type": "multipart/form-data" } });
    return res.data?.results || [];
  },
  listUploads: async ({ scope = "active", page = 1, pageSize = 20 } = {}) => {
    const res = await api.get("/ecom/uploads", { params: { scope, page, pageSize } });
    return res.data;
  },
  // Opens the uploaded file through the API with the user's token (a plain link would not carry it).
  openFile: async (guid, { download = false } = {}) => {
    const res = await api.get(`/ecom/uploads/${guid}/content`, { params: download ? { download: 1 } : {}, responseType: "blob" });
    const url = URL.createObjectURL(res.data);
    if (download) {
      const a = document.createElement("a");
      a.href = url;
      a.download = "";
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    } else {
      window.open(url, "_blank");
    }
  },

  // ---- orders
  listOrders: async ({ q = "", status = "", page = 1, pageSize = 25, deleted = false, upload = "" } = {}) => {
    const res = await api.get("/ecom/orders", { params: { q, status, page, pageSize, ...(deleted ? { deleted: 1 } : {}), ...(upload ? { upload } : {}) } });
    return res.data;
  },
  getOrder: async (guid) => (await api.get(`/ecom/orders/${guid}`)).data,
  updateOrder: async (guid, payload) => (await api.patch(`/ecom/orders/${guid}`, payload)).data,
  // Soft delete: hidden, not removed. A stocked-out order has its stock put back first. Restore brings it back.
  deleteOrder: async (guid) => (await api.delete(`/ecom/orders/${guid}`)).data,
  restoreOrder: async (guid) => (await api.post(`/ecom/orders/${guid}/restore`)).data,
  deleteUpload: async (guid) => (await api.delete(`/ecom/uploads/${guid}`)).data,
  restoreUpload: async (guid) => (await api.post(`/ecom/uploads/${guid}/restore`)).data,
  deleteReturn: async (guid) => (await api.delete(`/ecom/returns/${guid}`)).data,
  restoreReturn: async (guid) => (await api.post(`/ecom/returns/${guid}/restore`)).data,
  // The order's own pages (label + invoice), cut out of the uploaded file and kept.
  orderDocs: async (guid) => (await api.get(`/ecom/orders/${guid}/documents`)).data?.data || [],
  orderDocBlob: async (docGuid) => {
    const res = await api.get(`/ecom/documents/${docGuid}`, { responseType: "blob" });
    return { url: URL.createObjectURL(res.data), mime: res.data.type || "application/pdf" };
  },
  skuOptions: async () => (await api.get("/ecom/sku-options")).data?.data || [],

  // ---- stock out
  reasonOptions: async () => (await api.get("/ecom/reason-options")).data?.data || [],
  availableSerials: async (variantId, q = "") => (await api.get("/ecom/serials", { params: { variantId, q } })).data?.data || [],
  stockOut: async (orderGuid, items) => (await api.post(`/ecom/orders/${orderGuid}/stock-out`, { items })).data,
  correctStockOut: async (orderGuid, items) => (await api.post(`/ecom/orders/${orderGuid}/correct`, { items })).data,
  reopenWindow: async (orderGuid) => (await api.post(`/ecom/orders/${orderGuid}/reopen`)).data,

  // ---- pick list, scan, timeline
  pickList: async (scope = "pending", q = "") => (await api.get("/ecom/picklist", { params: { scope, ...(q ? { q } : {}) } })).data,
  // Labels of the pick list's orders as one PDF in pick-list order. Resolves {url, count, missing}.
  pickListLabels: async (scope, pages, q = "") => {
    const res = await api.get("/ecom/picklist/labels", { params: { scope, pages, ...(q ? { q } : {}) }, responseType: "blob" });
    return { url: URL.createObjectURL(res.data), count: Number(res.headers["x-labels-count"]) || 0, missing: Number(res.headers["x-labels-missing"]) || 0 };
  },
  scan: async (code) => (await api.get("/ecom/scan", { params: { code } })).data,
  timeline: async (orderGuid) => (await api.get(`/ecom/orders/${orderGuid}/timeline`)).data,

  // ---- returns
  listReturns: async ({ q = "", status = "", page = 1, pageSize = 25, deleted = false } = {}) => (await api.get("/ecom/returns", { params: { q, status, page, pageSize, ...(deleted ? { deleted: 1 } : {}) } })).data,
  getReturn: async (guid) => (await api.get(`/ecom/returns/${guid}`)).data,
  registerReturn: async (payload) => (await api.post("/ecom/returns", payload)).data,
  updateReturn: async (guid, payload) => (await api.patch(`/ecom/returns/${guid}`, payload)).data,
  receiveReturn: async (guid, payload) => (await api.post(`/ecom/returns/${guid}/receipts`, payload)).data,
  inspectReceipt: async (receiptGuid, payload) => (await api.put(`/ecom/returns/receipts/${receiptGuid}/inspection`, payload)).data,
  attachToReturn: async (guid, files, receiptGuid) => {
    const form = new FormData();
    for (const f of files) form.append("files", f);
    if (receiptGuid) form.append("receiptGuid", receiptGuid);
    return (await api.post(`/ecom/returns/${guid}/attachments`, form, { headers: { "Content-Type": "multipart/form-data" } })).data;
  },
  openAttachment: async (attachmentGuid) => {
    const res = await api.get(`/ecom/returns/attachments/${attachmentGuid}`, { responseType: "blob" });
    window.open(URL.createObjectURL(res.data), "_blank");
  },
};
