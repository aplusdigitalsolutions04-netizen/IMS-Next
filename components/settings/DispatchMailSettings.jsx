"use client";
import React, { useCallback, useEffect, useState } from "react";
import { Truck, Loader2, Plus, Trash2, ToggleLeft, ToggleRight, ShieldCheck, Mail, Pencil, Check, X } from "lucide-react";
import Swal from "sweetalert2";
import api from "@/lib/client/apiClient";
import { getStoredUser } from "@/lib/client/auth";

const errMsg = (err, fallback) => err?.response?.data?.message || err?.message || fallback;
const inp = "w-full px-3 py-2 text-sm border border-slate-300 rounded-lg outline-none focus:ring-2 focus:ring-indigo-500";

// Settings of the mails that become due when an order is dispatched (they are never sent by themselves:
// they wait in the order's Email tab until someone previews and sends them).
export default function DispatchMailSettings() {
  const user = getStoredUser();
  const isAdmin = user?.role?.toLowerCase() === "admin";
  const canDelete = isAdmin || !!user?.allow_delete_emailTemplates;

  const [data, setData] = useState({ platforms: [], rules: [], brands: [], templates: [] });
  const [loading, setLoading] = useState(true);
  const [savingPlatform, setSavingPlatform] = useState(null);
  const [form, setForm] = useState({ brand: "", toAddress: "", ccAddress: "", templateGuid: "" });
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(null); // { guid, toAddress, ccAddress }

  const load = useCallback(async () => {
    try {
      setData((await api.get("/dispatch-mail-settings")).data);
    } catch (err) {
      Swal.fire("Error", errMsg(err, "Could not load the settings"), "error");
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { const t = setTimeout(load, 0); return () => clearTimeout(t); }, [load]);

  // field: "clientTracking" | "warrantyMail" | "deliveredMail"
  const togglePlatform = async (p, field) => {
    setSavingPlatform(`${p.name}|${field}`);
    try {
      await api.put("/dispatch-mail-settings", { platforms: [{ name: p.name, [field]: !p[field] }] });
      await load();
    } catch (err) {
      Swal.fire("Error", errMsg(err, "Could not save"), "error");
    } finally {
      setSavingPlatform(null);
    }
  };

  const addRule = async (e) => {
    e.preventDefault();
    setAdding(true);
    try {
      await api.post("/dispatch-mail-settings/rules", form);
      setForm({ brand: "", toAddress: "", ccAddress: "", templateGuid: "" });
      await load();
    } catch (err) {
      Swal.fire("Could not add the rule", errMsg(err, "Failed"), "error");
    } finally {
      setAdding(false);
    }
  };

  const patchRule = async (guid, payload, okText) => {
    try {
      await api.put(`/dispatch-mail-settings/rules/${guid}`, payload);
      if (okText) Swal.fire({ toast: true, position: "top-end", icon: "success", title: okText, showConfirmButton: false, timer: 1400 });
      setEditing(null);
      await load();
    } catch (err) {
      Swal.fire("Error", errMsg(err, "Could not save"), "error");
    }
  };

  const removeRule = async (r) => {
    const ok = await Swal.fire({ title: `Delete the ${r.brand} rule?`, text: "Orders already waiting for this mail keep their task, but it will say the rule is gone and cannot be sent.", icon: "warning", showCancelButton: true, confirmButtonText: "Delete", confirmButtonColor: "#dc2626" });
    if (!ok.isConfirmed) return;
    try { await api.delete(`/dispatch-mail-settings/rules/${r.guid}`); await load(); } catch (err) { Swal.fire("Error", errMsg(err, "Could not delete"), "error"); }
  };

  const usedBrands = new Set(data.rules.map((r) => r.brand.toLowerCase()));
  const freeBrands = data.brands.filter((b) => !usedBrands.has(b.toLowerCase()));

  return (
    <div className="p-4 md:p-6 space-y-5">
      <style>{`@keyframes dmRise{from{opacity:0;transform:translateY(10px)}to{opacity:1;transform:none}}.dm-rise{animation:dmRise .4s ease both}`}</style>
      <div className="flex items-center gap-4 rounded-2xl border border-slate-200 bg-white px-5 py-4 shadow-sm">
        <div className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-indigo-600 text-white"><Truck size={20} /></div>
        <div>
          <h1 className="text-lg font-bold text-slate-900 leading-tight">Dispatch mails</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            When an order is dispatched (courier and tracking ID saved), the mails below become due on the order. <b>Nothing is sent by itself</b>: open the order&apos;s Email tab, check the preview and press Send.
          </p>
        </div>
      </div>

      {loading ? (
        <div className="p-12 text-center text-slate-400"><Loader2 className="inline animate-spin" size={22} /></div>
      ) : (
        <>
          <section className="dm-rise bg-white border border-slate-200 rounded-2xl shadow-sm p-5">
            <h2 className="text-base font-bold text-slate-800 flex items-center gap-2"><Mail size={16} className="text-indigo-600" /> Which platforms get dispatch mails</h2>
            <p className="text-xs text-slate-500 mt-1 mb-3">
              You decide, for each platform of this company, whether a mail is made when its orders are dispatched. A platform you leave off gets no mail at all.
              <b> Client tracking mail</b> sends the client the courier, tracking ID and tracking link (the link of each courier is set in <b>Delivery Partner Master</b>; the wording is the email template <b>Dispatch Tracking</b>).
              <b> Warranty mail</b> follows the brand rules below. <b>Delivered mail</b> tells the client the order is delivered: it is made the moment the order is marked Delivered (by hand or by the courier tracking), the wording is the email template <b>Order Delivered</b>, and it is sent after a preview like the others. A platform added later starts with both off until you switch them on here.
            </p>
            <div className="overflow-x-auto border border-slate-200 rounded-xl">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-[11px] font-medium text-slate-500 uppercase tracking-wide">
                  <tr>
                    <th className="py-2.5 px-3 text-center w-14">#</th>
                    <th className="text-left px-3 py-2.5">Platform</th>
                    <th className="text-center px-3 py-2.5">Client tracking mail</th>
                    <th className="text-center px-3 py-2.5">Warranty mail</th>
                    <th className="text-center px-3 py-2.5">Delivered mail</th>
                  </tr>
                </thead>
                <tbody>
                  {data.platforms.length === 0 && <tr><td colSpan={5} className="px-3 py-8 text-center text-slate-400">No selling platform yet.</td></tr>}
                  {data.platforms.map((p, n) => (
                    <tr key={p.name} className="border-t border-slate-100 transition-colors hover:bg-slate-50/70">
                      <td className="px-3 py-2.5 text-xs font-semibold text-slate-400 text-center">{n + 1}</td>
                      <td className="px-3 py-2.5 font-semibold text-slate-700">{p.name}</td>
                      {["clientTracking", "warrantyMail", "deliveredMail"].map((field) => (
                        <td key={field} className="px-3 py-2 text-center">
                          <button type="button" onClick={() => togglePlatform(p, field)} disabled={savingPlatform === `${p.name}|${field}`}
                            aria-label={`${field === "clientTracking" ? "Client tracking mail" : field === "deliveredMail" ? "Delivered mail" : "Warranty mail"} for ${p.name}: ${p[field] ? "on" : "off"}`}
                            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-bold transition-colors ${p[field] ? "bg-emerald-50 border-emerald-200 text-emerald-700" : "bg-white border-slate-200 text-slate-400 hover:bg-slate-50"}`}>
                            {savingPlatform === `${p.name}|${field}` ? <Loader2 size={14} className="animate-spin" /> : p[field] ? <ToggleRight size={20} className="text-emerald-600" /> : <ToggleLeft size={20} className="text-slate-400" />}
                            {p[field] ? "Mail on" : "Off"}
                          </button>
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="dm-rise bg-white border border-slate-200 rounded-2xl shadow-sm p-5">
            <h2 className="text-base font-bold text-slate-800 flex items-center gap-2"><ShieldCheck size={16} className="text-indigo-600" /> Warranty mail rules (per brand)</h2>
            <p className="text-xs text-slate-500 mt-1 mb-3">
              When an order of a platform that has Warranty mail switched on (table above) has items of a brand below with serial numbers, one mail with <b>all</b> of that brand&apos;s serial numbers and the invoice number is prepared for the address given. It cannot be sent until the invoice number exists.
              The wording is the email template of purpose <b>Brand Warranty</b> (or the template chosen on the rule).
            </p>

            <form onSubmit={addRule} className="grid grid-cols-1 md:grid-cols-[12rem_1fr_1fr_12rem_auto] gap-2 items-end mb-4">
              <label className="text-[11px] font-semibold text-slate-600">Brand
                <select value={form.brand} onChange={(e) => setForm({ ...form, brand: e.target.value })} className={`${inp} mt-1`} required>
                  <option value="">Choose brand</option>
                  {freeBrands.map((b) => <option key={b} value={b}>{b}</option>)}
                </select>
              </label>
              <label className="text-[11px] font-semibold text-slate-600">To (one or more addresses)
                <input value={form.toAddress} onChange={(e) => setForm({ ...form, toAddress: e.target.value })} placeholder="warranty@brand.com" className={`${inp} mt-1`} required />
              </label>
              <label className="text-[11px] font-semibold text-slate-600">Cc (optional)
                <input value={form.ccAddress} onChange={(e) => setForm({ ...form, ccAddress: e.target.value })} placeholder="you@company.com" className={`${inp} mt-1`} />
              </label>
              <label className="text-[11px] font-semibold text-slate-600">Template
                <select value={form.templateGuid} onChange={(e) => setForm({ ...form, templateGuid: e.target.value })} className={`${inp} mt-1`}>
                  <option value="">Default (Brand Warranty)</option>
                  {data.templates.map((t) => <option key={t.guid} value={t.guid}>{t.templateName}</option>)}
                </select>
              </label>
              <button type="submit" disabled={adding || !form.brand || !form.toAddress.trim()}
                className="flex items-center justify-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-50">
                {adding ? <Loader2 size={14} className="animate-spin" /> : <Plus size={15} />} Add rule
              </button>
            </form>

            {data.rules.length === 0 ? (
              <div className="text-center py-8 text-sm text-slate-400 border border-dashed border-slate-200 rounded-xl">No rules yet. Add one, for example HP with the address of its warranty desk.</div>
            ) : (
              <div className="overflow-x-auto border border-slate-200 rounded-xl">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 text-[11px] font-medium text-slate-500 uppercase tracking-wide">
                    <tr>
                      <th className="py-2.5 px-3 text-center w-14">#</th>
                      <th className="text-left px-3 py-2.5">Brand</th>
                      <th className="text-left px-3 py-2.5">To</th>
                      <th className="text-left px-3 py-2.5">Cc</th>
                      <th className="text-left px-3 py-2.5">Template</th>
                      <th className="text-right px-3 py-2.5 w-36">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.rules.map((r, n) => (
                      <tr key={r.guid} className={`border-t border-slate-100 transition-colors hover:bg-slate-50/70 ${r.isActive ? "" : "opacity-50"}`}>
                        <td className="px-3 py-2.5 text-xs font-semibold text-slate-400 text-center">{n + 1}</td>
                        <td className="px-3 py-2.5 font-semibold text-slate-700">{r.brand}</td>
                        {editing?.guid === r.guid ? (
                          <>
                            <td className="px-3 py-1.5"><input value={editing.toAddress} onChange={(e) => setEditing({ ...editing, toAddress: e.target.value })} className={inp} /></td>
                            <td className="px-3 py-1.5"><input value={editing.ccAddress} onChange={(e) => setEditing({ ...editing, ccAddress: e.target.value })} className={inp} /></td>
                          </>
                        ) : (
                          <>
                            <td className="px-3 py-2.5 text-slate-600 break-all">{r.toAddress}</td>
                            <td className="px-3 py-2.5 text-slate-500 break-all">{r.ccAddress || "-"}</td>
                          </>
                        )}
                        <td className="px-3 py-2.5 text-xs text-slate-500">{data.templates.find((t) => t.guid === r.templateGuid)?.templateName || "Default"}</td>
                        <td className="px-3 py-2.5">
                          <div className="flex justify-end items-center gap-1">
                            {editing?.guid === r.guid ? (
                              <>
                                <button onClick={() => patchRule(r.guid, { toAddress: editing.toAddress, ccAddress: editing.ccAddress }, "Rule saved")} className="p-1.5 text-emerald-600 hover:bg-emerald-50 rounded-lg" title="Save"><Check size={16} /></button>
                                <button onClick={() => setEditing(null)} className="p-1.5 text-slate-400 hover:bg-slate-100 rounded-lg" title="Cancel"><X size={16} /></button>
                              </>
                            ) : (
                              <>
                                <button onClick={() => patchRule(r.guid, { isActive: !r.isActive })} title={r.isActive ? "Switch off" : "Switch on"} className={`p-1 ${r.isActive ? "text-emerald-600" : "text-slate-400"}`}>
                                  {r.isActive ? <ToggleRight size={22} /> : <ToggleLeft size={22} />}
                                </button>
                                <button onClick={() => setEditing({ guid: r.guid, toAddress: r.toAddress, ccAddress: r.ccAddress || "" })} className="p-1.5 text-slate-500 hover:bg-indigo-50 hover:text-indigo-600 rounded-lg" title="Edit addresses"><Pencil size={15} /></button>
                                {canDelete && <button onClick={() => removeRule(r)} className="p-1.5 text-slate-500 hover:bg-red-50 hover:text-red-600 rounded-lg" title="Delete"><Trash2 size={15} /></button>}
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
