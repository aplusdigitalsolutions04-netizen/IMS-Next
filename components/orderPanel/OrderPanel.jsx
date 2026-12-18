"use client";
import React, { useEffect, useState } from "react";
import AccordionSection from "@/components/common/AccordionSection";
import { X, Receipt, Truck, Info, Package, FileText, Download, Phone, Mail, MapPin, Calendar, Ban, AlertTriangle, CheckCircle2, ExternalLink } from "lucide-react";

// One side panel for an order, opened from Billing or Dispatch: Details, Billing and Logistics together, so nobody has to go back
// and forth between the two pages. `group` is the order's rows (one per item) exactly as the page already holds them.
// The buttons hand over to the page's own Process Billing / Update Logistics flows, so nothing about those changes.

const TABS = [
  { id: "details", label: "Details", icon: Info },
  { id: "billing", label: "Billing", icon: Receipt },
  { id: "logistics", label: "Logistics", icon: Truck },
];

// the card that is open first on each tab
const FIRST_CARD = { details: "basic", billing: "invoice", logistics: "shipment" };

const inr = (n) => `₹${Number(n || 0).toLocaleString("en-IN")}`;
const fmtDate = (v) => {
  if (!v) return "-";
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? String(v) : d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
};

function Field({ label, children, wide }) {
  return (
    <div className={wide ? "col-span-2" : ""}>
      <p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">{label}</p>
      <div className="mt-0.5 break-words text-sm font-semibold text-slate-800">{children || "-"}</div>
    </div>
  );
}

// A dropdown card (same look as New Dispatch): click the header to open or close; closed, it shows a short summary.
function Card({ id, openId, setOpenId, title, icon, summary, children }) {
  const open = openId === id;
  return (
    <AccordionSection icon={icon} title={title} summary={summary} open={open} onToggle={() => setOpenId(open ? "" : id)}>
      <div className="grid grid-cols-2 gap-x-6 gap-y-3">{children}</div>
    </AccordionSection>
  );
}

function ItemsCard({ id, openId, setOpenId, count, total, children }) {
  const open = openId === id;
  return (
    <AccordionSection icon={Package} title={`Items (${count})`} summary={inr(total)} open={open} onToggle={() => setOpenId(open ? "" : id)}>
      {children}
    </AccordionSection>
  );
}

function FileLink({ name, label, onDownload }) {
  if (!name) return null;
  return (
    <button type="button" onClick={() => onDownload?.(name)} className="col-span-2 inline-flex items-center gap-2 rounded-lg border border-indigo-100 bg-indigo-50/60 px-3 py-2 text-left text-xs font-bold text-indigo-700 hover:bg-indigo-50">
      <FileText size={14} className="shrink-0" /> <span className="truncate">{label ? `${label}: ` : ""}{name}</span> <Download size={11} className="ml-auto shrink-0" />
    </button>
  );
}

