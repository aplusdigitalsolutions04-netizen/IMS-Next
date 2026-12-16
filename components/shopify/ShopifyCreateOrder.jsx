"use client";
import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { Plus, Trash2, Loader2, Check, X, PackagePlus } from "lucide-react";
import Swal from "sweetalert2";
import { shopifyService } from "@/lib/services/shopifyService";
import { ItemPicker } from "./ShopifyInbox";

const errMsg = (err, fb) => err?.response?.data?.message || err?.message || fb;
const inp = "w-full px-3 py-2 text-sm border border-slate-300 rounded-xl bg-white outline-none focus:ring-2 focus:ring-emerald-500";
const lbl = "block text-xs font-bold text-slate-500 mb-1";
const emptyItem = () => ({ title: "", sku: "", quantity: 1, price: "", variant: null });

// A Shopify-module order typed in by hand (phone / WhatsApp / walk-in). It goes through the same steps as the others (accept, stock out,
// shipment); nothing is sent to Shopify for it.
export default function ShopifyCreateOrder() {
  const router = useRouter();
  const [f, setF] = useState({ orderNumber: "", customerName: "", phone: "", email: "", paymentMethod: "prepaid", name: "", address1: "", address2: "", city: "", state: "", pincode: "", note: "" });
  const [items, setItems] = useState([emptyItem()]);
  const [acceptNow, setAcceptNow] = useState(true);
  const [saving, setSaving] = useState(false);
  const set = (k, v) => setF((p) => ({ ...p, [k]: v }));
  const setItem = (i, patch) => setItems((a) => a.map((it, k) => (k === i ? { ...it, ...patch } : it)));
  const total = items.reduce((a, it) => a + (Number(it.quantity) || 0) * (Number(it.price) || 0), 0);

  const save = async () => {
    setSaving(true);
    try {
      const res = await shopifyService.createOrder({
        orderNumber: f.orderNumber, customerName: f.customerName, phone: f.phone, email: f.email, paymentMethod: f.paymentMethod, note: f.note, acceptNow: acceptNow && items.every((i) => i.variant),
        shipping: { name: f.name || f.customerName, address1: f.address1, address2: f.address2, city: f.city, state: f.state, pincode: f.pincode },
        items: items.map((i) => ({ title: i.title, sku: i.sku, quantity: Number(i.quantity), price: Number(i.price), itemVariantId: i.variant?.itemVariantId || null })),
      });
      await Swal.fire({ icon: "success", title: `Order ${res.orderNumber} created`, text: res.accepted ? "It is in the Accepted page: do the Stock out and book the shipment there." : "It is in the New page. Open it to link the items and accept it.", timer: 2600, showConfirmButton: false });
      router.push(res.accepted ? "/shopifyOrders/accepted" : "/shopifyOrders");
    } catch (err) { Swal.fire("Could not create the order", errMsg(err, "Failed."), "error"); } finally { setSaving(false); }
  };

  return (
    <div className="w-full p-4 md:p-6 space-y-5">
      <div className="flex items-center gap-3">
        <div className="w-10 h-10 rounded-xl bg-indigo-100 flex items-center justify-center"><PackagePlus size={20} className="text-indigo-600" /></div>
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-slate-800">Create order</h1>
          <p className="text-xs text-slate-500">An order typed in by hand. It is not sent to Shopify; it follows the same steps: accept, stock out, shipment.</p>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-2xl p-5 grid gap-4 md:grid-cols-4">
        <h2 className="font-black text-slate-800 md:col-span-4">Customer and delivery</h2>
        <div className="md:col-span-2"><label htmlFor="co-name" className={lbl}>Customer name</label><input id="co-name" value={f.customerName} onChange={(e) => set("customerName", e.target.value)} className={inp} /></div>
        <div><label htmlFor="co-phone" className={lbl}>Mobile</label><input id="co-phone" value={f.phone} onChange={(e) => set("phone", e.target.value)} className={inp} placeholder="10 digits" /></div>
        <div><label htmlFor="co-email" className={lbl}>Email (optional)</label><input id="co-email" value={f.email} onChange={(e) => set("email", e.target.value)} className={inp} /></div>
        <div className="md:col-span-2"><label htmlFor="co-ship-name" className={lbl}>Deliver to (name, if different)</label><input id="co-ship-name" value={f.name} onChange={(e) => set("name", e.target.value)} className={inp} /></div>
        <div className="md:col-span-2"><label htmlFor="co-a1" className={lbl}>Address line 1</label><input id="co-a1" value={f.address1} onChange={(e) => set("address1", e.target.value)} className={inp} /></div>
        <div className="md:col-span-2"><label htmlFor="co-a2" className={lbl}>Address line 2</label><input id="co-a2" value={f.address2} onChange={(e) => set("address2", e.target.value)} className={inp} /></div>
        <div><label htmlFor="co-city" className={lbl}>City</label><input id="co-city" value={f.city} onChange={(e) => set("city", e.target.value)} className={inp} /></div>
        <div><label htmlFor="co-state" className={lbl}>State</label><input id="co-state" value={f.state} onChange={(e) => set("state", e.target.value)} className={inp} /></div>
        <div><label htmlFor="co-pin" className={lbl}>Pincode</label><input id="co-pin" value={f.pincode} onChange={(e) => set("pincode", e.target.value.replace(/\D/g, "").slice(0, 6))} className={inp} placeholder="6 digits" /></div>
        <div><label htmlFor="co-pay" className={lbl}>Payment</label><select id="co-pay" value={f.paymentMethod} onChange={(e) => set("paymentMethod", e.target.value)} className={inp}><option value="prepaid">Prepaid</option><option value="cod">Cash on Delivery</option></select></div>
        <div className="md:col-span-2"><label htmlFor="co-no" className={lbl}>Order number (empty = next #M1, #M2 ...)</label><input id="co-no" value={f.orderNumber} onChange={(e) => set("orderNumber", e.target.value)} className={inp} /></div>
        <div className="md:col-span-2"><label htmlFor="co-note" className={lbl}>Remarks (optional)</label><input id="co-note" value={f.note} onChange={(e) => set("note", e.target.value)} className={inp} /></div>
      </div>

      <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
        <h2 className="font-black text-slate-800">Items</h2>
        {items.map((it, i) => (
          <div key={i} className="border border-slate-200 rounded-xl p-3 grid gap-3 md:grid-cols-12 bg-slate-50/50">
            <div className="md:col-span-12 flex items-center justify-between"><span className="text-xs font-black text-slate-400">ITEM {i + 1}</span>{items.length > 1 && <button type="button" onClick={() => setItems((a) => a.filter((_, k) => k !== i))} aria-label={`Remove item ${i + 1}`} className="text-slate-400 hover:text-rose-600"><Trash2 size={15} /></button>}</div>
            <div className="md:col-span-12">
              <span className={lbl}>Item from Item Master</span>
              {it.variant
                ? <div className="flex items-center gap-2 text-sm text-emerald-700"><Check size={14} /> {it.variant.itemName} - {it.variant.variantName} <button type="button" onClick={() => setItem(i, { variant: null })} className="text-slate-400 hover:text-rose-600" aria-label="Change item"><X size={14} /></button></div>
                : <ItemPicker onPick={(v) => setItem(i, { variant: v, title: it.title || `${v.itemName} - ${v.variantName}` })} />}
            </div>
            <div className="md:col-span-6"><label htmlFor={`co-t-${i}`} className={lbl}>Product name on the order</label><input id={`co-t-${i}`} value={it.title} onChange={(e) => setItem(i, { title: e.target.value })} className={inp} /></div>
            <div className="md:col-span-2"><label htmlFor={`co-s-${i}`} className={lbl}>SKU (optional)</label><input id={`co-s-${i}`} value={it.sku} onChange={(e) => setItem(i, { sku: e.target.value })} className={inp} /></div>
            <div className="md:col-span-2"><label htmlFor={`co-q-${i}`} className={lbl}>Qty</label><input id={`co-q-${i}`} type="number" min={1} value={it.quantity} onChange={(e) => setItem(i, { quantity: e.target.value })} className={inp} /></div>
            <div className="md:col-span-2"><label htmlFor={`co-p-${i}`} className={lbl}>Price (each)</label><input id={`co-p-${i}`} type="number" min={0} step="0.01" value={it.price} onChange={(e) => setItem(i, { price: e.target.value })} className={inp} /></div>
          </div>
        ))}
        <button type="button" onClick={() => setItems((a) => [...a, emptyItem()])} className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border border-slate-300 text-slate-700 text-sm font-bold hover:bg-slate-50"><Plus size={15} /> Add item</button>
        <div className="text-right text-sm text-slate-500">Order total <b className="font-mono text-lg text-slate-800">Rs. {total.toLocaleString("en-IN")}</b></div>
      </div>

      <label className="flex items-center gap-2 text-sm font-semibold text-slate-600"><input type="checkbox" checked={acceptNow} onChange={(e) => setAcceptNow(e.target.checked)} /> Accept it straight away (every item must be linked to an Item Master item)</label>
      <div className="flex gap-3 pb-6">
        <button onClick={save} disabled={saving} className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-bold hover:bg-indigo-700 disabled:opacity-50">{saving ? <Loader2 size={16} className="animate-spin" /> : <Check size={16} />} Create order</button>
        <button onClick={() => router.push("/shopifyOrders")} className="px-5 py-2.5 rounded-xl text-slate-500 text-sm font-bold hover:bg-slate-100">Cancel</button>
      </div>
    </div>
  );
}
