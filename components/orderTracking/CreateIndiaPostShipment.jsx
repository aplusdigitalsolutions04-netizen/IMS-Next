"use client";
import WeightLimitNote, { COURIER_WEIGHT_LIMITS } from "@/components/dispatch/WeightLimitNote";
import React, { useEffect, useState } from "react";
import { Loader2, Package, Calculator, AlertCircle } from "lucide-react";
import api from "@/lib/client/apiClient";
import BookingConfirmModal from "@/components/common/BookingConfirmModal";
import CourierBalanceChip from "@/components/common/CourierBalanceChip";

const errMsg = (err) => err?.response?.data?.message || err.message;
const lastPincode = (s) => (String(s || "").match(/\b\d{6}\b/g) || []).pop() || "";
const inputCls = "w-full border border-slate-200 bg-white p-2 rounded-lg text-xs focus:ring-2 focus:ring-indigo-500 outline-none";

function Field({ label, children, className = "" }) {
  return (
    <div className={className}>
      <label className="text-[10px] font-semibold text-slate-600 block mb-1">{label}</label>
      {children}
    </div>
  );
}

// Form that books an India Post shipment (Speed Post / Business Parcel) for an order and puts the barcode on it as the tracking ID.
export default function CreateIndiaPostShipment({ orderGuid, item, suggested, onCreated }) {
  const [cfg, setCfg] = useState(null);
  const [offices, setOffices] = useState([]);
  const [busy, setBusy] = useState(false);
  const [tariffBusy, setTariffBusy] = useState(false);
  const [tariff, setTariff] = useState(null);
  const [confirm, setConfirm] = useState(null);
  const [error, setError] = useState("");
  // "Change sender": null = use the sender saved in Courier Settings; an object = this shipment only goes out under these details.
  const [snd, setSnd] = useState(null);
  const [f, setF] = useState(() => {
    // Everything the order already knows about the consignee. (`customer` is the order's customer name; `customerName` is the order id.)
    const address = item?.shippingAddress || item?.address || item?.buyerAddress || "";
    const mobile = String(item?.contactNumber || item?.altContactNumber || "").replace(/\D/g, "").slice(-10);
    return {
      product: "SP", weight: "", length: "", breadth: "", height: "", insuranceValue: "", codAmount: "", ack: false,
      receiverName: item?.consigneeName || item?.customer || "", receiverMobile: mobile,
      receiverEmail: item?.consigneeEmail || item?.buyerEmail || "", reference: String(item?.orderid || "").slice(0, 80),
      receiverAddress: address, receiverCity: "", receiverState: "", receiverPincode: lastPincode(address), officeId: "",
    };
  });
  const set = (k) => (e) => setF((p) => ({ ...p, [k]: e?.target ? (e.target.type === "checkbox" ? e.target.checked : e.target.value) : e }));

  // Weight / size come from the Item Master; they only fill fields still empty, so anything typed here is kept.
  useEffect(() => {
    if (!suggested) return;
    setF((p) => ({
      ...p,
      weight: p.weight || suggested.weight, length: p.length || suggested.length,
      breadth: p.breadth || suggested.breadth, height: p.height || suggested.height,
    }));
  }, [suggested]);

  useEffect(() => {
    api.get("/tracking/india-post/config").then((r) => {
      setCfg(r.data);
      setF((p) => ({ ...p, officeId: r.data.dropoffOfficeId || "" }));
      if (/^\d{6}$/.test(r.data.sender?.pincode || "")) {
        api.get(`/tracking/india-post/pincode?pincode=${r.data.sender.pincode}`).then((o) => setOffices(o.data.offices || [])).catch(() => {});
      }
    }).catch((err) => setError(errMsg(err)));
  }, []);

  // Fill city / state from the receiver pincode (India Post's own pincode data): once on open, and again when the pincode is edited.
  const fillFromPincode = async (pin = f.receiverPincode) => {
    if (!/^\d{6}$/.test(pin)) return;
    try {
      const r = await api.get(`/tracking/india-post/pincode?pincode=${pin}`);
      const o = r.data.offices?.[0];
      if (o) setF((p) => ({ ...p, receiverCity: p.receiverCity || o.city_name || "", receiverState: p.receiverState || o.state_name || "" }));
    } catch { /* optional helper */ }
  };
  useEffect(() => {
    fillFromPincode();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const getTariff = async () => {
    setTariffBusy(true); setError(""); setTariff(null);
    try {
      const q = new URLSearchParams({
        product: f.product, weight: f.weight, sourcePincode: snd?.senderPincode || cfg?.sender?.pincode || "", destinationPincode: f.receiverPincode,
        length: f.length, width: f.breadth, height: f.height, insurance: f.insuranceValue,
      });
      const r = await api.get(`/tracking/india-post/tariff?${q}`);
      setTariff(r.data.tariff);
    } catch (err) { setError(errMsg(err)); } finally { setTariffBusy(false); }
  };

  // Before booking: work out what it will cost and ask for a final yes.
  const askToBook = async () => {
    setError(""); setTariffBusy(true);
    let amount = null, note = "";
    try {
      const q = new URLSearchParams({
        product: f.product, weight: f.weight, sourcePincode: snd?.senderPincode || cfg?.sender?.pincode || "", destinationPincode: f.receiverPincode,
        length: f.length, width: f.breadth, height: f.height, insurance: f.insuranceValue,
      });
      const r = await api.get(`/tracking/india-post/tariff?${q}`);
      setTariff(r.data.tariff);
      amount = r.data.tariff?.final_amount ?? null;
      note = `base ₹${r.data.tariff?.base_tariff}, tax ₹${r.data.tariff?.total_tax} · chargeable ${r.data.tariff?.chargeable_weight} g`;
    } catch (err) {
      note = `Tariff could not be checked: ${errMsg(err)}`;
    } finally { setTariffBusy(false); }
    setConfirm({ amount, note });
  };

  const submit = async () => {
    setConfirm(null);
    setBusy(true); setError("");
    try {
      // a changed sender is for this shipment only; the drop-off pincode stays the one the office list was loaded for
      const r = await api.post("/tracking/india-post/shipments", { orderGuid, ...f, ...(snd ? { ...snd, dropoffPincode: cfg?.sender?.pincode || "" } : {}) });
      // the weight / size typed in the form go along, so Dispatch can offer to keep them as the product's packing weight
      onCreated?.({ ...r.data.shipment, weight: f.weight, length: f.length, breadth: f.breadth, height: f.height });
    } catch (err) {
      const problems = err?.response?.data?.problems;
      setError(Array.isArray(problems) && problems.length ? problems.join(". ") : errMsg(err));
    } finally { setBusy(false); }
  };

  if (!cfg) return <p className="text-xs text-slate-400">{error || "Loading…"}</p>;
  if (!cfg.bookingReady) {
    return (
      <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg p-2">
        India Post booking is not set up on the server. Missing: {cfg.missing.join(", ")}.
      </p>
    );
  }

  const isParcel = f.product === "BP" || Number(f.weight) >= 500;
  return (
    <div className="space-y-3">
      <p className="text-xs font-bold text-slate-700 flex items-center gap-1.5"><Package size={13} /> Create India Post shipment</p>
      <p className="text-[11px] text-slate-500">
        From: {snd ? `${snd.senderName}, ${snd.senderCity} ${snd.senderPincode}` : `${cfg.sender.name}, ${cfg.sender.city} ${cfg.sender.pincode}`}{cfg.services?.[f.product]?.barcodesLeft != null ? ` · ${cfg.services[f.product].barcodesLeft} barcodes left` : ""}
        {" "}<button type="button" onClick={() => setSnd(snd ? null : { senderName: cfg.sender.name || "", senderCompany: cfg.sender.company || "", senderAddress: cfg.sender.address || "", senderCity: cfg.sender.city || "", senderState: cfg.sender.state || "", senderPincode: cfg.sender.pincode || "", senderMobile: cfg.sender.mobile || "", senderEmail: cfg.sender.email || "" })} className="text-indigo-600 font-semibold hover:underline">{snd ? "Use saved sender" : "Change sender"}</button>
      </p>
      {snd && (
        <div className="rounded-lg border border-indigo-100 bg-indigo-50/40 p-2 space-y-2">
          <p className="text-[10px] text-slate-500">Only for this shipment. The sender saved in Courier Settings is not changed.</p>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
            {[["senderName", "Name", "col-span-2"], ["senderCompany", "Company", "col-span-2"], ["senderMobile", "Mobile (10 digits)", ""], ["senderEmail", "Email", "col-span-2"], ["senderPincode", "Pincode", ""], ["senderCity", "City", ""], ["senderState", "State", ""]].map(([k, label, span]) => (
              <Field key={k} label={label} className={span}><input className={inputCls} value={snd[k]} maxLength={k === "senderPincode" ? 6 : undefined} onChange={(e) => setSnd((p) => ({ ...p, [k]: e.target.value }))} /></Field>
            ))}
            <Field label="Address" className="col-span-2 md:col-span-4"><textarea className={`${inputCls} resize-none`} rows="2" value={snd.senderAddress} onChange={(e) => setSnd((p) => ({ ...p, senderAddress: e.target.value }))} /></Field>
          </div>
        </div>
      )}
      {cfg.services && !cfg.services[f.product]?.ready && (
        <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg p-2">
          {f.product === "BP" ? "Business Parcel (IPP)" : "Speed Post (SPP)"} is not set up yet. Missing in Courier Settings: {cfg.services[f.product].missing.join(", ")}.
        </p>
      )}
      <CourierBalanceChip url="/tracking/india-post/balance" refreshKey={orderGuid} />

      {suggested && (
        <p className="text-[11px] text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-2 py-1">
          Weight and size filled from Item Master ({suggested.matched} of {suggested.total} items found). You can change them here.
        </p>
      )}

      <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
        <Field label="Service">
          <select className={inputCls} value={f.product} onChange={set("product")}>
            <option value="SP">Speed Post</option>
            <option value="BP">Business Parcel</option>
          </select>
        </Field>
        <Field label="Weight (grams)"><input className={inputCls} inputMode="numeric" value={f.weight} onChange={set("weight")} placeholder="e.g. 750" /><WeightLimitNote grams={f.weight} limit={COURIER_WEIGHT_LIMITS.indiaPost} /></Field>
        <Field label="Insurance value (₹)"><input className={inputCls} inputMode="numeric" value={f.insuranceValue} onChange={set("insuranceValue")} placeholder="optional" /></Field>
        <Field label="COD amount (₹)"><input className={inputCls} inputMode="numeric" value={f.codAmount} onChange={set("codAmount")} placeholder="optional" /></Field>
        {isParcel && <>
          <Field label="Length (cm)"><input className={inputCls} inputMode="decimal" value={f.length} onChange={set("length")} /></Field>
          <Field label="Breadth (cm)"><input className={inputCls} inputMode="decimal" value={f.breadth} onChange={set("breadth")} /></Field>
          <Field label="Height (cm)"><input className={inputCls} inputMode="decimal" value={f.height} onChange={set("height")} /></Field>
        </>}
        <Field label="Drop-off office" className="col-span-2">
          <select className={inputCls} value={f.officeId} onChange={set("officeId")}>
            {f.officeId && !offices.some((o) => String(o.office_id) === String(f.officeId)) && <option value={f.officeId}>{f.officeId}</option>}
            {offices.map((o) => <option key={o.office_id} value={o.office_id}>{o.office_name} ({o.office_id})</option>)}
          </select>
        </Field>
      </div>

      <p className="text-[10px] font-bold text-slate-500 uppercase tracking-wide pt-1">Receiver</p>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
        <Field label="Name" className="col-span-2"><input className={inputCls} value={f.receiverName} onChange={set("receiverName")} /></Field>
        <Field label="Mobile (10 digits)" className="col-span-2"><input className={inputCls} inputMode="numeric" value={f.receiverMobile} onChange={set("receiverMobile")} /></Field>
        <Field label="Address" className="col-span-2 md:col-span-4"><textarea className={`${inputCls} resize-none`} rows="2" value={f.receiverAddress} onChange={set("receiverAddress")} /></Field>
        <Field label="Pincode"><input className={inputCls} inputMode="numeric" maxLength={6} value={f.receiverPincode} onChange={set("receiverPincode")} onBlur={() => fillFromPincode()} /></Field>
        <Field label="City"><input className={inputCls} value={f.receiverCity} onChange={set("receiverCity")} /></Field>
        <Field label="State"><input className={inputCls} value={f.receiverState} onChange={set("receiverState")} /></Field>
        <label className="flex items-end gap-1.5 text-[11px] text-slate-600 pb-2"><input type="checkbox" checked={f.ack} onChange={set("ack")} /> Acknowledgement (ACK)</label>
      </div>

      {tariff && (
        <div className="text-xs bg-emerald-50 border border-emerald-200 rounded-lg p-2 text-emerald-800">
          <b>₹{tariff.final_amount}</b> total (base ₹{tariff.base_tariff}, tax ₹{tariff.total_tax}
          {typeof tariff.vas_charges === "number" ? `, extras ₹${tariff.vas_charges}` : ""}) · chargeable {tariff.chargeable_weight} g · {tariff.delivery_type}
        </div>
      )}
      {error && <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg p-2 flex items-start gap-1.5"><AlertCircle size={13} className="mt-0.5 shrink-0" /> {error}</p>}

      <div className="flex gap-2">
        <button onClick={getTariff} disabled={tariffBusy || busy || !f.weight || !f.receiverPincode}
          className="px-3 py-2 rounded-lg border border-slate-300 text-slate-700 text-xs font-bold flex items-center gap-1.5 hover:bg-slate-50 disabled:opacity-50">
          {tariffBusy ? <Loader2 size={13} className="animate-spin" /> : <Calculator size={13} />} Check tariff
        </button>
        <button onClick={askToBook} disabled={busy || tariffBusy || (cfg.services && !cfg.services[f.product]?.ready)}
          className="px-3 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center gap-1.5 disabled:opacity-50">
          {busy || tariffBusy ? <Loader2 size={13} className="animate-spin" /> : <Package size={13} />} Create shipment
        </button>
      </div>

      <BookingConfirmModal
        open={!!confirm}
        title="Book this India Post shipment?"
        rows={[
          ["Service", f.product === "BP" ? "Business Parcel" : "Speed Post"],
          ["Receiver", f.receiverName],
          ["Deliver to", `${f.receiverCity || ""} ${f.receiverState || ""} ${f.receiverPincode}`.trim()],
          ["Weight", f.weight ? `${f.weight} g` : ""],
          ["Drop-off office", offices.find((o) => String(o.office_id) === String(f.officeId))?.office_name || f.officeId],
          ["COD amount", f.codAmount ? `₹${f.codAmount}` : ""],
          ["Insurance value", f.insuranceValue ? `₹${f.insuranceValue}` : ""],
        ]}
        amount={confirm?.amount ?? null}
        amountNote={confirm?.note}
        onConfirm={submit}
        onCancel={() => setConfirm(null)}
      />
    </div>
  );
}