export default function OrderPanel({ group, initialTab = "details", wide = false, maxWidth, billingContent, logisticsContent, canProcessBilling, canUpdateLogistics, onProcessBilling, onUpdateLogistics, onDownload, onClose }) {
  const [tab, setTab] = useState(initialTab);
  // Only one card is open at a time: opening one closes the others.
  const [openId, setOpenId] = useState(FIRST_CARD[initialTab] || "");
  const cardProps = (id) => ({ id, openId, setOpenId });
  const [shown, setShown] = useState(false);
  useEffect(() => { setTab(initialTab); setOpenId(FIRST_CARD[initialTab] || ""); }, [initialTab, group]);
  useEffect(() => {
    const t = requestAnimationFrame(() => setShown(true));
    const onKey = (e) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => { cancelAnimationFrame(t); window.removeEventListener("keydown", onKey); };
  }, [onClose]);

  const rows = Array.isArray(group) ? group : [];
  const o = rows[0] || {};
  const orderRef = o.orderid || o.customerName || o.customer || "Order";
  const cancelled = o.status === "Cancelled" || !!o.cancelledBy;
  const onHold = o.status === "Order On Hold" || o.status === "Order Not Confirmed" || !!o.isHold;
  const total = rows.reduce((s, r) => s + Number(r.sellingPrice || 0) * (Number(r.quantity) || 1), 0);
  const paid = rows.reduce((s, r) => s + Number(r.paymentReceivedAmount || 0), 0);
  const logisticsStatus = o.logisticsStatus || o.dispatchStatus || "";
  const docs = (o.documents || []).filter((d) => d?.filename && d.filename !== o.invoiceFilename && d.filename !== o.ewayBillFilename);

  return (
    <div className="fixed inset-0 z-[70] !m-0" role="presentation" data-no-drawer>
      <div className={`absolute inset-0 bg-slate-900/40 backdrop-blur-[1px] transition-opacity duration-200 ${shown ? "opacity-100" : "opacity-0"}`} onMouseDown={onClose} />
      <aside role="dialog" aria-modal="true" aria-label={`Order ${orderRef}`}
        className={`absolute right-0 top-0 flex h-full w-full ${maxWidth || "max-w-6xl"} flex-col bg-slate-50 shadow-2xl transition-transform duration-300 ease-out ${shown ? "translate-x-0" : "translate-x-full"}`}>
        {/* header */}
        <div className="bg-gradient-to-r from-indigo-600 via-indigo-500 to-violet-500 px-4 pb-0 pt-2.5 text-white">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white/20"><Package size={16} /></span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <h2 className="truncate font-mono text-sm font-extrabold">{orderRef}</h2>
                {o.firmName && <span className="rounded-full bg-white/20 px-2 py-px text-[10px] font-bold">{o.firmName}</span>}
                {o.status && <span className="rounded-full bg-white px-2 py-px text-[10px] font-bold text-indigo-700">{o.status}</span>}
              </div>
              <p className="truncate text-[11px] text-white/80">{o.organisation || o.buyerName || o.consigneeName || ""} · {rows.length} item{rows.length === 1 ? "" : "s"} · {inr(total)}</p>
            </div>
            <button onClick={onClose} className="rounded-lg p-1 text-white/80 hover:bg-white/20" aria-label="Close"><X size={16} /></button>
          </div>
          <div className="mt-2 flex gap-1">
            {TABS.map(({ id, label, icon: Icon }) => (
              <button key={id} type="button" onClick={() => { setTab(id); setOpenId(FIRST_CARD[id]); }}
                className={`inline-flex items-center gap-1.5 rounded-t-lg px-3 py-1.5 text-xs font-bold transition ${tab === id ? "bg-slate-50 text-indigo-700" : "text-white/85 hover:bg-white/15"}`}>
                <Icon size={13} /> {label}
              </button>
            ))}
          </div>
        </div>

        {/* body */}
        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {cancelled && (
            <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-xs font-bold text-red-700"><Ban size={14} /> Order Cancelled{o.cancelReason ? ` - ${o.cancelReason}` : ""}</div>
          )}
          {!cancelled && onHold && (
            <div className="flex items-center gap-2 rounded-lg border border-yellow-200 bg-yellow-50 px-3 py-2.5 text-xs font-bold text-yellow-700"><AlertTriangle size={14} /> Order On Hold{o.holdReason ? ` - ${o.holdReason}` : ""}</div>
          )}

          {tab === "details" && (
            <>
              {o.status === "Send for Billing" && (String(o.sendBackReason || "").trim() || String(o.orderRemarks || "").startsWith("Sent back from Dispatch")) && (
                <div className="rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3">
                  <p className="text-[10px] font-extrabold uppercase text-amber-700">Sent back from Dispatch{o.sendBackBy ? ` · by ${o.sendBackBy}` : ""}</p>
                  <p className="text-sm font-semibold text-amber-900 break-words">{String(o.sendBackReason || "").trim() || String(o.orderRemarks).replace(/^Sent back from Dispatch:\s*/, "")}</p>
                </div>
              )}
              <Card {...cardProps("basic")} title="Basic information" icon={Info} summary={[o.firmName, fmtDate(o.orderDate)].filter((x) => x && x !== "-").join(" · ")}>
                <Field label="Order ID">{orderRef}</Field>
                <Field label="Platform">{o.firmName}</Field>
                <Field label="Order date"><span className="inline-flex items-center gap-1"><Calendar size={12} /> {fmtDate(o.orderDate)}</span></Field>
                <Field label="Last delivery date"><span className="text-red-600">{fmtDate(o.lastDeliveryDate)}</span></Field>
                <Field label="Warranty">{o.warranty}</Field>
                {o.gemOrderType && <Field label="GeM order type">{o.gemOrderType}</Field>}
                {o.bidNumber && <Field label="Bid number">{o.bidNumber}</Field>}
                {o.orderRemarks && <Field label="Remarks" wide>{o.orderRemarks}</Field>}
                <FileLink name={o.contractFilename} label="Contract" onDownload={onDownload} />
              </Card>
              <Card {...cardProps("customer")} title="Customer" icon={MapPin} summary={[o.consigneeName, o.contactNumber].filter(Boolean).join(" · ")}>
                <Field label="Shipping address" wide>{o.shippingAddress}</Field>
                <Field label="Billing address" wide>{o.buyerAddress}</Field>
                <Field label="Contact"><span className="inline-flex items-center gap-1"><Phone size={12} /> {o.contactNumber}</span></Field>
                <Field label="Alternate contact">{o.altContactNumber}</Field>
                <Field label="Buyer email"><span className="inline-flex items-center gap-1"><Mail size={12} /> {o.buyerEmail}</span></Field>
                <Field label="Consignee">{o.consigneeName}</Field>
                {o.consigneeEmail && <Field label="Consignee email">{o.consigneeEmail}</Field>}
              </Card>
              <ItemsCard {...cardProps("items")} count={rows.length} total={total}>
                <div className="-mx-4 -mb-5 -mt-4 overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-[10px] uppercase text-slate-500">
                      <tr><th className="w-8 px-3 py-2">#</th><th className="px-3 py-2">Item</th><th className="px-3 py-2 text-center">Qty</th><th className="px-3 py-2 text-right">Price</th><th className="px-3 py-2 text-right">Total</th></tr>
                    </thead>
                    <tbody>
                      {rows.map((r, i) => (
                        <tr key={r.guid || i} className="border-t border-slate-100">
                          <td className="px-3 py-2 font-bold text-slate-400">{i + 1}</td>
                          <td className="px-3 py-2 font-semibold text-slate-800">{r.modelName || r.itemName || "-"}{r.carePackUpgrade && <span className="ml-2 rounded-full bg-sky-50 px-2 py-0.5 text-[10px] font-bold text-sky-700">{r.carePackUpgrade}</span>}</td>
                          <td className="px-3 py-2 text-center">{r.quantity || 1}</td>
                          <td className="px-3 py-2 text-right">{inr(r.sellingPrice)}</td>
                          <td className="px-3 py-2 text-right font-bold">{inr(Number(r.sellingPrice || 0) * (Number(r.quantity) || 1))}</td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot><tr className="border-t border-slate-200 bg-slate-50"><td colSpan={4} className="px-3 py-2 text-right text-[11px] font-bold uppercase text-slate-500">Order total</td><td className="px-3 py-2 text-right font-extrabold text-slate-900">{inr(total)}</td></tr></tfoot>
                  </table>
                </div>
              </ItemsCard>
            </>
          )}

          {tab === "billing" && billingContent && billingContent}
          {tab === "billing" && !billingContent && (
            <>
              <Card {...cardProps("invoice")} title="Invoice" icon={Receipt} summary={o.invoiceNumber ? `${o.invoiceNumber} · ${fmtDate(o.invoiceDate)}` : ""}>
                <Field label="Invoice number">{o.invoiceNumber}</Field>
                <Field label="Invoice date">{fmtDate(o.invoiceDate)}</Field>
                <Field label="GST number">{o.gstNumber}</Field>
                <Field label="Order total">{inr(total)}</Field>
                {(o.ewayBillNumber || o.ewayBillFilename) && <Field label="E-way bill no.">{o.ewayBillNumber}</Field>}
                {o.firmName === "GeM" && <Field label="Bill uploaded on GeM">{o.gemBillUploaded}</Field>}
                <FileLink name={o.invoiceFilename} label="Invoice" onDownload={onDownload} />
                <FileLink name={o.ewayBillFilename} label="E-way bill" onDownload={onDownload} />
                {docs.map((d, i) => <FileLink key={i} name={d.filename} label={d.docType} onDownload={onDownload} />)}
                {!o.invoiceFilename && !o.ewayBillFilename && docs.length === 0 && <p className="col-span-2 rounded-lg border border-dashed border-slate-200 py-3 text-center text-xs text-slate-400">No billing files uploaded yet.</p>}
              </Card>
              <Card {...cardProps("payment")} title="Payment" icon={CheckCircle2} summary={o.status === "Completed" ? "Payment received" : "Not received yet"}>
                <Field label="Status">{o.status === "Completed" ? "Payment received" : "Not received yet"}</Field>
                <Field label="Amount received">{paid > 0 ? inr(paid) : "-"}</Field>
                <Field label="Date received">{fmtDate(o.paymentReceivedDate)}</Field>
                <Field label="UTR ID">{o.utrId}</Field>
              </Card>
              {canProcessBilling && onProcessBilling && (
                <button type="button" onClick={() => onProcessBilling(group)} className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-3 text-sm font-bold text-white shadow-sm hover:bg-indigo-700">
                  <Receipt size={16} /> Process billing (upload invoice and files) <ExternalLink size={13} />
                </button>
              )}
            </>
          )}

          {tab === "logistics" && logisticsContent && logisticsContent}
          {tab === "logistics" && !logisticsContent && (
            <>
              <Card {...cardProps("shipment")} title="Shipment" icon={Truck} summary={[o.courierPartner, o.trackingId].filter(Boolean).join(" · ")}>
                <Field label="Logistics status">{logisticsStatus}</Field>
                <Field label="Courier partner">{o.courierPartner}</Field>
                <Field label="Tracking ID"><span className="font-mono">{o.trackingId}</span></Field>
                <Field label="Dispatch date">{fmtDate(o.dispatchDate)}</Field>
                <Field label="Dispatched by">{o.dispatchedBy}</Field>
                <Field label="Freight charges">{o.freightCharges ? inr(o.freightCharges) : "-"}</Field>
                <Field label="Packaging cost">{o.packagingCost ? inr(o.packagingCost) : "-"}</Field>
                <FileLink name={o.podFilename} label="Proof of delivery" onDownload={onDownload} />
              </Card>
              <Card {...cardProps("installation")} title="Installation" icon={Package} summary={o.installationRequired ? (o.installationStatus || "Required") : "Not required"}>
                <Field label="Required">{o.installationRequired ? "Yes" : "No"}</Field>
                <Field label="Status">{o.installationStatus}</Field>
                <Field label="Technician">{o.technicianName}</Field>
              </Card>
              {canUpdateLogistics && onUpdateLogistics && (
                <button type="button" onClick={() => onUpdateLogistics(group)} className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-3 text-sm font-bold text-white shadow-sm hover:bg-indigo-700">
                  <Truck size={16} /> Update logistics <ExternalLink size={13} />
                </button>
              )}
            </>
          )}
        </div>
      </aside>
    </div>
  );
}
