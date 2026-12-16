"use client";
import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import Swal from "sweetalert2";
import { Workflow, Loader2, X, Check, CheckCircle2, Clock3, Search, UserRound, Mail, Truck, PhoneCall, Ban, ChevronRight, ShieldCheck, History, Paperclip, MessageSquare, Trash2, BarChart3 } from "lucide-react";
import { contractWorkflowService } from "@/lib/services/contractWorkflowService";
import { matchesSearch } from "@/components/common/ListSearchBox";
import RichTextEditor from "@/components/settings/RichTextEditor";
import { withSignature, stripSignature } from "@/lib/emailHtml";
import BookingConfirmModal from "@/components/common/BookingConfirmModal";
import AddProductWizard from "@/components/contracts/AddProductWizard";
import { linkProductsForDraft } from "@/components/contracts/linkProductsForDraft";
import { contractsService } from "@/lib/services/contractsService";

const TABS = [
  { id: "mine", label: "My Work" },
  { id: "all", label: "All Contracts" },
  { id: "needs", label: "Needs Assignment" },
  { id: "late", label: "Late" },
  { id: "done", label: "Completed" },
];
const STATUS_STYLE = {
  Running: "border-indigo-200 bg-indigo-50 text-indigo-700",
  "On Hold": "border-violet-200 bg-violet-50 text-violet-700",
  "Needs assignment": "border-amber-200 bg-amber-50 text-amber-700",
  Expired: "border-rose-200 bg-rose-50 text-rose-700",
  Confirmed: "border-emerald-200 bg-emerald-50 text-emerald-700",
  Rejected: "border-rose-200 bg-rose-50 text-rose-700",
  Cancelled: "border-slate-200 bg-slate-50 text-slate-500",
};
const errMsg = (err, fallback) => err?.response?.data?.message || err?.message || fallback;
const AUTO_TAG = { orderChoice: "Draft or confirm", draftExists: "Draft order", orderConfirmed: "Order confirm", billingDone: "Billing", dispatchDone: "Dispatch", orderStatus: "Follows the order", logisticsStatus: "Follows the order" };
// The things a person does inside a stage; they are listed under that stage by themselves (the rest of History stays in History).
const WORK_TYPES = new Set(["email", "courier", "followup", "custom-button", "document", "reassigned", "extended", "hold", "resume", "sent-back", "stage-skipped"]);
const WORK_LABEL = { email: "Mail:", courier: "Courier:", followup: "Follow-up:", "custom-button": "Button:", document: "Document:", reassigned: "Reassigned:", extended: "Extended:", hold: "On hold:", resume: "Resumed:", "sent-back": "Sent back:", "stage-skipped": "Skipped:" };
const fmt = (d) => (d ? new Date(d).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "-");
const fmtDate = (d) => (d ? new Date(d).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "-");

function StatusBadge({ status }) {
  return <span className={`rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${STATUS_STYLE[status] || STATUS_STYLE.Cancelled}`}>{status}</span>;
}

const initials = (name) => String(name || "?").trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
function Avatar({ name, size = 28 }) {
  return (
    <span style={{ width: size, height: size }} className="inline-flex shrink-0 items-center justify-center rounded-full bg-indigo-100 text-[11px] font-black text-indigo-700">
      {name ? initials(name) : <UserRound size={Math.round(size * 0.55)} />}
    </span>
  );
}

