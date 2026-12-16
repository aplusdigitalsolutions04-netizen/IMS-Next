"use client";
import React, { useCallback, useEffect, useState } from "react";
import { Globe, Plus, Loader2, Copy, RefreshCw, Trash2, Power } from "lucide-react";
import Swal from "sweetalert2";
import { shopifyService } from "@/lib/services/shopifyService";

const errMsg = (err, fallback) => err?.response?.data?.message || err?.message || fallback;
const copy = (text) => { try { navigator.clipboard.writeText(text); } catch { /* ignore */ } Swal.fire({ toast: true, position: "top-end", icon: "success", title: "Copied", showConfirmButton: false, timer: 1200 }); };

export default function ShopifyStores() {
  const [stores, setStores] = useState([]);
  const [companies, setCompanies] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({ shopDomain: "", storeName: "", companyGuid: "", webhookSecret: "" });
  const endpoint = typeof window !== "undefined" ? `${window.location.origin}/api/external/v1/shopify/orders` : "/api/external/v1/shopify/orders";

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [s, c] = await Promise.all([shopifyService.stores(), shopifyService.companies()]);
      setStores(s.data || []);
      setCompanies(Array.isArray(c) ? c : c.data || c.companies || []);
    } catch (err) {
      Swal.fire("Error", errMsg(err, "Failed to load Shopify stores"), "error");
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { const t = setTimeout(load, 0); return () => clearTimeout(t); }, [load]);

  // back from Shopify's "Allow" page: ?oauth=ok|error&msg=...
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    const st = p.get("oauth");
    if (!st) return;
    Swal.fire(st === "ok" ? "Connected" : "Could not connect", p.get("msg") || "", st === "ok" ? "success" : "error");
    window.history.replaceState({}, "", window.location.pathname);
  }, []);

  const add = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      await shopifyService.addStore(form);
      setForm({ shopDomain: "", storeName: "", companyGuid: "", webhookSecret: "" });
      await load();
    } catch (err) {
      Swal.fire("Error", errMsg(err, "Failed to add store"), "error");
    } finally {
      setSaving(false);
    }
  };

  const act = async (fn, fail) => { try { await fn(); await load(); } catch (err) { Swal.fire("Error", errMsg(err, fail), "error"); } };

  const regenerate = async (s) => {
    const r = await Swal.fire({ title: "Make a new API key?", text: "The old key stops working at once. Give the new key to the Shopify app.", icon: "warning", showCancelButton: true, confirmButtonText: "Make new key" });
    if (r.isConfirmed) act(() => shopifyService.updateStore(s.guid, { regenerateKey: true }), "Failed to make a new key");
  };
  const setSecret = async (s) => {
    const r = await Swal.fire({ title: "Shopify webhook secret", input: "text", inputLabel: "Only needed if Shopify sends its own webhooks (HMAC signed). Leave empty to remove.", showCancelButton: true });
    if (r.isConfirmed) act(() => shopifyService.updateStore(s.guid, { webhookSecret: r.value || "" }), "Failed to save the secret");
  };
  const setToken = async (s) => {
    const r = await Swal.fire({ title: "Shopify Admin API access token", input: "password", inputLabel: "From the Shopify custom app (Admin API access token, starts with shpat_). Needs the write_fulfillments scope. Leave empty to remove.", showCancelButton: true });
    if (r.isConfirmed) act(() => shopifyService.updateStore(s.guid, { accessToken: r.value || "" }), "Failed to save the token");
  };
  const setClient = async (s) => {
    const r = await Swal.fire({
      title: "Shopify app: Client ID + Client secret",
      html: `<div style="text-align:left;font-size:13px"><p style="color:#64748b;margin-bottom:8px">From the app in the Shopify Dev Dashboard (Settings > Credentials). IMS asks Shopify for a token by itself and renews it every day. The app needs the scopes read_orders, write_orders and write_fulfillments. Leave both empty to remove.</p>
        <label for="sc-id" style="font-weight:700">Client ID</label><input id="sc-id" class="swal2-input" style="margin:4px 0 10px;width:100%" value="${String(s.clientId || "").replace(/"/g, "")}" />
        <label for="sc-secret" style="font-weight:700">Client secret</label><input id="sc-secret" type="password" class="swal2-input" style="margin:4px 0;width:100%" placeholder="${s.hasClient ? "saved - type a new one to change" : ""}" autocomplete="off" /></div>`,
      showCancelButton: true, confirmButtonText: "Check & save", focusConfirm: false,
      preConfirm: () => ({ clientId: document.getElementById("sc-id").value, clientSecret: document.getElementById("sc-secret").value }),
    });
    if (r.isConfirmed) act(() => shopifyService.updateStore(s.guid, { clientId: r.value.clientId, clientSecret: r.value.clientSecret }), "Failed to save the credentials");
  };
  // Connect with Shopify: the owner presses Allow once on Shopify's own page and Shopify gives IMS the token
  const connect = async (s) => {
    const redirectUri = `${window.location.origin}/api/shopify/oauth/callback`;
    const r = await Swal.fire({
      title: "Connect with Shopify",
      html: `<div style="text-align:left;font-size:13px"><ol style="margin:0 0 10px 18px;color:#475569;line-height:1.6">
        <li>In the Dev Dashboard, open the app, make a new version and put this address in <b>Redirect URLs</b>:<br/><code style="background:#f1f5f9;padding:2px 6px;border-radius:6px;word-break:break-all">${redirectUri}</code></li>
        <li>In the same version the scopes must be read_orders, write_orders, write_fulfillments. <b>Release</b> it.</li>
        <li>In the app's Settings turn <b>Admin API token expiry</b> off.</li>
        <li>Then enter the Client ID and secret below. Shopify opens: press Allow.</li></ol>
        <label for="oc-id" style="font-weight:700">Client ID</label><input id="oc-id" class="swal2-input" style="margin:4px 0 10px;width:100%" value="${String(s.clientId || "").replace(/"/g, "")}" />
        <label for="oc-secret" style="font-weight:700">Client secret</label><input id="oc-secret" type="password" class="swal2-input" style="margin:4px 0;width:100%" autocomplete="off" /></div>`,
      width: 640, showCancelButton: true, confirmButtonText: "Open Shopify", focusConfirm: false,
      preConfirm: () => ({ clientId: document.getElementById("oc-id").value, clientSecret: document.getElementById("oc-secret").value }),
    });
    if (!r.isConfirmed) return;
    try {
      const res = await shopifyService.startOAuth(s.guid, { ...r.value, origin: window.location.origin });
      // Whoever presses Allow must have access to this Shopify store (owner / staff). If that is not the person using IMS, the link can be sent to the owner:
      // it needs no IMS login and works for 20 minutes; IMS saves the token by itself when Allow is pressed.
      const go = await Swal.fire({
        title: "Allow the app on Shopify",
        html: '<div style="text-align:left;font-size:13px;color:#475569">Shopify asks the <b>owner or a staff member of the store</b> to press Allow once. If that is you, open it now. If someone else holds the Shopify access, copy the link and send it to them: it needs no IMS login and is valid for 20 minutes.</div>',
        showCancelButton: true, showDenyButton: true, confirmButtonText: "Open Shopify now", denyButtonText: "Copy link for the owner", cancelButtonText: "Close",
      });
      if (go.isConfirmed) window.location.href = res.url;
      else if (go.isDenied) { try { await navigator.clipboard.writeText(res.url); Swal.fire({ toast: true, position: "top-end", icon: "success", title: "Link copied. Valid for 20 minutes.", showConfirmButton: false, timer: 2600 }); } catch { Swal.fire("Copy this link", res.url, "info"); } }
    } catch (err) { Swal.fire("Error", errMsg(err, "Could not start the connection"), "error"); }
  };
  const remove = async (s) => {
    const r = await Swal.fire({ title: `Delete ${s.shopDomain}?`, icon: "warning", showCancelButton: true, confirmButtonText: "Delete" });
    if (r.isConfirmed) act(() => shopifyService.removeStore(s.guid), "Failed to delete store");
  };

  return (
    <div className="p-4 md:p-6 space-y-4">
      <div className="flex items-center gap-3">
        <div className="w-10 h-10 rounded-xl bg-emerald-100 flex items-center justify-center"><Globe size={20} className="text-emerald-600" /></div>
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-slate-800">Shopify Stores</h1>
          <p className="text-xs text-slate-500">Each store sends its orders to the company chosen here. Orders first land in Shopify Orders (inbox).</p>
        </div>
      </div>

      <div className="border border-slate-200 rounded-2xl bg-white p-4 space-y-2">
        <p className="text-xs font-bold text-slate-500 uppercase tracking-wider">Endpoint to give the Shopify app</p>
        <div className="flex items-center gap-2">
          <code className="flex-1 px-3 py-2 text-xs bg-slate-100 rounded-lg break-all">POST {endpoint}</code>
          <button onClick={() => copy(endpoint)} className="p-2 text-slate-500 hover:text-slate-800"><Copy size={15} /></button>
        </div>
        <p className="text-xs text-slate-500">Send the store&apos;s API key in the <code>x-api-key</code> header, and <code>shopDomain</code> in the JSON body.</p>
      </div>

      <form onSubmit={add} className="grid grid-cols-1 md:grid-cols-5 gap-2 border border-slate-200 rounded-2xl bg-white p-4">
        <input value={form.shopDomain} onChange={(e) => setForm({ ...form, shopDomain: e.target.value })} placeholder="mystore.myshopify.com" className="px-3 py-2 text-sm border border-slate-300 rounded-lg" />
        <input value={form.storeName} onChange={(e) => setForm({ ...form, storeName: e.target.value })} placeholder="Store name (optional)" className="px-3 py-2 text-sm border border-slate-300 rounded-lg" />
        <select value={form.companyGuid} onChange={(e) => setForm({ ...form, companyGuid: e.target.value })} className="px-3 py-2 text-sm border border-slate-300 rounded-lg">
          <option value="">Company for these orders…</option>
          {companies.map((c) => <option key={c.guid} value={c.guid}>{c.name}</option>)}
        </select>
        <input value={form.webhookSecret} onChange={(e) => setForm({ ...form, webhookSecret: e.target.value })} placeholder="Webhook secret (optional)" className="px-3 py-2 text-sm border border-slate-300 rounded-lg" />
        <button type="submit" disabled={saving || !form.shopDomain.trim() || !form.companyGuid} className="flex items-center justify-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-emerald-600 rounded-lg hover:bg-emerald-700 disabled:opacity-50">
          {saving ? <Loader2 size={14} className="animate-spin" /> : <Plus size={16} />} Add store
        </button>
      </form>

      <div className="border border-slate-200 rounded-2xl overflow-hidden bg-white shadow-sm divide-y divide-slate-100">
        {loading ? <div className="p-8 text-center text-slate-400"><Loader2 className="inline animate-spin" size={18} /></div>
          : stores.length === 0 ? <div className="p-8 text-center text-sm text-slate-400">No Shopify store added yet.</div>
          : stores.map((s) => (
            <div key={s.guid} className="p-4 space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-bold text-slate-800">{s.storeName || s.shopDomain}</span>
                <span className="text-xs text-slate-500">{s.shopDomain}</span>
                <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${s.isActive ? "bg-emerald-100 text-emerald-700" : "bg-slate-200 text-slate-600"}`}>{s.isActive ? "ON" : "OFF"}</span>
                <span className="text-xs text-slate-500">→ <b>{s.companyName || "unknown company"}</b></span>
                <span className="text-xs text-slate-400 ml-auto">{s.orderCount} orders{s.lastOrderAt ? ` · last ${new Date(s.lastOrderAt).toLocaleString()}` : ""}</span>
              </div>
              <div className="flex items-center gap-2">
                <code className="flex-1 px-3 py-1.5 text-xs bg-slate-100 rounded-lg break-all">{s.apiKey}</code>
                <button title="Copy key" onClick={() => copy(s.apiKey)} className="p-1.5 text-slate-500 hover:text-slate-800"><Copy size={14} /></button>
                <button title="Make a new key" onClick={() => regenerate(s)} className="p-1.5 text-slate-500 hover:text-slate-800"><RefreshCw size={14} /></button>
              </div>
              <div className="flex flex-wrap gap-2 text-xs">
                <button onClick={() => act(() => shopifyService.updateStore(s.guid, { isActive: !s.isActive }), "Failed to update")} className="flex items-center gap-1 px-2.5 py-1 border border-slate-300 rounded-lg hover:bg-slate-50"><Power size={12} /> {s.isActive ? "Switch off" : "Switch on"}</button>
                <div className={`w-full text-[11px] font-semibold ${s.pollError || !s.hasToken ? "text-rose-600" : "text-slate-500"}`}>Auto fetch of orders: {!s.hasToken ? "not working - no Admin API access (Connect with Shopify)" : s.pollError ? `problem - ${s.pollError}` : s.lastPollAt ? `working, last looked ${new Date(s.lastPollAt).toLocaleString()}` : "waiting for the first round (every minute)"}</div>
                <button onClick={() => setSecret(s)} className="px-2.5 py-1 border border-slate-300 rounded-lg hover:bg-slate-50">Webhook secret: {s.hasSecret ? "set" : "not set"}</button>
                <button onClick={() => setToken(s)} className="px-2.5 py-1 border border-slate-300 rounded-lg hover:bg-slate-50">Admin API token: {s.hasToken && !s.hasClient ? "set" : "not set"}</button>
                <button onClick={() => connect(s)} className="px-2.5 py-1 border border-emerald-300 text-emerald-700 rounded-lg hover:bg-emerald-50">Connect with Shopify (Allow once)</button>
                <button onClick={() => setClient(s)} className="px-2.5 py-1 border border-indigo-300 text-indigo-700 rounded-lg hover:bg-indigo-50">Client ID + secret (recommended): {s.hasClient ? "set" : "not set"}</button>
                <button onClick={() => remove(s)} className="flex items-center gap-1 px-2.5 py-1 border border-red-200 text-red-600 rounded-lg hover:bg-red-50"><Trash2 size={12} /> Delete</button>
              </div>
            </div>
          ))}
      </div>
    </div>
  );
}