// The stages of the flow as a line: done, current, still to come. `stages` lists every stage of the flow; `steps` those reached.
function Stepper({ stages, steps }) {
  const byNo = new Map(steps.map((x) => [x.stageNo, x]));
  const list = (stages && stages.length ? stages : steps.map((x) => ({ stageNo: x.stageNo, name: x.name })));
  return (
    <ol className="mt-4 flex items-start overflow-x-auto pb-1">
      {list.map((g, i) => {
        const st = byNo.get(g.stageNo);
        const done = st?.status === "Done";
        const cur = st?.status === "Open";
        return (
          <li key={g.stageNo} className="flex min-w-[96px] flex-1 flex-col items-center text-center">
            <div className="flex w-full items-center">
              <span className={`h-0.5 flex-1 ${i === 0 ? "bg-transparent" : done || cur ? "bg-emerald-400" : "bg-slate-200"}`} />
              <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-black ${done ? "bg-emerald-500 text-white" : cur ? "bg-indigo-600 text-white ring-4 ring-indigo-100" : "bg-slate-200 text-slate-500"}`}>
                {done ? <Check size={15} strokeWidth={3} /> : g.stageNo}
              </span>
              <span className={`h-0.5 flex-1 ${i === list.length - 1 ? "bg-transparent" : done ? "bg-emerald-400" : "bg-slate-200"}`} />
            </div>
            <span className={`mt-1.5 px-1 text-[11px] font-bold leading-tight ${cur ? "text-indigo-700" : done ? "text-slate-700" : "text-slate-400"}`}>{st?.name || g.name}</span>
          </li>
        );
      })}
    </ol>
  );
}

function DueCell({ row }) {
  if (row.daysLeft == null) return <span className="text-sm text-slate-400">-</span>;
  const text = row.isLate ? `Late ${Math.abs(row.daysLeft)} day${Math.abs(row.daysLeft) === 1 ? "" : "s"}` : `${row.daysLeft} day${row.daysLeft === 1 ? "" : "s"} left`;
  return (
    <div>
      <div className="text-sm text-slate-700">{fmtDate(row.dueAt)}</div>
      <div className={`text-xs font-bold ${row.isLate ? "text-rose-600" : row.daysLeft <= 2 ? "text-amber-700" : "text-slate-500"}`}>{text}</div>
    </div>
  );
}

function WorkflowDetail({ id, onClose, onChanged }) {
  const [data, setData] = useState(null);
  const [employees, setEmployees] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState(null); // null | reject | reassign | extend | cancel | email | courier | followup
  const [form, setForm] = useState({ via: "", note: "", reason: "", userGuid: "", days: 2 });
  const [comment, setComment] = useState("");
  const [mail, setMail] = useState(null); // the Send Email box: { to, cc, subject, bodyHtml, templates, pdf, attach }
  const [courier, setCourier] = useState({ partner: "", awb: "", note: "" });
  const [followup, setFollowup] = useState({ via: "", note: "" });

  const openEmail = async () => {
    setBusy(true);
    try {
      const d = await contractWorkflowService.mailDraft(id);
      setMail({ ...d, cc: d.cc || "", attach: !!d.pdf });
      setMode("email");
    } catch (err) {
      Swal.fire("Error", errMsg(err, "Could not prepare the email."), "error");
    } finally {
      setBusy(false);
    }
  };
  // Send by Courier: record an AWB booked elsewhere, or book India Post / Delhivery right here.
  const [courierTab, setCourierTab] = useState("record"); // record | India Post | Delhivery
  const [setup, setSetup] = useState(null);
  const [book, setBook] = useState({ name: "", mobile: "", email: "", address: "", pincode: "", city: "", state: "", weight: "100", length: "", breadth: "", height: "", pickupLocation: "" });
  const [bookConfirm, setBookConfirm] = useState(null); // { amount, note, serviceable }

  const openCourier = async () => {
    setMode("courier");
    setCourierTab("record");
    if (setup && !setup.error) return;
    try {
      const s = await contractWorkflowService.bookingSetup(id);
      setSetup(s);
      setBook((b) => ({ ...b, name: s.receiver.name, mobile: s.receiver.mobile, email: s.receiver.email, address: s.receiver.address, pincode: s.receiver.pincode, city: s.receiver.city, state: s.receiver.state, pickupLocation: s.delhivery.defaultPickup }));
    } catch (err) {
      setSetup({ error: errMsg(err, "Could not load the courier settings.") });
    }
  };
  const bookInput = () => ({
    weight: book.weight, length: book.length, breadth: book.breadth, height: book.height, receiverName: book.name, receiverMobile: book.mobile,
    receiverEmail: book.email, receiverAddress: book.address, receiverCity: book.city, receiverState: book.state, receiverPincode: book.pincode,
    pickupLocation: book.pickupLocation,
  });
  const askBooking = async () => {
    setBusy(true);
    try {
      const r = await contractWorkflowService.act(id, { action: "estimate-booking", courier: courierTab, input: bookInput() });
      setBookConfirm(r);
    } catch (err) {
      Swal.fire("Error", errMsg(err, "Could not check the cost."), "error");
    } finally {
      setBusy(false);
    }
  };
  const confirmBooking = async () => {
    setBusy(true);
    try {
      const r = await contractWorkflowService.act(id, { action: "book-courier", courier: courierTab, input: bookInput() });
      setBookConfirm(null);
      setMode(null);
      await load();
      onChanged();
      Swal.fire("Booked", `${courierTab} shipment created. AWB: ${r.awb}${r.amount != null ? ` (Rs. ${r.amount})` : ""}`, "success");
    } catch (err) {
      setBookConfirm(null);
      Swal.fire("Booking failed", errMsg(err, "The courier did not accept the shipment."), "error");
    } finally {
      setBusy(false);
    }
  };
  const openLabel = async (awb) => {
    try {
      const blob = await contractWorkflowService.labelBlob(id, awb);
      window.open(URL.createObjectURL(new Blob([blob], { type: "application/pdf" })), "_blank");
    } catch (err) {
      Swal.fire("Error", "Could not open the label. " + (err?.response?.status ? "" : errMsg(err, "")), "error");
    }
  };

  // The body carries the signature of the account the mail goes out from; picking another account swaps it.
  const bodyFor = (html, m, accountGuid) => {
    const acc = (m.accounts || []).find((a) => a.guid === accountGuid);
    return acc && acc.signatureHtml ? withSignature(html, acc.signatureHtml, acc.guid) : stripSignature(html);
  };
  const pickTemplate = (guid) => {
    const t = mail.templates.find((x) => x.guid === guid);
    setMail((m) => ({ ...m, templateGuid: guid, ...(t ? { subject: t.subject || m.subject, bodyHtml: bodyFor(t.bodyHtml, m, m.accountGuid), cc: t.cc || m.cc } : {}) }));
  };
  const pickAccount = (guid) => setMail((m) => ({ ...m, accountGuid: guid, bodyHtml: bodyFor(m.bodyHtml || "", m, guid) }));

  const load = useCallback(async () => {
    try {
      const d = await contractWorkflowService.get(id);
      setData(d);
      if (d.can.admin) contractWorkflowService.getConfig().then((c) => setEmployees(c.employees)).catch(() => {});
    } catch (err) {
      Swal.fire("Error", errMsg(err, "Could not load this workflow."), "error");
      onClose();
    } finally {
      setLoading(false);
    }
  }, [id, onClose]);

  useEffect(() => { load(); }, [load]);

  // The Add Product wizard (same one the Contracts tab uses): resolves with the new itemVariantId, or null when closed.
  const [wizardProduct, setWizardProduct] = useState(null);
  const wizardResolveRef = useRef(null);
  const promptAddProduct = (product) => new Promise((resolve) => { wizardResolveRef.current = resolve; setWizardProduct(product); });
  const closeWizard = (itemVariantId) => { wizardResolveRef.current?.(itemVariantId || null); wizardResolveRef.current = null; setWizardProduct(null); };

  // Makes the Draft Order after asking first. Used right after the client confirmed, and by the "Create draft order" button.
  const askAndCreateDraft = async (thenFinishStage = false) => {
    const answer = await Swal.fire({
      icon: "question", title: "Create the draft order?",
      text: `Contract #${data?.workflow.contractNumber || ""} will become a Draft order in Order Processing, built from the contract's products and prices.`,
      showCancelButton: true, confirmButtonText: "Yes, create draft order", cancelButtonText: "Not now",
    });
    if (!answer.isConfirmed) return;

    // Every product must be an Item Master item first: add or reuse what is missing (same questions as the Contracts tab).
    let list = [];
    try {
      const raw = data?.contract?.products;
      list = typeof raw === "string" ? JSON.parse(raw || "[]") : (raw || []);
    } catch { list = []; }
    if (!Array.isArray(list) || list.length === 0) {
      Swal.fire("No products", "This contract has no products to create a draft order from.", "warning");
      return;
    }
    setBusy(true);
    try {
      const linked = await linkProductsForDraft(list, promptAddProduct);
      if (!linked) return;
      if (linked.some((p, i) => p.itemVariantId && p.itemVariantId !== list[i]?.itemVariantId)) {
        await contractsService.updateContract(data.workflow.contractGuid, { products: JSON.stringify(linked) });
      }
      await contractWorkflowService.act(id, { action: "create-draft" });
      // "Draft or confirm" stage: choosing Draft finishes the stage once the draft order exists
      if (thenFinishStage === true) await contractWorkflowService.act(id, { action: "complete", choice: "draft" });
      await load();
      onChanged();
      if (thenFinishStage !== "confirm") Swal.fire("Draft order created", "Find it in the Draft tab of Order Processing and confirm it with serial numbers.", "success");
      return true;
    } catch (err) {
      Swal.fire("Draft order not created", errMsg(err, "It could not be created."), "warning");
    } finally {
      setBusy(false);
    }
  };

  // A custom button of the stage (Workflow Setup): asks for an optional remark, then writes it in the history or finishes the stage.
  const pressCustom = async (b) => {
    if (b.kind === "complete" && isLast && !form.via) { Swal.fire("Client confirmed by", "Choose how the client confirmed first (above), then press the button.", "info"); return; }
    const r = await Swal.fire({ title: b.name, input: "text", inputPlaceholder: "Remark (optional)", showCancelButton: true, confirmButtonText: b.kind === "complete" ? "Finish the stage" : "Save" });
    if (!r.isConfirmed) return;
    await run({ action: "custom-button", buttonGuid: b.guid, note: r.value || "", via: form.via }, b.kind === "complete" ? "Stage completed" : "Noted");
  };
  const attachDocument = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setBusy(true);
    try {
      await contractWorkflowService.uploadDocument(id, file);
      await load();
      Swal.fire({ icon: "success", title: "Document attached", timer: 1200, showConfirmButton: false });
    } catch (err) {
      Swal.fire("Error", errMsg(err, "The document could not be attached."), "error");
    } finally { setBusy(false); }
  };
  const removeDocument = async (docId) => {
    const ok = await Swal.fire({ title: "Remove this document?", icon: "warning", showCancelButton: true, confirmButtonText: "Remove" });
    if (!ok.isConfirmed) return;
    try { await contractWorkflowService.deleteDocument(id, docId); await load(); } catch (err) { Swal.fire("Error", errMsg(err, "Could not remove it."), "error"); }
  };
  const postComment = async () => {
    if (!comment.trim()) return;
    setBusy(true);
    try { await contractWorkflowService.act(id, { action: "comment", body: comment }); setComment(""); await load(); }
    catch (err) { Swal.fire("Error", errMsg(err, "Could not post it."), "error"); }
    finally { setBusy(false); }
  };
  const removeComment = async (guid) => {
    try { await contractWorkflowService.act(id, { action: "delete-comment", commentGuid: guid }); await load(); } catch (err) { Swal.fire("Error", errMsg(err, "Could not delete it."), "error"); }
  };

  const run = async (body, success) => {
    setBusy(true);
    let finished = false;
    try {
      const res = await contractWorkflowService.act(id, body);
      finished = !!res?.finished; // the client has confirmed: the draft order is asked about below
      setMode(null);
      setForm({ via: "", note: "", reason: "", userGuid: "", days: 2 });
      setCourier({ partner: "", awb: "", note: "" });
      setFollowup({ via: "", note: "" });
      await load();
      onChanged();
      if (success && !finished) Swal.fire({ icon: "success", title: success, timer: 1400, showConfirmButton: false });
    } catch (err) {
      Swal.fire("Error", errMsg(err, "That did not work."), "error");
    } finally {
      setBusy(false);
    }
    // a flow with its own Draft order stage already made the order: no question then
    if (finished && !data?.steps?.some((s) => s.auto)) await askAndCreateDraft();
  };

  const open = data?.steps.find((s) => s.status === "Open");
  const allowed = new Set(data?.allowed || ["reject", "email", "courier", "followup", "reassign", "extend", "hold", "skip", "sendback", "cancel"]); // the stage's optional buttons (Workflow Setup)
  const isLast = open && open.stageNo >= data.totalStages;
  // draft / confirm / billing / dispatch stages follow the order and finish by themselves
  const autoType = open && open.auto ? open.finishWhen : null;
  const flowHasOrderStages = !!data?.steps?.some((s) => s.auto);
  const inputCls = "w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100";

  const dueMs = open?.dueAt ? new Date(open.dueAt).getTime() : null;
  const daysLeft = dueMs != null ? Math.ceil((dueMs - Date.now()) / 86400000) : null;
  const late = dueMs != null && dueMs < Date.now() && !data?.can?.held;

  return (
    <div data-no-drawer className="fixed inset-0 z-[100] flex justify-end bg-slate-900/50" onClick={() => !busy && onClose()}>
      <div onClick={(e) => e.stopPropagation()} className="flex h-full w-full max-w-[860px] flex-col bg-slate-50 shadow-2xl" style={{ animation: "drawer-in .3s cubic-bezier(.22,1,.36,1) both" }}>
        <div className="border-b border-slate-200 bg-white px-5 pb-4 pt-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Contract</p>
              <h3 className="truncate text-xl font-extrabold text-slate-900">{data?.workflow.contractNumber || ""}</h3>
              <p className="truncate text-sm font-medium text-slate-500">{data?.contract?.organisation || ""}</p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {data && <StatusBadge status={data.workflow.status} />}
              <button onClick={onClose} aria-label="Close" className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"><X size={20} /></button>
            </div>
          </div>
          {data && <Stepper stages={data.stages} steps={data.steps} />}
        </div>

        {loading || !data ? (
          <div className="flex h-64 items-center justify-center"><Loader2 className="animate-spin text-indigo-600" size={28} /></div>
        ) : (
          <div className="flex-1 space-y-4 overflow-y-auto px-5 py-5">
            {open && (
              <div className="rounded-2xl border border-indigo-200 bg-white p-4 shadow-sm">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-indigo-500">Current stage &middot; {open.stageNo} of {data.totalStages}</p>
                    <h4 className="mt-0.5 text-lg font-extrabold text-slate-900">
                      {open.name}
                      {open.auto ? <span className="ml-2 align-middle rounded-full bg-sky-100 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-sky-700">{AUTO_TAG[open.finishWhen] || "Automatic"}</span> : null}
                    </h4>
                  </div>
                  {dueMs != null && !data.can.held && (
                    <div className="text-right">
                      <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Due</p>
                      <p className="text-sm font-bold text-slate-800">{fmtDate(open.dueAt)}</p>
                      <p className={`text-xs font-bold ${late ? "text-rose-600" : daysLeft <= 2 ? "text-amber-700" : "text-slate-500"}`}>
                        {late ? `Late ${Math.abs(daysLeft)} day${Math.abs(daysLeft) === 1 ? "" : "s"}` : `${daysLeft} day${daysLeft === 1 ? "" : "s"} left`}
                      </p>
                    </div>
                  )}
                  {data.can.held && <span className="rounded-full bg-violet-100 px-3 py-1 text-xs font-bold text-violet-700">On hold - the clock is stopped</span>}
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-slate-600">
                  <span className="inline-flex items-center gap-2"><Avatar name={open.assigneeName} />{open.assigneeName ? <b className="text-slate-800">{open.assigneeName}</b> : <b className="text-amber-700">No employee assigned</b>}</span>
                  {open.maxDays ? <span className="text-xs font-semibold text-slate-400">{open.maxDays} day{open.maxDays === 1 ? "" : "s"} allowed</span> : null}
                </div>
              </div>
            )}

            {autoType && (data.workflow.status !== "Confirmed") && (
              <div className="rounded-2xl border border-sky-200 bg-sky-50 p-4">
                <p className="text-sm font-semibold text-sky-900">
                  {autoType === "orderChoice" && (data.workflow.orderGuid ? "The draft order is ready. Finish this stage with the draft, or confirm the order now." : "Choose what to do with this contract's order: make a draft order, or confirm it.")}
                  {autoType === "draftExists" && (data.workflow.orderGuid ? "The draft order is ready." : "The draft order is being made from the contract.")}
                  {autoType === "orderConfirmed" && (data.workflow.orderGuid
                    ? `Waiting for the order to be confirmed in Order Processing${open?.afterConfirm === "billing" ? "; it then goes straight to Billing" : "; it then stays in Order Processing"}.`
                    : "The draft order has not been made yet.")}
                  {autoType === "billingDone" && "Waiting for Billing to send the order for packing."}
                  {autoType === "dispatchDone" && "Waiting for the order to be dispatched."}
                  {(autoType === "orderStatus" || autoType === "logisticsStatus") && `Waiting for the order's ${autoType === "orderStatus" ? "status" : "logistics status"} to become: ${open?.finishValue || "the chosen one"}.`}
                  {" "}This stage finishes by itself.
                </p>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  {autoType === "orderChoice" && (data.can.act || data.can.admin) && (
                    <>
                      {!data.workflow.orderGuid ? (
                        <button disabled={busy} onClick={() => askAndCreateDraft(true)} className="rounded-lg bg-amber-600 px-4 py-2 text-sm font-bold text-white hover:bg-amber-700 disabled:opacity-50">Draft order</button>
                      ) : (
                        <button disabled={busy} onClick={() => run({ action: "complete", choice: "draft" }, "Draft order stage finished")} className="rounded-lg bg-amber-600 px-4 py-2 text-sm font-bold text-white hover:bg-amber-700 disabled:opacity-50">Finish with the draft order</button>
                      )}
                      <button disabled={busy} onClick={async () => {
                        if (!data.workflow.orderGuid && !(await askAndCreateDraft("confirm"))) return;
                        const guid = data.workflow.orderGuid || (await contractWorkflowService.get(id)).workflow.orderGuid;
                        if (guid) window.location.href = `/orderTracking?confirmOrder=${encodeURIComponent(guid)}`;
                      }} className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-50">Confirm order</button>
                    </>
                  )}
                  {autoType !== "orderChoice" && !data.workflow.orderGuid && data.can.draft && (
                    <button disabled={busy} onClick={() => askAndCreateDraft()} className="rounded-lg bg-amber-600 px-4 py-2 text-sm font-bold text-white hover:bg-amber-700 disabled:opacity-50">Create draft order</button>
                  )}
                  {!data.workflow.orderGuid && data.events.some((e) => e.type === "draft-failed") && (
                    <span className="text-xs font-medium text-amber-800">The last try failed; see the reason in History (often a product missing from Item Master).</span>
                  )}
                  {data.workflow.orderGuid && autoType !== "orderChoice" && autoType !== "billingDone" && autoType !== "dispatchDone" && <a href="/orderTracking" className="rounded-lg border border-sky-300 bg-white px-4 py-2 text-sm font-bold text-sky-800 hover:bg-sky-100">Open Order Processing</a>}
                  {autoType === "billingDone" && <a href="/billing" className="rounded-lg border border-sky-300 bg-white px-4 py-2 text-sm font-bold text-sky-800 hover:bg-sky-100">Open Billing</a>}
                  {autoType === "dispatchDone" && <a href="/dispatch" className="rounded-lg border border-sky-300 bg-white px-4 py-2 text-sm font-bold text-sky-800 hover:bg-sky-100">Open Dispatch</a>}
                </div>
              </div>
            )}

            {data.workflow.status === "Confirmed" && !flowHasOrderStages && (
              <div className={`rounded-xl border p-4 ${data.workflow.orderGuid ? "border-emerald-200 bg-emerald-50" : "border-amber-200 bg-amber-50"}`}>
                {data.workflow.orderGuid ? (
                  <p className="text-sm font-semibold text-emerald-800">
                    Draft order created. Open <a href="/orderTracking" className="font-bold underline">Order Processing</a>, find it in the Draft tab and confirm it with serial numbers to continue to billing and dispatch.
                  </p>
                ) : (
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <p className="text-sm font-semibold text-amber-800">
                      The client confirmed. The draft order has not been created yet{data.events.some((e) => e.type === "draft-failed") ? "; the last try failed, see the reason in History below (often a product missing from Item Master)" : ""}.
                    </p>
                    {data.can.draft && (
                      <button disabled={busy} onClick={askAndCreateDraft} className="rounded-lg bg-amber-600 px-4 py-2 text-sm font-bold text-white hover:bg-amber-700 disabled:opacity-50">Create draft order</button>
                    )}
                  </div>
                )}
              </div>
            )}

            {(data.can.act || data.can.admin) && (
              <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                <h4 className="mb-3 text-[11px] font-black uppercase tracking-wider text-slate-400">What you can do</h4>

                {mode === null && (
                  <div className="space-y-3">
                    {data.can.act && open && !autoType && (
                      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                        {isLast && (
                          <div>
                            <label className="mb-1.5 block text-xs font-semibold text-slate-600">Client confirmed by <span className="text-red-500">*</span></label>
                            <select value={form.via} onChange={(e) => setForm({ ...form, via: e.target.value })} className={inputCls}>
                              <option value="">Choose...</option>
                              {(data.confirmMethods || []).map((m) => <option key={m} value={m}>{m}</option>)}
                            </select>
                          </div>
                        )}
                        <div className={isLast ? "md:col-span-2" : "md:col-span-3"}>
                          <label className="mb-1.5 block text-xs font-semibold text-slate-600">Note (optional)</label>
                          <input value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} placeholder="e.g. rates verified / spoke to purchase officer" className={inputCls} />
                        </div>
                      </div>
                    )}
                    {data.can.act && open && (
                      <div className="flex flex-wrap items-center gap-2">
                        {!autoType && (
                          <button disabled={busy || (isLast && !form.via) || (data.requireDocument && !data.documents.some((d) => d.stageNo === open.stageNo))} title={data.requireDocument && !data.documents.some((d) => d.stageNo === open.stageNo) ? "Attach the document first" : undefined} onClick={() => run({ action: "complete", via: form.via, note: form.note }, isLast ? "Contract confirmed" : "Stage completed")}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-bold text-white shadow-sm transition hover:bg-emerald-700 disabled:opacity-50">
                            <Check size={16} strokeWidth={3} /> {isLast ? "Mark client confirmed" : "Confirm stage"}
                          </button>
                        )}
                        {allowed.has("email") && <button disabled={busy} onClick={openEmail} className="inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-2 text-sm font-bold transition disabled:opacity-50 border-slate-200 bg-white text-slate-700 hover:border-indigo-300 hover:text-indigo-700"><Mail size={15} /> Send email</button>}
                        {allowed.has("courier") && <button disabled={busy} onClick={openCourier} className="inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-2 text-sm font-bold transition disabled:opacity-50 border-slate-200 bg-white text-slate-700 hover:border-indigo-300 hover:text-indigo-700"><Truck size={15} /> Send by courier</button>}
                        {allowed.has("followup") && <button disabled={busy} onClick={() => setMode("followup")} className="inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-2 text-sm font-bold transition disabled:opacity-50 border-slate-200 bg-white text-slate-700 hover:border-indigo-300 hover:text-indigo-700"><PhoneCall size={15} /> Log follow-up</button>}
                        {(data.customButtons || []).map((b) => (
                          <button key={b.guid} disabled={busy || (b.kind === "complete" && data.requireDocument && !data.documents.some((d) => d.stageNo === open.stageNo))} onClick={() => pressCustom(b)} className="inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-2 text-sm font-bold transition disabled:opacity-50 border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100">{b.name}</button>
                        ))}
                        {!autoType && allowed.has("reject") && <button disabled={busy} onClick={() => setMode("reject")} className="inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-2 text-sm font-bold transition disabled:opacity-50 ml-auto border-rose-200 bg-white text-rose-600 hover:bg-rose-50"><Ban size={15} /> Reject</button>}
                      </div>
                    )}
                    {data.can.held && (
                      <button disabled={busy} onClick={() => run({ action: "resume" }, "Resumed")} className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-50">Resume</button>
                    )}
                    {data.can.admin && (
                      <details className="group rounded-xl border border-slate-200 bg-slate-50">
                        <summary className="flex cursor-pointer list-none items-center justify-between px-3.5 py-2.5 text-xs font-black uppercase tracking-wide text-slate-500">
                          <span className="inline-flex items-center gap-1.5"><ShieldCheck size={14} /> Admin controls</span>
                          <ChevronRight size={15} className="transition-transform group-open:rotate-90" />
                        </summary>
                        <div className="flex flex-wrap gap-2 border-t border-slate-200 px-3.5 py-3">
                          {!data.can.held && (
                            <>
                              {(allowed.has("reassign") || !open?.assigneeGuid) && <button disabled={busy} onClick={() => setMode("reassign")} className="inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-2 text-sm font-bold transition disabled:opacity-50 border-slate-200 bg-white text-slate-700 hover:bg-slate-100">{open?.assigneeGuid ? "Reassign" : "Assign employee"}</button>}
                              {allowed.has("extend") && <button disabled={busy} onClick={() => setMode("extend")} className="inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-2 text-sm font-bold transition disabled:opacity-50 border-slate-200 bg-white text-slate-700 hover:bg-slate-100">Extend deadline</button>}
                              {allowed.has("hold") && <button disabled={busy} onClick={() => setMode("hold")} className="inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-2 text-sm font-bold transition disabled:opacity-50 border-slate-200 bg-white text-slate-700 hover:bg-slate-100">Hold</button>}
                              {allowed.has("skip") && <button disabled={busy} onClick={() => setMode("skip")} className="inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-2 text-sm font-bold transition disabled:opacity-50 border-slate-200 bg-white text-slate-700 hover:bg-slate-100">Skip stage</button>}
                              {data.can.sendBack && allowed.has("sendback") && <button disabled={busy} onClick={() => setMode("send-back")} className="inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-2 text-sm font-bold transition disabled:opacity-50 border-slate-200 bg-white text-slate-700 hover:bg-slate-100">Send back a stage</button>}
                            </>
                          )}
                          {allowed.has("cancel") && <button disabled={busy} onClick={() => setMode("cancel")} className="inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-2 text-sm font-bold transition disabled:opacity-50 ml-auto border-rose-200 bg-white text-rose-600 hover:bg-rose-50">Cancel workflow</button>}
                        </div>
                      </details>
                    )}
                  </div>
                )}

                {mode === "email" && mail && (
                  <div className="space-y-3">
                    <div>
                      <label className="mb-1.5 block text-xs font-semibold text-slate-600">Send from <span className="text-red-500">*</span></label>
                      {(mail.accounts || []).length === 0 ? (
                        <p className="rounded-lg bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">No email account is set up for this company. Add one in <Link href="/emailAccounts" className="font-bold underline">Email Accounts</Link>.</p>
                      ) : mail.accounts.length === 1 ? (
                        <p className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-semibold text-slate-700">{mail.accounts[0].name}{mail.accounts[0].email ? ` (${mail.accounts[0].email})` : ""}</p>
                      ) : (
                        <select value={mail.accountGuid || ""} onChange={(e) => pickAccount(e.target.value)} className={inputCls}>
                          {mail.accounts.map((a) => <option key={a.guid} value={a.guid}>{a.name}{a.email ? ` (${a.email})` : ""}{a.purpose ? ` - ${a.purpose}` : ""}</option>)}
                        </select>
                      )}
                    </div>
                    <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                      <div>
                        <label className="mb-1.5 block text-xs font-semibold text-slate-600">To <span className="text-red-500">*</span></label>
                        <input value={mail.to} onChange={(e) => setMail({ ...mail, to: e.target.value })} placeholder="client@example.com, second@example.com" className={inputCls} />
                      </div>
                      <div>
                        <label className="mb-1.5 block text-xs font-semibold text-slate-600">CC</label>
                        <input value={mail.cc} onChange={(e) => setMail({ ...mail, cc: e.target.value })} className={inputCls} />
                      </div>
                    </div>
                    <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                      <div className="md:col-span-2">
                        <label className="mb-1.5 block text-xs font-semibold text-slate-600">Subject <span className="text-red-500">*</span></label>
                        <input value={mail.subject} onChange={(e) => setMail({ ...mail, subject: e.target.value })} className={inputCls} />
                      </div>
                      <div>
                        <label className="mb-1.5 block text-xs font-semibold text-slate-600">Email template</label>
                        <select value={mail.templateGuid || ""} onChange={(e) => pickTemplate(e.target.value)} className={inputCls}>
                          <option value="">- none (plain text) -</option>
                          {mail.templates.map((t) => <option key={t.guid} value={t.guid}>{t.name}{t.isContract ? " (contract)" : ""}</option>)}
                        </select>
                      </div>
                    </div>
                    {!mail.hasContractTemplate && (
                      <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800">
                        No Email Template with the purpose &quot;contract&quot; yet, so this is plain text. Add one in <Link href="/emailTemplates" className="font-bold underline">Email Templates</Link> (purpose: contract; add that purpose first under Email Accounts &gt; Manage Purposes if it is missing) and it fills this box by itself.
                      </p>
                    )}
                    <RichTextEditor value={mail.bodyHtml} onChange={(html) => setMail((m) => ({ ...m, bodyHtml: html }))} minHeight={180} />
                    {mail.pdf ? (
                      <label className="flex items-center gap-2 text-sm font-medium text-slate-700">
                        <input type="checkbox" checked={mail.attach} onChange={(e) => setMail({ ...mail, attach: e.target.checked })} className="h-4 w-4 rounded border-slate-300 text-indigo-600" />
                        Attach the contract PDF ({mail.pdf.name})
                      </label>
                    ) : (
                      <p className="text-xs font-medium text-slate-500">This contract has no PDF on file, so nothing can be attached.</p>
                    )}
                    <div className="flex gap-2">
                      <button disabled={busy || !mail.to.trim() || !mail.subject.trim()} onClick={() => run({ action: "email", to: mail.to, cc: mail.cc, subject: mail.subject, bodyHtml: mail.bodyHtml, attachContract: mail.attach, accountGuid: mail.accountGuid || undefined }, "Email sent")}
                        className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-bold text-white hover:bg-indigo-700 disabled:opacity-50">{busy ? "Sending..." : "Send email"}</button>
                      <button disabled={busy} onClick={() => setMode(null)} className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-bold text-slate-600 hover:bg-slate-50">Back</button>
                    </div>
                  </div>
                )}

                {mode === "courier" && (
                  <div className="space-y-3">
                    <div className="flex flex-wrap gap-1.5">
                      {[["record", "Record an AWB"], ["India Post", "Book with India Post"], ["Delhivery", "Book with Delhivery"]].map(([key, label]) => (
                        <button key={key} onClick={() => setCourierTab(key)}
                          className={`rounded-lg px-3 py-1.5 text-xs font-bold ${courierTab === key ? "bg-slate-950 text-white" : "bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-100"}`}>{label}</button>
                      ))}
                    </div>

                    {courierTab !== "record" && (!setup ? (
                      <p className="text-xs font-medium text-slate-500">Loading the courier settings...</p>
                    ) : setup.error ? (
                      <p className="text-xs font-semibold text-rose-600">{setup.error}</p>
                    ) : (courierTab === "India Post" ? setup.indiaPost.ready : setup.delhivery.ready) === false ? (
                      <p className="rounded-lg border border-amber-200 bg-amber-50 p-2 text-xs font-medium text-amber-800">
                        {courierTab} booking is not set up on the server{courierTab === "India Post" && setup.indiaPost.missing.length ? `. Missing: ${setup.indiaPost.missing.join(", ")}` : ""}. Fill it in under Settings, Courier Settings, or use &quot;Record an AWB&quot; for a shipment booked elsewhere.
                      </p>
                    ) : (
                      <div className="space-y-3">
                        <p className="text-xs font-medium text-slate-500">
                          Books a {courierTab === "India Post" ? "Speed Post" : "Delhivery"} shipment with the same account as Dispatch. The receiver is filled from the contract; check it. You will see the cost before anything is booked.
                        </p>
                        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                          <div><label className="mb-1.5 block text-xs font-semibold text-slate-600">Receiver name *</label><input value={book.name} onChange={(e) => setBook({ ...book, name: e.target.value })} className={inputCls} /></div>
                          <div><label className="mb-1.5 block text-xs font-semibold text-slate-600">Mobile (10 digits) *</label><input value={book.mobile} onChange={(e) => setBook({ ...book, mobile: e.target.value })} className={inputCls} /></div>
                          <div><label className="mb-1.5 block text-xs font-semibold text-slate-600">Email</label><input value={book.email} onChange={(e) => setBook({ ...book, email: e.target.value })} className={inputCls} /></div>
                        </div>
                        <div>
                          <label className="mb-1.5 block text-xs font-semibold text-slate-600">Address *</label>
                          <textarea rows={2} value={book.address} onChange={(e) => setBook({ ...book, address: e.target.value })} className={inputCls} />
                        </div>
                        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                          <div><label className="mb-1.5 block text-xs font-semibold text-slate-600">Pincode *</label><input value={book.pincode} onChange={(e) => setBook({ ...book, pincode: e.target.value })} className={inputCls} /></div>
                          <div><label className="mb-1.5 block text-xs font-semibold text-slate-600">City</label><input value={book.city} onChange={(e) => setBook({ ...book, city: e.target.value })} className={inputCls} /></div>
                          <div><label className="mb-1.5 block text-xs font-semibold text-slate-600">State</label><input value={book.state} onChange={(e) => setBook({ ...book, state: e.target.value })} className={inputCls} /></div>
                          <div><label className="mb-1.5 block text-xs font-semibold text-slate-600">Weight (grams) *</label><input type="number" min={1} value={book.weight} onChange={(e) => setBook({ ...book, weight: e.target.value })} className={inputCls} /></div>
                        </div>
                        {courierTab === "India Post" && Number(book.weight) >= 500 && (
                          <div className="grid grid-cols-3 gap-3 md:max-w-md">
                            <div><label className="mb-1.5 block text-xs font-semibold text-slate-600">Length (cm)</label><input value={book.length} onChange={(e) => setBook({ ...book, length: e.target.value })} className={inputCls} /></div>
                            <div><label className="mb-1.5 block text-xs font-semibold text-slate-600">Breadth (cm)</label><input value={book.breadth} onChange={(e) => setBook({ ...book, breadth: e.target.value })} className={inputCls} /></div>
                            <div><label className="mb-1.5 block text-xs font-semibold text-slate-600">Height (cm)</label><input value={book.height} onChange={(e) => setBook({ ...book, height: e.target.value })} className={inputCls} /></div>
                          </div>
                        )}
                        {courierTab === "Delhivery" && (
                          <div className="md:max-w-xs">
                            <label className="mb-1.5 block text-xs font-semibold text-slate-600">Pickup location</label>
                            <select value={book.pickupLocation} onChange={(e) => setBook({ ...book, pickupLocation: e.target.value })} className={inputCls}>
                              {setup.delhivery.pickupLocations.length === 0 && <option value="">Not set in Courier Settings</option>}
                              {setup.delhivery.pickupLocations.map((p) => <option key={p} value={p}>{p}</option>)}
                            </select>
                          </div>
                        )}
                        <div className="flex gap-2">
                          <button disabled={busy || !book.name.trim() || !book.address.trim() || !/^\d{6}$/.test(book.pincode.trim()) || !(Number(book.weight) >= 1)} onClick={askBooking}
                            className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-bold text-white hover:bg-indigo-700 disabled:opacity-50">{busy ? "Checking..." : "Check cost and book"}</button>
                          <button disabled={busy} onClick={() => setMode(null)} className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-bold text-slate-600 hover:bg-slate-50">Back</button>
                        </div>
                      </div>
                    ))}

                    {courierTab === "record" && (<>
                    <p className="text-xs font-medium text-slate-500">Book the shipment with the courier as usual, then record the partner and AWB / docket number here so the timeline shows when and how the document went.</p>
                    <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                      <div>
                        <label className="mb-1.5 block text-xs font-semibold text-slate-600">Courier partner <span className="text-red-500">*</span></label>
                        <select value={courier.partner} onChange={(e) => setCourier({ ...courier, partner: e.target.value })} className={inputCls}>
                          <option value="">Choose...</option>
                          {data.partners.map((p) => <option key={p} value={p}>{p}</option>)}
                        </select>
                        {data.partners.length === 0 && <p className="mt-1 text-xs text-amber-700">No delivery partners yet. Add them in Settings, Delivery Partners.</p>}
                      </div>
                      <div>
                        <label className="mb-1.5 block text-xs font-semibold text-slate-600">AWB / docket no. <span className="text-red-500">*</span></label>
                        <input value={courier.awb} onChange={(e) => setCourier({ ...courier, awb: e.target.value })} className={inputCls} />
                      </div>
                      <div>
                        <label className="mb-1.5 block text-xs font-semibold text-slate-600">Note</label>
                        <input value={courier.note} onChange={(e) => setCourier({ ...courier, note: e.target.value })} className={inputCls} />
                      </div>
                    </div>
                    <div className="flex gap-2">
                      <button disabled={busy || !courier.partner || !courier.awb.trim()} onClick={() => run({ action: "courier", ...courier }, "Courier recorded")}
                        className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-bold text-white hover:bg-indigo-700 disabled:opacity-50">{busy ? "Saving..." : "Save courier details"}</button>
                      <button disabled={busy} onClick={() => setMode(null)} className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-bold text-slate-600 hover:bg-slate-50">Back</button>
                    </div>
                    </>)}
                  </div>
                )}

                {mode === "followup" && (
                  <div className="space-y-3">
                    <p className="text-xs font-medium text-slate-500">Record a call or mail to the client that did not settle it yet. The stage stays open and its deadline does not change.</p>
                    <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
                      <div>
                        <label className="mb-1.5 block text-xs font-semibold text-slate-600">By</label>
                        <select value={followup.via} onChange={(e) => setFollowup({ ...followup, via: e.target.value })} className={inputCls}>
                          <option value="">Choose...</option>
                          {(data.confirmMethods || []).map((m) => <option key={m} value={m}>{m}</option>)}
                        </select>
                      </div>
                      <div className="md:col-span-3">
                        <label className="mb-1.5 block text-xs font-semibold text-slate-600">What happened <span className="text-red-500">*</span></label>
                        <input value={followup.note} onChange={(e) => setFollowup({ ...followup, note: e.target.value })} placeholder="e.g. spoke to purchase officer, will confirm by Friday" className={inputCls} />
                      </div>
                    </div>
                    <div className="flex gap-2">
                      <button disabled={busy || !followup.via || !followup.note.trim()} onClick={() => run({ action: "followup", ...followup }, "Follow-up saved")}
                        className="rounded-lg bg-slate-950 px-4 py-2 text-sm font-bold text-white hover:bg-slate-800 disabled:opacity-50">{busy ? "Saving..." : "Save follow-up"}</button>
                      <button disabled={busy} onClick={() => setMode(null)} className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-bold text-slate-600 hover:bg-slate-50">Back</button>
                    </div>
                  </div>
                )}

                {["reject", "reassign", "extend", "cancel", "hold", "skip", "send-back"].includes(mode) && (
                  <div className="space-y-3">
                    {mode === "reassign" ? (
                      <div>
                        <label className="mb-1.5 block text-xs font-semibold text-slate-600">Employee for {open?.name}</label>
                        <select value={form.userGuid} onChange={(e) => setForm({ ...form, userGuid: e.target.value })} className={inputCls}>
                          <option value="">Choose...</option>
                          {employees.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
                        </select>
                      </div>
                    ) : (
                      <>
                        {mode === "extend" && (
                          <div className="max-w-[10rem]">
                            <label className="mb-1.5 block text-xs font-semibold text-slate-600">Extra days</label>
                            <input type="number" min={1} max={60} value={form.days} onChange={(e) => setForm({ ...form, days: e.target.value })} className={inputCls} />
                          </div>
                        )}
                        <div>
                          <label className="mb-1.5 block text-xs font-semibold text-slate-600">Reason <span className="text-red-500">*</span></label>
                          <input value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} className={inputCls} />
                        </div>
                      </>
                    )}
                    <div className="flex gap-2">
                      <button disabled={busy || (mode === "reassign" ? !form.userGuid : !form.reason.trim())}
                        onClick={() => run(mode === "reassign" ? { action: "reassign", userGuid: form.userGuid } : { action: mode, reason: form.reason, days: Number(form.days) }, "Done")}
                        className="rounded-lg bg-slate-950 px-4 py-2 text-sm font-bold text-white hover:bg-slate-800 disabled:opacity-50">
                        {busy ? "Working..." : { reject: "Reject contract", cancel: "Cancel workflow", extend: "Extend", hold: "Put on hold", skip: "Skip stage", "send-back": "Send back", reassign: "Assign" }[mode]}
                      </button>
                      <button disabled={busy} onClick={() => setMode(null)} className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-bold text-slate-600 hover:bg-slate-50">Back</button>
                    </div>
                  </div>
                )}
              </div>
            )}

            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h4 className="inline-flex items-center gap-2 text-[11px] font-black uppercase tracking-wider text-slate-400"><Paperclip size={13} /> Documents ({data.documents.length})</h4>
                {(data.can.act || data.can.admin) && (
                  <label className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-indigo-200 bg-white px-3 py-1.5 text-xs font-bold text-indigo-700 hover:bg-indigo-50 ${busy ? "pointer-events-none opacity-50" : ""}`}>
                    <Paperclip size={13} /> Attach a document
                    <input type="file" className="hidden" onChange={attachDocument} />
                  </label>
                )}
              </div>
              {data.requireDocument && open && !data.documents.some((d) => d.stageNo === open.stageNo) && (
                <p className="mb-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800">&ldquo;{open.name}&rdquo; needs a document (for example the signed PO) before it can be completed.</p>
              )}
              {data.documents.length === 0 ? <p className="text-xs text-slate-400">No documents attached yet.</p> : (
                <ul className="space-y-1.5">
                  {data.documents.map((d) => (
                    <li key={d.guid} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2 text-sm">
                      <button type="button" onClick={() => window.open(`${process.env.NEXT_PUBLIC_API_URL || ""}/uploads/${d.filename}`, "_blank")} className="truncate text-left font-semibold text-indigo-700 hover:underline">{d.originalName || d.filename}</button>
                      <span className="flex items-center gap-2 text-xs text-slate-400">Stage {d.stageNo} &middot; {d.uploadedByName || ""} &middot; {fmt(d.createdAt)}
                        {(data.can.admin || data.can.act) && <button type="button" onClick={() => removeDocument(d.guid)} className="text-rose-500 hover:text-rose-700" aria-label="Remove"><Trash2 size={13} /></button>}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <h4 className="mb-3 inline-flex items-center gap-2 text-[11px] font-black uppercase tracking-wider text-slate-400"><MessageSquare size={13} /> Comments ({data.comments.length})</h4>
              {data.comments.length > 0 && (
                <ul className="mb-3 space-y-2">
                  {data.comments.map((c) => (
                    <li key={c.guid} className="rounded-xl bg-slate-50 px-3.5 py-2.5">
                      <div className="flex items-center justify-between gap-2 text-xs text-slate-400">
                        <span><b className="text-slate-700">{c.userName}</b> &middot; {fmt(c.createdAt)}</span>
                        {(c.userGuid === data.me || data.can.admin) && <button type="button" onClick={() => removeComment(c.guid)} className="text-rose-500 hover:text-rose-700" aria-label="Delete"><Trash2 size={12} /></button>}
                      </div>
                      <p className="mt-0.5 whitespace-pre-wrap text-sm text-slate-800">{c.body}</p>
                    </li>
                  ))}
                </ul>
              )}
              <div className="flex gap-2">
                <input value={comment} onChange={(e) => setComment(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); postComment(); } }} placeholder="Write a comment for the team..." className={inputCls} />
                <button type="button" disabled={busy || !comment.trim()} onClick={postComment} className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-bold text-white hover:bg-indigo-700 disabled:opacity-50">Post</button>
              </div>
            </div>

            <details className="group rounded-2xl border border-slate-200 bg-white shadow-sm">
              <summary className="flex cursor-pointer list-none items-center justify-between px-4 py-3">
                <span className="inline-flex items-center gap-2 text-[11px] font-black uppercase tracking-wider text-slate-400"><Workflow size={14} /> Stages ({data.steps.length}){data.events.filter((e) => WORK_TYPES.has(e.type)).length ? ` · ${data.events.filter((e) => WORK_TYPES.has(e.type)).length} things done` : ""}</span>
                <ChevronRight size={15} className="text-slate-400 transition-transform group-open:rotate-90" />
              </summary>
              <div className="border-t border-slate-100 px-4 py-3">
              <ol className="space-y-2.5">
                {data.steps.map((s) => (
                  <li key={s.guid} className="flex gap-3">
                    <span className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${s.status === "Done" ? "bg-emerald-100 text-emerald-600" : s.status === "Open" ? "bg-indigo-100 text-indigo-600" : s.status === "Closed" ? "bg-amber-100 text-amber-600" : "bg-slate-100 text-slate-400"}`}>
                      {s.status === "Done" ? <CheckCircle2 size={15} /> : s.status === "Open" ? <Clock3 size={15} /> : <span className="text-[10px] font-black">{s.stageNo}</span>}
                    </span>
                    <div className="min-w-0 flex-1 rounded-xl bg-slate-50 px-3.5 py-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-sm font-bold text-slate-800">{s.stageNo}. {s.name}{s.auto ? <span className="ml-2 rounded-full bg-sky-100 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-sky-700">{AUTO_TAG[s.finishWhen] || "Automatic"}</span> : null}</span>
                        <span className="text-xs font-semibold text-slate-400">{s.status === "Open" ? `Due ${fmt(s.dueAt)}` : s.outcome ? `${s.outcome} ${fmt(s.completedAt)}` : ""}</span>
                      </div>
                      <div className="mt-0.5 text-xs text-slate-500">
                        {s.assigneeName ? <>{s.assigneeName}</> : <b className="text-amber-700">No employee assigned</b>}
                        {s.maxDays ? <> &middot; {s.maxDays} day{s.maxDays === 1 ? "" : "s"}</> : null}
                        {s.confirmedVia ? <> &middot; client confirmed by <b>{s.confirmedVia}</b></> : null}
                      </div>
                      {s.note && <div className="mt-1 text-xs italic text-slate-500">&ldquo;{s.note}&rdquo;</div>}
                      {(() => {
                        // what was done in this stage (mails, courier, follow-ups, custom buttons, documents, changes), added by itself as it happens
                        const done = data.events.filter((e) => e.stageNo === s.stageNo && WORK_TYPES.has(e.type)).slice().reverse();
                        if (!done.length) return null;
                        return (
                          <ul className="mt-2 space-y-1 border-t border-slate-200/70 pt-2">
                            {done.map((e, k) => (
                              <li key={k} className="flex gap-2 text-xs text-slate-600">
                                <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-indigo-400" />
                                <span className="min-w-0">
                                  <b className="text-slate-700">{WORK_LABEL[e.type] || ""}</b> {e.message}
                                  {e.data?.link ? <> &middot; <a href={e.data.link} target="_blank" rel="noreferrer" className="font-bold text-indigo-600 hover:underline">Track</a></> : null}
                                  {e.data?.booked && e.data.awb ? <> &middot; <button type="button" onClick={() => openLabel(e.data.awb)} className="font-bold text-indigo-600 hover:underline">Label</button></> : null}
                                  <span className="text-slate-400"> &middot; {e.actor || "system"} &middot; {fmt(e.createdAt)}</span>
                                  {e.data?.body ? (
                                    <details className="mt-0.5">
                                      <summary className="cursor-pointer font-bold text-indigo-600 hover:underline">Show the mail</summary>
                                      <p className="mt-1 max-h-32 overflow-y-auto whitespace-pre-wrap rounded-lg border border-slate-100 bg-white p-2 text-slate-600">{e.data.body}</p>
                                    </details>
                                  ) : null}
                                </span>
                              </li>
                            ))}
                          </ul>
                        );
                      })()}
                    </div>
                  </li>
                ))}
              </ol>
              </div>
            </details>

            <details className="group rounded-2xl border border-slate-200 bg-white shadow-sm" open={data.events.length <= 6}>
              <summary className="flex cursor-pointer list-none items-center justify-between px-4 py-3">
                <span className="inline-flex items-center gap-2 text-[11px] font-black uppercase tracking-wider text-slate-400"><History size={14} /> History ({data.events.length})</span>
                <ChevronRight size={15} className="text-slate-400 transition-transform group-open:rotate-90" />
              </summary>
              <div className="border-t border-slate-100 px-4 py-3">
              <ul className="space-y-1.5">
                {data.events.map((e, i) => (
                  <li key={i} className="flex gap-3 text-xs text-slate-600">
                    <span className="w-36 shrink-0 font-semibold text-slate-400">{fmt(e.createdAt)}</span>
                    <span>
                      {e.message}
                      {e.data?.link ? <> &middot; <a href={e.data.link} target="_blank" rel="noreferrer" className="font-bold text-indigo-600 hover:underline">Track</a></> : null}
                      {e.data?.booked && e.data.awb ? <> &middot; <button type="button" onClick={() => openLabel(e.data.awb)} className="font-bold text-indigo-600 hover:underline">Label</button></> : null}
                      {e.data?.attached ? <span className="text-slate-400"> &middot; contract PDF attached</span> : null}
                      {e.actor ? <span className="text-slate-400"> &middot; {e.actor}</span> : null}
                      {e.data?.body ? (
                        <details className="mt-1">
                          <summary className="cursor-pointer font-bold text-indigo-600 hover:underline">Show the mail{e.data.cc?.length ? ` (cc ${e.data.cc.join(", ")})` : ""}</summary>
                          <p className="mt-1 max-h-40 overflow-y-auto whitespace-pre-wrap rounded-lg border border-slate-100 bg-slate-50 p-2 text-slate-600">{e.data.body}</p>
                        </details>
                      ) : null}
                    </span>
                  </li>
                ))}
              </ul>
              </div>
            </details>
          </div>
        )}
      </div>
      {wizardProduct && <AddProductWizard product={wizardProduct} onClose={() => closeWizard(null)} onLinked={(itemVariantId) => closeWizard(itemVariantId)} />}
      <BookingConfirmModal
        open={!!bookConfirm}
        title={`Book with ${courierTab}?`}
        rows={[["Contract", data?.workflow.contractNumber || ""], ["Receiver", book.name], ["To", `${book.address}, ${book.city} ${book.pincode}`.trim()], ["Weight", `${book.weight} g`]]}
        amount={bookConfirm?.amount ?? null}
        amountNote={bookConfirm?.note}
        warning={bookConfirm?.serviceable === false ? bookConfirm.note : bookConfirm?.amount == null ? "The cost could not be worked out. You can still book; the courier will charge its normal rate." : undefined}
        confirmLabel="Confirm and book"
        busy={busy}
        onConfirm={confirmBooking}
        onCancel={() => setBookConfirm(null)}
      />
    </div>
  );
}

export default function ContractWorkflowBoard() {
  const [tab, setTab] = useState("mine");
  const [rows, setRows] = useState([]);
  const [isAdmin, setIsAdmin] = useState(false);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [openId, setOpenId] = useState(null);

  const load = useCallback(async (scope) => {
    setLoading(true);
    try {
      const r = await contractWorkflowService.list(scope);
      setRows(r.data);
      setIsAdmin(r.isAdmin);
    } catch (err) {
      setRows([]);
      Swal.fire("Error", errMsg(err, "Could not load contracts."), "error");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(tab); }, [load, tab]);

  const [statusFilter, setStatusFilter] = useState("all");
  const counts = {
    all: rows.length,
    late: rows.filter((r) => r.isLate).length,
    Running: rows.filter((r) => r.status === "Running" && !r.isLate).length,
    "Needs assignment": rows.filter((r) => r.status === "Needs assignment").length,
    "On Hold": rows.filter((r) => r.status === "On Hold").length,
    Confirmed: rows.filter((r) => r.status === "Confirmed").length,
  };
  const byStatus = (r) => statusFilter === "all" || (statusFilter === "late" ? r.isLate : statusFilter === "Running" ? r.status === "Running" && !r.isLate : r.status === statusFilter);
  const shown = rows.filter((r) => byStatus(r) && matchesSearch(search, r.contractNumber, r.organisation, r.assigneeName, r.stageName));
  const tabs = TABS.filter((t) => t.id !== "needs" || isAdmin);
  const closeDetail = useCallback(() => setOpenId(null), []);

  // Bulk actions (admins): tick several contracts, then reassign them to one employee or extend their deadline together.
  // Each contract goes through the same checks as a single action; the ones that cannot take it are listed afterwards.
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState(() => new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const [employees, setEmployees] = useState([]);
  const togglePick = (guid) => setPicked((p) => { const n = new Set(p); if (n.has(guid)) n.delete(guid); else n.add(guid); return n; });
  const stopSelecting = () => { setSelecting(false); setPicked(new Set()); };
  const startSelecting = async () => {
    setSelecting(true);
    if (!employees.length) { try { setEmployees((await contractWorkflowService.getConfig()).employees || []); } catch { /* the list stays empty: Reassign is then not possible */ } }
  };
  const bulk = async (kind) => {
    const list = shown.filter((r) => picked.has(r.guid));
    if (!list.length) return;
    let body;
    if (kind === "reassign") {
      const opts = Object.fromEntries(employees.map((e) => [e.id, e.name]));
      const r = await Swal.fire({ title: `Reassign ${list.length} contract${list.length === 1 ? "" : "s"}`, input: "select", inputOptions: opts, inputPlaceholder: "Choose the employee", showCancelButton: true, confirmButtonText: "Reassign" });
      if (!r.isConfirmed || !r.value) return;
      body = { action: "reassign", userGuid: r.value };
    } else {
      const r = await Swal.fire({
        title: `Extend ${list.length} contract${list.length === 1 ? "" : "s"}`, showCancelButton: true, confirmButtonText: "Extend",
        html: '<input id="bk-days" type="number" min="1" max="30" value="2" class="swal2-input" placeholder="Days"><input id="bk-reason" class="swal2-input" placeholder="Reason">',
        preConfirm: () => ({ days: Number(document.getElementById("bk-days").value), reason: document.getElementById("bk-reason").value.trim() }),
      });
      if (!r.isConfirmed) return;
      if (!(r.value.days >= 1) || !r.value.reason) { Swal.fire("Days and a reason are needed", "", "warning"); return; }
      body = { action: "extend", days: r.value.days, reason: r.value.reason };
    }
    setBulkBusy(true);
    const failed = [];
    for (const row of list) {
      try { await contractWorkflowService.act(row.guid, body); } catch (err) { failed.push(`#${row.contractNumber}: ${errMsg(err, "failed")}`); }
    }
    setBulkBusy(false);
    await load(tab);
    if (failed.length) Swal.fire({ icon: "warning", title: `${list.length - failed.length} done, ${failed.length} could not`, html: `<div style="text-align:left;font-size:13px">${failed.map((f) => f.replace(/</g, "&lt;")).join("<br>")}</div>` });
    else Swal.fire({ icon: "success", title: "Done", timer: 1300, showConfirmButton: false });
    stopSelecting();
  };

  return (
    <div className="flex flex-1 flex-col text-slate-900">
      <div className="flex flex-1 flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="border-b border-slate-100 px-5 py-5">
          <h1 className="text-2xl font-extrabold tracking-tight flex items-center gap-2 text-slate-950"><Workflow size={24} className="text-indigo-600" /> Contract Workflow</h1>
          <p className="mt-1 text-sm font-medium text-slate-500">Where every uploaded contract stands: who has it, when it is due, and what is left before the order can be created.</p>
          {isAdmin && (
            <div className="mt-3 flex flex-wrap gap-2">
              <Link href="/contractWorkflowReport" className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50"><BarChart3 size={13} /> Report</Link>
              {!selecting
                ? <button type="button" onClick={startSelecting} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50"><Check size={13} /> Select several</button>
                : <button type="button" onClick={stopSelecting} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-slate-100 px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-200">Stop selecting</button>}
            </div>
          )}
        </div>

        {selecting && (
          <div className="flex flex-wrap items-center gap-2 border-b border-indigo-100 bg-indigo-50 px-5 py-2.5 text-sm">
            <span className="font-bold text-indigo-800">{picked.size} selected</span>
            <button type="button" onClick={() => setPicked(new Set(shown.map((r) => r.guid)))} className="text-xs font-bold text-indigo-600 hover:underline">Select all shown</button>
            <button type="button" onClick={() => setPicked(new Set())} className="text-xs font-bold text-slate-500 hover:underline">Clear</button>
            <span className="ml-auto flex gap-2">
              <button type="button" disabled={!picked.size || bulkBusy || !employees.length} onClick={() => bulk("reassign")} className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-indigo-700 disabled:opacity-50">Reassign</button>
              <button type="button" disabled={!picked.size || bulkBusy} onClick={() => bulk("extend")} className="rounded-lg bg-white px-3 py-1.5 text-xs font-bold text-indigo-700 ring-1 ring-indigo-200 hover:bg-indigo-100 disabled:opacity-50">Extend deadline</button>
              {bulkBusy && <Loader2 size={16} className="animate-spin text-indigo-600" />}
            </span>
          </div>
        )}

        <div className="flex flex-col gap-3 border-b border-slate-100 bg-slate-50/50 p-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap gap-1.5">
            {tabs.map((t) => (
              <button key={t.id} onClick={() => setTab(t.id)}
                className={`rounded-lg px-3.5 py-2 text-sm font-bold transition ${tab === t.id ? "bg-slate-950 text-white" : "bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-100"}`}>
                {t.label}
              </button>
            ))}
          </div>
          <div className="relative w-full max-w-sm">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search contract, organisation, employee..."
              className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-9 pr-3 text-sm outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100" />
          </div>
        </div>

        {!loading && rows.length > 0 && (
          <div className="flex flex-wrap gap-2 border-b border-slate-100 px-4 py-3">
            {[["all", "All"], ["late", "Late"], ["Running", "On track"], ["Needs assignment", "Needs assignment"], ["On Hold", "On hold"], ["Confirmed", "Completed"]].filter(([k]) => k === "all" || counts[k] > 0).map(([k, label]) => (
              <button key={k} onClick={() => setStatusFilter(k)}
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-bold transition ${statusFilter === k ? "border-indigo-600 bg-indigo-600 text-white" : "border-slate-200 bg-white text-slate-600 hover:border-indigo-300"}`}>
                {label} <span className={`rounded-full px-1.5 text-[10px] ${statusFilter === k ? "bg-white/25" : "bg-slate-100 text-slate-500"}`}>{counts[k]}</span>
              </button>
            ))}
          </div>
        )}

        {loading ? (
          <div className="flex min-h-64 flex-1 items-center justify-center"><Loader2 className="animate-spin text-indigo-600" size={32} /></div>
        ) : shown.length === 0 ? (
          <div className="flex min-h-64 flex-1 flex-col items-center justify-center text-slate-500">
            <Workflow size={48} className="mb-4 text-slate-300" />
            <p className="text-lg font-semibold">{rows.length ? "Nothing matches your search" : tab === "mine" ? "Nothing is waiting for you" : "No contracts here"}</p>
            {tab === "mine" && !rows.length && <p className="mt-1 text-sm">Contracts assigned to you will show up here.</p>}
          </div>
        ) : (
          <ul className="flex-1 divide-y divide-slate-100 overflow-y-auto">
            {shown.map((r, idx) => {
              const total = Number(r.totalStages) || Math.max(r.stageNo || 1, 1);
              const hot = !r.isLate && r.daysLeft != null && r.daysLeft <= 2 && r.status === "Running";
              return (
                <li key={r.guid}>
                  <button type="button" onClick={() => (selecting ? togglePick(r.guid) : setOpenId(r.guid))}
                    className={`${selecting && picked.has(r.guid) ? "bg-indigo-50/70 " : ""}grid w-full grid-cols-1 items-center gap-3 px-5 py-4 text-left transition hover:bg-slate-50 md:grid-cols-[2.25rem_minmax(0,1.5fr)_minmax(0,1.3fr)_minmax(0,1fr)_9rem_8rem_1.5rem] ${r.isLate ? "shadow-[inset_3px_0_0_0_#f43f5e]" : hot ? "shadow-[inset_3px_0_0_0_#f59e0b]" : ""}`}>
                    <span className="hidden text-center text-xs font-black text-slate-400 md:block">
                      {selecting ? <input type="checkbox" readOnly checked={picked.has(r.guid)} className="h-4 w-4 accent-indigo-600" /> : idx + 1}
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-extrabold text-slate-900"><span className="mr-1.5 text-xs font-black text-slate-400 md:hidden">#{idx + 1}</span>{r.contractNumber}</span>
                      <span className="block truncate text-xs font-medium text-slate-500">{r.organisation || "-"}</span>
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-semibold text-slate-700">{r.stageName || "-"}</span>
                      <span className="mt-1.5 flex items-center gap-2">
                        <span className="flex h-1.5 flex-1 gap-0.5 overflow-hidden rounded-full">
                          {Array.from({ length: total }, (_, i) => (
                            <span key={i} className={`flex-1 ${i + 1 < r.stageNo || r.status === "Confirmed" ? "bg-emerald-400" : i + 1 === r.stageNo ? "bg-indigo-500" : "bg-slate-200"}`} />
                          ))}
                        </span>
                        <span className="text-[11px] font-bold text-slate-400">{r.status === "Confirmed" ? total : r.stageNo}/{total}</span>
                      </span>
                    </span>
                    <span className="flex min-w-0 items-center gap-2 text-sm text-slate-600">
                      <Avatar name={r.assigneeName} size={26} />
                      {r.assigneeName ? <span className="truncate">{r.assigneeName}</span> : <span className="font-bold text-amber-600">Not assigned</span>}
                    </span>
                    <span><DueCell row={r} /></span>
                    <span><StatusBadge status={r.status} /></span>
                    <ChevronRight size={18} className="hidden text-slate-300 md:block" />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {openId && <WorkflowDetail id={openId} onClose={closeDetail} onChanged={() => load(tab)} />}
    </div>
  );
}
