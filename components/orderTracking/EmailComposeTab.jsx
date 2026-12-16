"use client";
import SentMailBody from "@/components/common/SentMailBody";
import QuotedText from "@/components/common/QuotedText";
import RichTextEditor from "@/components/settings/RichTextEditor";
import EmailHtmlPreview from "@/components/common/EmailHtmlPreview";
import { escapeHtml, htmlIsEmpty, htmlToText, fillSignature, hasSignature, stripSignature, withSignature, signatureBlock } from "@/lib/emailHtml";
import { buildReplyDraft, canReplyAll } from "@/lib/emailReply";
import { getStoredUser } from "@/lib/client/auth";
import React from "react";
import { Mail, RefreshCw, Eye, AlertCircle, CheckCircle, Send, Plus, X, FileText, Loader2, History, PenSquare, CornerUpLeft, Reply, ReplyAll, Forward, ExternalLink, Truck, ShieldCheck, AlertTriangle } from "lucide-react";
import Swal from "sweetalert2";
import api from "@/lib/client/apiClient";
import { useCompany } from "@/lib/client/CompanyContext";
import LogoText from "@/components/common/LogoText";

// Extracted out of OrderDetailModal.jsx — was ~800 lines inlined into that
// file's "Email" tab (state, handlers, and the choose-template/compose/
// preview JSX all in one place). Fully self-contained: only needs the
// order's guid, resolves the template list, the connected-account send, and
// composing/attaching/sending on its own. Loads its own draft on mount
// instead of the parent driving it via tab-click, since it's only ever
// rendered while the Email tab is active.
// A stored order document, shown as an attachment chip. Sent by reference
// (the server reads the file itself), so nothing is downloaded to the browser.
// A file saved on the email template itself (goes with every mail from that template).
const templateFileToAttachment = (f) => ({ name: f.name, ref: true, template: true, filename: f.filename });
const docToAttachment = (d) => ({ name: d.displayName || d.label, ref: true, filename: d.filename });

// Opens an attachment in a new tab so it can be checked before sending: a stored
// order document comes from /uploads, a file the user added is rebuilt from its data.
const openAttachment = (a) => {
  let url;
  if (a.ref) {
    url = `/uploads/${encodeURIComponent(a.filename)}`;
  } else {
    const bytes = Uint8Array.from(atob(a.base64 || ""), (c) => c.charCodeAt(0));
    url = URL.createObjectURL(new Blob([bytes], { type: a.type || "application/octet-stream" }));
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
  window.open(url, "_blank", "noopener");
};

// autoOpenPending (the Dispatch mail window): go straight to the preview of the mail that is due, with no template step; when
// the company has SEVERAL "Dispatch Tracking" templates, ask which one first. After a send the next due mail opens, and when none
// is left onAllDone is called. onNothingPending: called when nothing is due at the start (auto only). onSent: after each send.
// dispatchOnly: the Dispatch mail window shows only the dispatch and warranty mails of the order (due ones and the ones already sent),
// with no free "Template" / "Compose" buttons and no other mail of the order in the history.
export default function EmailComposeTab({ orderGuid, autoOpenPending = false, dispatchOnly = false, onNothingPending, onAllDone, onSent }) {
  const { activeCompany } = useCompany();
  const logoSrc = activeCompany?.logoFilename ? `/uploads/${activeCompany.logoFilename}` : null;
  const [emailDraft, setEmailDraft] = React.useState(null);
  const [emailSending, setEmailSending] = React.useState(false);
  const [emailSent, setEmailSent] = React.useState(false);
  const [emailError, setEmailError] = React.useState("");
  const [emailPreview, setEmailPreview] = React.useState(false);
  const [emailAttachments, setEmailAttachments] = React.useState([]);
  // The order's own stored documents (invoice, e-way bill, POD, contract, challan...).
  // They are attached automatically; the user may remove any or add more files.
  const [orderDocs, setOrderDocs] = React.useState([]);
  const emailFileRef = React.useRef(null);
  // "Choose Template" step — always shown before compose. A template now
  // always names its own Email Account (Settings > Email Templates), so
  // picking one already answers "which account" too; "Skip" doesn't have
  // that, so the Email Account field below is what answers it then.
  const [templatePicker, setTemplatePicker] = React.useState(null); // { templates } | null
  const [pickedTemplateGuid, setPickedTemplateGuid] = React.useState(null);
  const [pickedTemplatePurpose, setPickedTemplatePurpose] = React.useState(null);
  const [accounts, setAccounts] = React.useState([]);
  const [pickedAccountGuid, setPickedAccountGuid] = React.useState(null);
  // Set while the open mail is a Reply / Reply All to a received mail: its Message-ID chain, so the mail threads under it.
  const [replyMeta, setReplyMeta] = React.useState(null); // { inReplyTo, references } | null
  // Any {{VAR}} the template used that isn't one of the fixed order fields
  // (see app/api/warranty/email-preview/[orderGuid]/route.js) — the server
  // leaves those literally in the subject/body and tells us their names via
  // unresolvedVariables. This is also how a template author adds a brand
  // new variable: just type {{ANYTHING}} in the template, no separate
  // place to register it — it shows up here to fill in at send time.
  const [pendingVars, setPendingVars] = React.useState([]);
  const [pendingVarValues, setPendingVarValues] = React.useState({});

  // Mail tasks: the client tracking mail and brand warranty mails that became due when the order was dispatched.
  // Opening one fills the compose window with its template, recipients and serial numbers; sending marks it done.
  const [tasks, setTasks] = React.useState([]);
  const [activeTask, setActiveTask] = React.useState(null); // { guid, kind, brand, status, blockers, warnings, label }
  const [taskBusy, setTaskBusy] = React.useState(null);
  // more than one "Dispatch Tracking" template: { task, templates } while the sender picks which one to use
  const [taskTemplateChoice, setTaskTemplateChoice] = React.useState(null);
  // Dispatch window with 2+ mails due (dispatch mail, warranty mail...): ask which to send first; the chosen ones then open one by one.
  const [taskSelection, setTaskSelection] = React.useState(null); // { tasks, blocked, selected: [guid] }
  const queueRef = React.useRef([]); // guids chosen to be sent in this go

  // What's actually been sent regarding this order, and any reply received
  // for it — see app/api/orders/[id]/email-history/route.js. A reply is
  // matched purely by Message-ID threading (In-Reply-To/References), never
  // by "same address", so it shows up here even when it doesn't come back
  // from the exact address the original went to.
  const [history, setHistory] = React.useState([]);
  const [historyLoading, setHistoryLoading] = React.useState(true);
  const [expandedReplyGuid, setExpandedReplyGuid] = React.useState(null);
  const [expandedSentGuid, setExpandedSentGuid] = React.useState(null); // which sent mail in the history is open (shows its content)

  const [histFilter, setHistFilter] = React.useState("all"); // all | replied | noreply
  const [histSearch, setHistSearch] = React.useState("");
  const baseHistory = dispatchOnly ? history.filter((h) => ["dispatch_tracking", "brand_warranty", "order_delivered"].includes(h.purpose)) : history;
  const shownHistory = baseHistory.filter((h) => {
    if (histFilter === "replied" && !h.repliedAt) return false;
    if (histFilter === "noreply" && h.repliedAt) return false;
    const q = histSearch.trim().toLowerCase();
    if (!q) return true;
    return [h.toAddress, h.subject, h.body].some((v) => String(v || "").toLowerCase().includes(q));
  });

  const loadTasks = async () => {
    try {
      const res = await api.get("/order-mail-tasks", { params: { orderGuid } });
      const list = res.data?.data || [];
      setTasks(list);
      return list;
    } catch (e) {
      console.error("Failed to load mail tasks:", e);
      setTasks([]);
      return [];
    }
  };

  const loadHistory = async () => {
    setHistoryLoading(true);
    try {
      const res = await api.get(`/orders/${orderGuid}/email-history`);
      setHistory(res.data?.data || []);
    } catch (e) {
      console.error("Failed to load email history:", e);
    } finally {
      setHistoryLoading(false);
    }
  };

  // `blank` = "Skip" was picked in the template step — recipient still
  // comes from the order (that's just useful default data, not a
  // template), but subject/body come back empty instead of prefilled from
  // the default warranty_template, so it reads like a normal blank compose
  // window rather than forcing a template's wording on the sender.
  // The signature of the email account the mail goes out from sits at the bottom of the body. It is put in once the
  // draft has loaded, and swapped when another account is picked (an account without a signature removes the old one).
  React.useEffect(() => {
    if (!emailDraft || emailDraft.loading || !pickedAccountGuid) return;
    const acc = accounts.find((a) => a.guid === pickedAccountGuid);
    const me = getStoredUser();
    const sig = fillSignature(acc?.signature, me?.fullName || me?.username || "");
    setEmailDraft((d) => {
      if (!d || d.loading) return d;
      if (!sig) return hasSignature(d.body, pickedAccountGuid) || /data-ims-signature=/.test(d.body || "") ? { ...d, body: stripSignature(d.body) } : d;
      if (hasSignature(d.body, pickedAccountGuid)) return d;
      return { ...d, body: withSignature(d.body, sig, pickedAccountGuid) };
    });
  }, [pickedAccountGuid, accounts, emailDraft?.loading]); // eslint-disable-line react-hooks/exhaustive-deps

  // If only one email account is available there's no real choice to
  // make — use it. Otherwise leave it unset so the Email Account field
  // below forces an explicit pick before Send.
  const soleAccountGuid = (list) => {
    const active = list.filter((a) => a.isActive);
    return active.length === 1 ? active[0].guid : null;
  };

  const loadEmailDraft = async (templateGuid, { blank = false, accountsList, taskGuid = null } = {}) => {
    setReplyMeta(null);
    setEmailDraft({ to: "", cc: "", bcc: "", subject: "", body: "", loading: true });
    setPendingVars([]);
    setPendingVarValues({});
    setEmailSent(false);
    setEmailError("");
    setEmailPreview(false);
    setEmailAttachments([]);
    setOrderDocs([]);
    try {
      const qs = taskGuid
        ? `?taskGuid=${encodeURIComponent(taskGuid)}${templateGuid ? `&templateGuid=${encodeURIComponent(templateGuid)}` : ""}`
        : templateGuid ? `?templateGuid=${encodeURIComponent(templateGuid)}` : "";
      const res = await api.get(`/warranty/email-preview/${orderGuid}${qs}`);
      if (blank) {
        setEmailDraft({ to: res.data?.to || "", recipientOptions: res.data?.recipientOptions || [], cc: "", bcc: "", subject: "", body: "", loading: false });
        setPendingVars([]);
      } else {
        setEmailDraft({ ...res.data, loading: false });
        setPendingVars(res.data?.unresolvedVariables || []);
      }
      const docs = Array.isArray(res.data?.documents) ? res.data.documents : [];
      setOrderDocs(docs);
      const tplFiles = Array.isArray(res.data?.templateAttachments) ? res.data.templateAttachments : [];
      // The template's own files go with the mail (they were added to the template on purpose). The order's documents are NOT attached
      // by themselves: the sender ticks the ones to send below, since usually only some of them should go.
      setEmailAttachments(tplFiles.map(templateFileToAttachment));
      // The template's own Email Account wins when it has one; otherwise
      // (older template with none set, or "Skip") fall back to the sole
      // account if there's only one — same rule Email Templates uses.
      setPickedAccountGuid(res.data?.accountGuid || soleAccountGuid(accountsList || accounts));
      if (taskGuid) {
        setEmailPreview(true); // a due mail opens as a preview to check; "Edit this mail" opens it for changes
        setPickedTemplatePurpose(res.data?.purpose || "general");
        // what blocks the mail is re-checked by the server every time the preview opens
        if (res.data?.task) setActiveTask((a) => ({ ...(a || {}), ...res.data.task }));
      }
      setEmailError("");
    } catch (e) {
      setEmailDraft((d) => ({ ...d, loading: false }));
      setEmailError(e?.response?.data?.message || "Could not load email template. Check backend.");
    }
  };

  const loadAccounts = async () => {
    try {
      const res = await api.get("/email-accounts/sendable");
      const list = res.data?.data || [];
      setAccounts(list);
      return list;
    } catch (e) {
      console.error("Failed to load email accounts:", e);
      setAccounts([]);
      return [];
    }
  };

  const loadTemplateOptions = async () => {
    try {
      const [tplRes, acctRes] = await Promise.all([
        api.get("/warranty/templates"),
        api.get("/email-accounts/sendable").catch(() => ({ data: { data: [] } })),
      ]);
      setAccounts(acctRes.data?.data || []);
      const all = tplRes.data?.data || [];
      // the Dispatch window offers only the dispatch and the warranty templates
      setTemplatePicker({ templates: dispatchOnly ? all.filter((x) => ["dispatch_tracking", "brand_warranty", "order_delivered"].includes(x.purpose)) : all });
    } catch (e) {
      console.error("Failed to load email templates:", e);
      setTemplatePicker({ templates: [] });
    }
  };

  React.useEffect(() => {
    if (!orderGuid) return;
    setPickedTemplateGuid(null);
    setPickedTemplatePurpose(null);
    setTemplatePicker(null);
    setEmailDraft(null);
    // Land on the order's email history first, with explicit Template/
    // Compose buttons to start a new one — not straight into "choose a
    // template" the moment the tab opens.
    loadHistory();
    setActiveTask(null);
    // Dispatch window opened by its "Send mail" button: go straight to the choice of a dispatch / warranty template
    if (dispatchOnly && !autoOpenPending) { loadTemplateOptions(); loadTasks(); return; }
    (async () => {
      const list = await loadTasks();
      if (!autoOpenPending) return;
      let due = list.filter((t) => t.status === "Pending" && !(t.blockers?.length));
      if (!due.length) {
        // the tasks are created when the courier / tracking ID is saved; look once more in case this order has none yet
        try { await api.post("/order-mail-tasks", { orderGuid }); due = (await loadTasks()).filter((t) => t.status === "Pending" && !(t.blockers?.length)); } catch { /* nothing to find */ }
      }
      queueRef.current = [];
      if (due.length > 1) {
        setTaskSelection({ tasks: due, blocked: list.filter((t) => t.status === "Pending" && t.blockers?.length), selected: due.map((t) => t.guid) });
      } else if (due.length) openTask(due[0]);
      else onNothingPending?.();
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderGuid]);

  const openTask = async (t, templateGuid = null) => {
    setActiveTask(t);
    setPickedTemplateGuid(null);
    setPickedTemplatePurpose("general");
    setTaskTemplateChoice(null);
    // No template step: the mail opens straight to its preview with the template set for it (its company's Dispatch Tracking template,
    // or the brand's own warranty template). "Change Template" in the preview is there for the rare case of another wording.
    const list = await loadAccounts();
    await loadEmailDraft(templateGuid, { accountsList: list, taskGuid: t.guid });
  };

  const skipTask = async (t) => {
    const ok = await Swal.fire({ title: "This mail is not needed?", text: `${t.label} will leave the pending list. It stays on record as skipped.`, icon: "question", showCancelButton: true, confirmButtonText: "Skip it" });
    if (!ok.isConfirmed) return;
    setTaskBusy(t.guid);
    try { await api.post(`/order-mail-tasks/${t.guid}/skip`, {}); await loadTasks(); }
    catch (e) { Swal.fire("Error", e?.response?.data?.message || "Could not skip", "error"); }
    finally { setTaskBusy(null); }
  };

  const findDispatchMails = async () => {
    setTaskBusy("find");
    try {
      const res = await api.post("/order-mail-tasks", { orderGuid });
      await loadTasks();
      Swal.fire({ toast: true, position: "top-end", icon: "info", title: res.data?.message || "Done", showConfirmButton: false, timer: 2500 });
    } catch (e) { Swal.fire("Error", e?.response?.data?.message || "Could not check", "error"); }
    finally { setTaskBusy(null); }
  };

  const startWithTemplate = () => {
    loadTemplateOptions();
  };

  // Reply / Reply All / Forward of a mail received for this order. It goes out from the account that sent the original
  // (when that is still active), stays logged under this order, and a reply to it shows up in this history again.
  const startReply = async (sent, reply, mode) => {
    const list = await loadAccounts();
    const original = list.find((a) => a.guid === sent.emailAccountGuid && a.isActive);
    const acct = original ? original.guid : soleAccountGuid(list);
    const acc = list.find((a) => a.guid === acct);
    const d = buildReplyDraft({ message: reply, mode, myAddresses: acc ? [acc.fromEmail, acc.smtpUser].filter(Boolean) : [] });
    const me = getStoredUser();
    const sig = acc ? signatureBlock(fillSignature(acc.signature, me?.fullName || me?.username || ""), acc.guid) : "";
    setActiveTask(null);
    setTemplatePicker(null);
    setPickedTemplateGuid(null);
    setPickedTemplatePurpose(sent.purpose || "general");
    setPendingVars([]);
    setPendingVarValues({});
    setEmailSent(false);
    setEmailError("");
    setEmailPreview(false);
    setEmailAttachments([]);
    setOrderDocs([]);
    setReplyMeta(mode === "forward" || !d.inReplyTo ? null : { inReplyTo: d.inReplyTo, references: d.references });
    setPickedAccountGuid(acct);
    setEmailDraft({ to: d.to, cc: d.cc, bcc: "", subject: d.subject, body: `<br>${sig ? `${sig}<br>` : ""}${d.quoteHtml}`, recipientOptions: [], loading: false });
  };

  const startBlankCompose = async () => {
    setPickedTemplateGuid(null);
    setPickedTemplatePurpose("general");
    const list = await loadAccounts();
    await loadEmailDraft(null, { blank: true, accountsList: list });
  };

  const backToHistory = () => {
    setReplyMeta(null);
    setTemplatePicker(null);
    setEmailDraft(null);
    setActiveTask(null);
    loadTasks();
  };

  const pickTemplate = (tpl) => {
    setPickedTemplateGuid(tpl.guid);
    setPickedTemplatePurpose(tpl.purpose);
  };

  const confirmTemplate = async () => {
    setTemplatePicker(null);
    await loadEmailDraft(pickedTemplateGuid);
  };

  // "Skip" — template pick isn't mandatory, write a normal email instead.
  // Falls back to purpose "general" for send-account resolution if the
  // Email Account field below doesn't end up set.
  const skipTemplate = async () => {
    setPickedTemplateGuid(null);
    setPickedTemplatePurpose("general");
    setTemplatePicker(null);
    await loadEmailDraft(null, { blank: true });
  };

  const reopenTemplatePicker = async () => {
    await loadTemplateOptions();
  };

  const handleEmailFileAdd = (e) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    files.forEach((file) => {
      const reader = new FileReader();
      reader.onload = (ev) => {
        const base64 = ev.target.result.split(",")[1];
        setEmailAttachments((prev) => [...prev, { name: file.name, size: file.size, type: file.type, base64 }]);
      };
      reader.readAsDataURL(file);
    });
    e.target.value = "";
  };

  const applyPendingVar = (varName) => {
    const value = (pendingVarValues[varName] || "").trim();
    if (!value) return;
    const token = `{{${varName}}}`;
    setEmailDraft((d) => ({
      ...d,
      subject: d.subject.split(token).join(value),
      body: d.body.split(token).join(escapeHtml(value)),
    }));
    setPendingVars((prev) => prev.filter((v) => v !== varName));
  };

  const handleSendEmail = async () => {
    if (!emailDraft?.to?.trim()) { setEmailError('"To" email is required'); return; }
    if (!emailDraft?.subject?.trim()) { setEmailError('Subject is required'); return; }
    if (htmlIsEmpty(stripSignature(emailDraft?.body))) { setEmailError('Email body is required'); return; }
    if (pendingVars.length > 0) { setEmailError(`Fill in the highlighted variable${pendingVars.length > 1 ? "s" : ""} below before sending.`); return; }
    if (!pickedAccountGuid) { setEmailError("Pick which email account to send from."); return; }
    if (activeTask?.blockers?.length) { setEmailError(activeTask.blockers.join(" ")); return; }
    let confirmResend = false;
    if (activeTask?.status === "Sent") {
      const ok = await Swal.fire({ title: "Send this mail again?", text: "It was already sent for this order.", icon: "warning", showCancelButton: true, confirmButtonText: "Send again" });
      if (!ok.isConfirmed) return;
      confirmResend = true;
    }
    {
      const names = emailAttachments.map((a) => a.name);
      const who = `<div style="text-align:left;font-size:13px;margin-bottom:8px"><b>To:</b> ${escapeHtml(emailDraft.to)}${emailDraft.cc ? `<br><b>Cc:</b> ${escapeHtml(emailDraft.cc)}` : ""}${emailDraft.bcc ? `<br><b>Bcc:</b> ${escapeHtml(emailDraft.bcc)}` : ""}</div>`;
      const ok = await Swal.fire({
        title: names.length ? `Send with ${names.length} attachment${names.length > 1 ? "s" : ""}?` : "Send without any attachment?",
        html: `${who}${names.length ? `<div style="text-align:left;font-size:13px;max-height:220px;overflow:auto">${names.map((n) => `&bull; ${escapeHtml(n)}`).join("<br>")}</div>` : '<div style="text-align:left;font-size:13px">No file is attached to this mail.</div>'}`,
        icon: "question", showCancelButton: true, confirmButtonText: "Send", cancelButtonText: "Go back",
      });
      if (!ok.isConfirmed) return;
    }
    setEmailSending(true);
    setEmailError("");
    try {
      await api.post("/warranty/send-email", {
        to: emailDraft.to,
        cc: emailDraft.cc,
        bcc: emailDraft.bcc,
        subject: emailDraft.subject,
        body: htmlToText(emailDraft.body),
        bodyHtml: emailDraft.body,
        purpose: pickedTemplatePurpose,
        accountGuid: pickedAccountGuid,
        orderGuid,
        ...(replyMeta ? { inReplyTo: replyMeta.inReplyTo, references: replyMeta.references } : {}),
        ...(activeTask ? { mailTaskGuid: activeTask.guid, confirmResend } : {}),
        attachments: emailAttachments.map((a) => (a.ref
          ? { ref: true, filename: a.filename, ...(a.template ? { template: true, name: a.name } : {}) }
          : { filename: a.name, content: a.base64, encoding: "base64", contentType: a.type })),
      });
      setEmailSent(true);
      onSent?.();
      // Back to the history view (now showing this send) instead of
      // reopening the template picker — the history is the natural "landing
      // spot" for this tab now, with Template/Compose as explicit ways back
      // in rather than something forced open right after every send.
      setTimeout(async () => {
        setEmailDraft(null);
        setActiveTask(null);
        loadHistory();
        const list = await loadTasks();
        if (autoOpenPending) {
          // the next one of the mails chosen at the start (or any due mail when nothing was chosen)
          const queue = queueRef.current;
          const next = list.find((t) => t.status === "Pending" && !(t.blockers?.length) && (!queue.length || queue.includes(t.guid)));
          if (next) openTask(next);
          else onAllDone?.();
        }
      }, 1500);
    } catch (e) {
      setEmailError(e?.response?.data?.message || "Failed to send email");
    } finally {
      setEmailSending(false);
    }
  };

  return (
    <div className="space-y-3">
      {taskSelection && (
        <div className="space-y-3 rounded-2xl border border-indigo-200 bg-white p-4">
          <p className="text-sm font-bold text-slate-800 flex items-center gap-1.5"><Mail size={15} className="text-indigo-600" /> Which mails do you want to send?</p>
          <p className="text-xs text-slate-500">Tick what to send. The preview of each opens one by one, and you confirm each before it goes.</p>
          <div className="space-y-2">
            {taskSelection.tasks.map((tk) => {
              const on = taskSelection.selected.includes(tk.guid);
              return (
                <label key={tk.guid} className={`flex cursor-pointer items-start gap-3 rounded-xl border px-4 py-3 transition ${on ? "border-indigo-300 bg-indigo-50/60" : "border-slate-200 bg-white hover:bg-slate-50"}`}>
                  <input type="checkbox" checked={on} className="mt-1 accent-indigo-600"
                    onChange={() => setTaskSelection((cur) => ({ ...cur, selected: on ? cur.selected.filter((g) => g !== tk.guid) : [...cur.selected, tk.guid] }))} />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5 text-sm font-bold text-slate-800">
                      {tk.kind === "brand_warranty" ? <ShieldCheck size={14} className="text-emerald-600" /> : <Truck size={14} className="text-indigo-600" />}
                      {tk.kind === "brand_warranty" ? `Warranty mail${tk.brand ? ` (${tk.brand})` : ""}` : tk.kind === "delivered_mail" ? "Delivery mail (order delivered, to the client)" : "Dispatch mail (tracking details to the client)"}
                    </span>
                    <span className="block truncate text-[11px] text-slate-500">To: {tk.to || "-"}</span>
                    {tk.warnings?.length > 0 && <span className="block text-[11px] text-amber-700">{tk.warnings.join(" ")}</span>}
                  </span>
                </label>
              );
            })}
            {(taskSelection.blocked || []).map((tk) => (
              <div key={tk.guid} className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs text-slate-500">
                <b className="text-slate-600">{tk.label}</b> cannot be sent yet: {tk.blockers.join(" ")}
              </div>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" disabled={!taskSelection.selected.length}
              onClick={() => {
                const chosen = taskSelection.tasks.filter((tk) => taskSelection.selected.includes(tk.guid));
                queueRef.current = chosen.map((tk) => tk.guid);
                setTaskSelection(null);
                openTask(chosen[0]);
              }}
              className="rounded-xl bg-indigo-600 px-4 py-2 text-sm font-bold text-white hover:bg-indigo-700 disabled:opacity-50">
              {taskSelection.selected.length > 1 ? `Preview ${taskSelection.selected.length} mails, one by one` : "Preview the mail"}
            </button>
            <button type="button" onClick={() => setTaskSelection(null)} className="text-xs font-semibold text-slate-500 hover:underline">Not now</button>
          </div>
        </div>
      )}

      {taskTemplateChoice && (
        <div className="space-y-3 rounded-2xl border border-indigo-200 bg-white p-4">
          <p className="text-sm font-bold text-slate-800 flex items-center gap-1.5"><Mail size={15} className="text-indigo-600" /> Which dispatch mail template?</p>
          <p className="text-xs text-slate-500">There is more than one Dispatch Tracking template. Pick the one to use; the preview opens next.</p>
          <div className="space-y-2">
            {taskTemplateChoice.templates.map((tpl) => (
              <button key={tpl.guid} type="button" onClick={() => openTask(taskTemplateChoice.task, tpl.guid)}
                className="w-full rounded-xl border border-slate-200 px-4 py-3 text-left transition hover:border-indigo-300 hover:bg-indigo-50">
                <p className="text-sm font-bold text-slate-800">{tpl.templateName}</p>
                <p className="truncate text-[11px] text-slate-500">{tpl.emailSubject}</p>
              </button>
            ))}
          </div>
          <button type="button" onClick={() => setTaskTemplateChoice(null)} className="text-xs font-semibold text-slate-500 hover:underline">Cancel</button>
        </div>
      )}

      {!templatePicker && !emailDraft && !taskTemplateChoice && !taskSelection && (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm font-bold text-slate-800 flex items-center gap-1.5"><History size={15} className="text-indigo-600" /> {dispatchOnly ? "Dispatch & warranty mails" : "Email History"}</p>
            {!dispatchOnly && <div className="flex items-center gap-2">
              <button
                onClick={startWithTemplate}
                className="flex items-center gap-1.5 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 px-3 py-1.5 rounded-lg transition"
              >
                <FileText size={13} /> Template
              </button>
              <button
                onClick={startBlankCompose}
                className="flex items-center gap-1.5 text-xs font-bold text-slate-600 border border-slate-200 hover:border-indigo-300 hover:text-indigo-600 px-3 py-1.5 rounded-lg transition"
              >
                <PenSquare size={13} /> Compose
              </button>
            </div>}
          </div>

          {(() => {
            const open = tasks.filter((t) => t.status === "Pending");
            const done = tasks.filter((t) => t.status !== "Pending");
            return (
              <div className="border border-slate-200 rounded-xl overflow-hidden">
                <div className="flex items-center justify-between gap-2 px-3.5 py-2 bg-slate-50 border-b border-slate-100">
                  <p className="text-xs font-bold text-slate-700 flex items-center gap-1.5"><Truck size={14} className="text-indigo-600" /> Dispatch mails {open.length > 0 && <span className="text-[10px] font-bold text-white bg-amber-500 rounded-full px-1.5 py-0.5">{open.length} to send</span>}</p>
                  <button onClick={findDispatchMails} disabled={taskBusy === "find"} className="text-[11px] font-semibold text-indigo-600 hover:underline disabled:opacity-50">
                    {taskBusy === "find" ? "Checking…" : "Check this order"}
                  </button>
                </div>
                {tasks.length === 0 ? (
                  <p className="px-3.5 py-3 text-[11px] text-slate-400">No dispatch mail is due. They appear here once the courier and tracking ID are saved (client tracking mail, and warranty mails for brands set in Settings &gt; Dispatch Mails).</p>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {open.map((t) => (
                      <div key={t.guid} className="px-3.5 py-2.5 space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-sm font-bold text-slate-800 flex items-center gap-1.5">
                              {t.kind === "client_tracking" ? <Truck size={13} className="text-sky-600" /> : <ShieldCheck size={13} className="text-violet-600" />} {t.label}
                              <span className="text-[10px] font-bold text-amber-700 bg-amber-50 border border-amber-200 rounded-full px-1.5">Pending</span>
                            </p>
                            <p className="text-[11px] text-slate-500 truncate">To: {t.to || "-"}{t.cc ? ` · Cc: ${t.cc}` : ""}</p>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button onClick={() => openTask(t)} className="flex items-center gap-1 text-[11px] font-bold text-white bg-indigo-600 hover:bg-indigo-700 px-2.5 py-1.5 rounded-lg"><Eye size={12} /> Preview &amp; send</button>
                            <button onClick={() => skipTask(t)} disabled={taskBusy === t.guid} className="text-[11px] font-semibold text-slate-500 hover:text-slate-700 border border-slate-200 px-2 py-1.5 rounded-lg disabled:opacity-50">Not needed</button>
                          </div>
                        </div>
                        {t.blockers.map((b, i) => <p key={`b${i}`} className="flex items-start gap-1.5 text-[11px] text-red-700 bg-red-50 border border-red-100 rounded-lg px-2 py-1"><AlertCircle size={12} className="shrink-0 mt-0.5" /> {b}</p>)}
                        {t.warnings.map((w, i) => <p key={`w${i}`} className="flex items-start gap-1.5 text-[11px] text-amber-800 bg-amber-50 border border-amber-100 rounded-lg px-2 py-1"><AlertTriangle size={12} className="shrink-0 mt-0.5" /> {w}</p>)}
                      </div>
                    ))}
                    {done.map((t) => (
                      <div key={t.guid} className="px-3.5 py-2 flex items-center justify-between gap-2 text-[11px] text-slate-500">
                        <span className="truncate">{t.label} · {t.status === "Sent" ? `sent${t.doneBy ? ` by ${t.doneBy}` : ""}` : "skipped"}{t.toAddress ? ` to ${t.toAddress}` : ""}</span>
                        {t.status === "Sent" && <button onClick={() => openTask(t)} className="font-semibold text-indigo-600 hover:underline shrink-0">Send again</button>}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })()}

          {!historyLoading && baseHistory.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              {[["all", "All"], ["replied", "Replied"], ["noreply", "No reply yet"]].map(([id, label]) => (
                <button key={id} type="button" onClick={() => setHistFilter(id)}
                  className={`rounded-full border px-2.5 py-1 text-[11px] font-bold transition ${histFilter === id ? "border-indigo-600 bg-indigo-600 text-white" : "border-slate-200 bg-white text-slate-600 hover:border-indigo-300"}`}>
                  {label} ({id === "all" ? baseHistory.length : baseHistory.filter((h) => (id === "replied") === !!h.repliedAt).length})
                </button>
              ))}
              <input value={histSearch} onChange={(e) => setHistSearch(e.target.value)} placeholder="Search mail…"
                className="ml-auto min-w-[120px] flex-1 max-w-[220px] rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] outline-none focus:ring-2 focus:ring-indigo-100" />
            </div>
          )}

          {historyLoading ? (
            <div className="flex items-center justify-center gap-2 text-slate-500 text-sm p-10">
              <Loader2 size={18} className="animate-spin text-indigo-500" /> Loading history...
            </div>
          ) : shownHistory.length === 0 ? (
            <div className="text-center py-10 text-slate-400 border border-dashed border-slate-200 rounded-xl">
              <Mail size={24} className="mx-auto mb-2 opacity-30" />
              <p className="text-xs font-semibold">{dispatchOnly ? "No dispatch or warranty mail sent for this order yet." : "No emails sent for this order yet."}</p>
              {!dispatchOnly && <p className="text-[11px] mt-1">Use Template or Compose above to send one.</p>}
            </div>
          ) : (
            <div className="space-y-2.5 max-h-[420px] overflow-y-auto pr-0.5">
              {shownHistory.map((email) => (
                <div key={email.guid} className="border border-slate-200 rounded-xl overflow-hidden">
                  <div
                    role="button"
                    tabIndex={0}
                    title="Click to see the mail content"
                    onClick={() => setExpandedSentGuid((g) => (g === email.guid ? null : email.guid))}
                    onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setExpandedSentGuid((g) => (g === email.guid ? null : email.guid)); } }}
                    className="px-3.5 py-2.5 bg-slate-50 hover:bg-indigo-50/50 cursor-pointer transition"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-bold text-slate-800 truncate">To: {email.toAddress}</span>
                      {email.repliedAt ? (
                        <span className="flex items-center gap-1 text-[10px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-full px-2 py-0.5 shrink-0">
                          <CheckCircle size={10} /> Replied
                        </span>
                      ) : (
                        <span className="text-[10px] font-bold text-slate-400 bg-slate-100 rounded-full px-2 py-0.5 shrink-0">No reply yet</span>
                      )}
                    </div>
                    <p className="text-xs text-slate-600 truncate mt-0.5">{email.subject || "(no subject)"}</p>
                    <p className="text-[10px] text-slate-400 mt-1">{new Date(email.sentAt).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })}</p>
                  </div>
                  {expandedSentGuid === email.guid && (
                    <div className="px-3.5 py-3 border-t border-slate-100 bg-white">
                      <p className="text-[11px] text-slate-500"><b>To:</b> {email.toAddress}</p>
                      <p className="text-[11px] text-slate-500 mb-2"><b>Subject:</b> {email.subject || "(no subject)"}</p>
                      <div className="text-xs text-slate-700 max-h-64 overflow-y-auto border-t border-slate-100 pt-2">
                        <SentMailBody html={email.bodyHtml} text={email.body} />
                      </div>
                    </div>
                  )}
                  {email.replies.map((reply) => (
                    <div key={reply.guid} className="border-t border-slate-100">
                      <button
                        onClick={() => setExpandedReplyGuid((g) => (g === reply.guid ? null : reply.guid))}
                        className="w-full flex items-center justify-between gap-2 px-3.5 py-2 text-left hover:bg-indigo-50/40 transition"
                      >
                        <span className="flex items-center gap-1.5 text-xs font-semibold text-indigo-700 truncate">
                          <CornerUpLeft size={12} className="shrink-0" /> Reply from {reply.fromName || reply.fromAddress}
                        </span>
                        <span className="text-[10px] text-slate-400 shrink-0">{new Date(reply.receivedAt).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}</span>
                      </button>
                      {expandedReplyGuid === reply.guid && (
                        <div className="px-3.5 pb-3 text-xs text-slate-700 whitespace-pre-wrap">
                          <div className="mb-2 flex flex-wrap gap-1.5 whitespace-normal">
                            <button onClick={() => startReply(email, reply, "reply")} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 transition hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700"><Reply size={12} /> Reply</button>
                            <button
                              onClick={() => startReply(email, reply, "replyAll")}
                              disabled={!canReplyAll(reply)}
                              title={canReplyAll(reply) ? "Reply to everyone on this mail" : "The other people on this mail were not saved for older mails; use Reply"}
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 transition hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:border-slate-200 disabled:hover:bg-white disabled:hover:text-slate-700"
                            ><ReplyAll size={12} /> Reply all</button>
                            <button onClick={() => startReply(email, reply, "forward")} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 transition hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700"><Forward size={12} /> Forward</button>
                          </div>
                          {reply.bodyText ? <QuotedText text={reply.bodyText} /> : (reply.bodyHtml
                            // sandboxed (no scripts) so a received mail's HTML can never run anything in the app
                            ? <iframe title="Reply content" sandbox="" srcDoc={reply.bodyHtml} className="w-full h-64 border border-slate-200 rounded bg-white" />
                            : "(empty message)")}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {templatePicker && (
        <div className="space-y-3">
          <button onClick={dispatchOnly ? () => (onAllDone ? onAllDone() : backToHistory()) : backToHistory} className="flex items-center gap-1.5 text-xs font-bold text-slate-500 hover:text-indigo-600">
            <History size={13} /> {dispatchOnly ? "Close" : "Back to History"}
          </button>
          <div className="border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 bg-slate-50 border-b border-slate-200">
              <p className="text-sm font-bold text-slate-800">{dispatchOnly ? "Choose Dispatch / Warranty Template" : "Choose Template"}</p>
              <p className="text-[11px] text-slate-400">The template you pick also decides which connected email account this sends from</p>
            </div>
            <div className="p-3 space-y-2 max-h-[320px] overflow-y-auto">
              {templatePicker.templates.length === 0 ? (
                <div className="text-center py-6 text-slate-400">
                  <Mail size={24} className="mx-auto mb-2 opacity-30" />
                  <p className="text-xs font-semibold">No email templates configured yet.</p>
                  <p className="text-[11px] mt-1">Add one under Settings &gt; Email Templates first.</p>
                </div>
              ) : (
                templatePicker.templates.map((tpl) => (
                  <button
                    key={tpl.guid}
                    onClick={() => pickTemplate(tpl)}
                    className={`w-full text-left p-3 rounded-xl border-2 transition-all ${pickedTemplateGuid === tpl.guid ? "border-indigo-400 bg-indigo-50" : "border-slate-200 hover:border-indigo-300 hover:bg-indigo-50/50"}`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-sm font-bold text-slate-700">{tpl.templateName}</div>
                      <span className="text-[10px] font-bold text-indigo-600 bg-indigo-50 px-1.5 py-0.5 rounded-full uppercase shrink-0">{tpl.purpose}</span>
                    </div>
                    <div className="text-[11px] text-slate-400 mt-0.5 truncate">{tpl.emailSubject}</div>
                  </button>
                ))
              )}
            </div>
          </div>

          <div className="flex gap-2">
            <button
              onClick={confirmTemplate}
              disabled={!pickedTemplateGuid}
              className="flex-1 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 disabled:cursor-not-allowed text-white text-sm font-bold py-2.5 rounded-xl transition"
            >
              Continue to Compose
            </button>
            {!dispatchOnly && <button
              onClick={skipTemplate}
              className="px-4 text-sm font-bold text-slate-500 hover:text-indigo-600 border border-slate-200 hover:border-indigo-300 rounded-xl transition"
            >
              Skip — write from scratch
            </button>}
          </div>
        </div>
      )}

      {!templatePicker && emailDraft?.loading && (
        <div className="flex items-center justify-center gap-2 text-slate-500 text-sm p-10">
          <Loader2 size={18} className="animate-spin text-indigo-500" /> Loading template...
        </div>
      )}

      {!templatePicker && emailDraft && !emailDraft.loading && (
        <div className="border border-slate-200 rounded-xl overflow-hidden">
          <div className="flex items-center justify-between px-4 py-2.5 bg-slate-50 border-b border-slate-200">
            <button onClick={backToHistory} className="flex items-center gap-1.5 text-xs font-bold text-slate-500 hover:text-indigo-600">
              <History size={13} /> Back to History
            </button>
            <div className="flex items-center gap-2">
              <button
                onClick={reopenTemplatePicker}
                className="flex items-center gap-1.5 text-[11px] font-semibold px-2.5 py-1.5 rounded-lg border border-slate-200 text-slate-600 hover:border-indigo-300 hover:text-indigo-600 transition"
              >
                <RefreshCw size={12} /> Change Template
              </button>
              <button
                onClick={() => setEmailPreview((p) => !p)}
                className={`flex items-center gap-1.5 text-[11px] font-semibold px-2.5 py-1.5 rounded-lg border transition ${emailPreview ? "bg-indigo-50 border-indigo-300 text-indigo-600" : "border-slate-200 text-slate-600 hover:border-indigo-300 hover:text-indigo-600"}`}
              >
                <Eye size={12} /> {emailPreview ? "Edit" : "Preview"}
              </button>
            </div>
          </div>

          {activeTask && (
            <div className="px-4 py-3 bg-indigo-50 border-b border-indigo-100 space-y-1.5">
              <p className="text-xs font-bold text-indigo-800 flex items-center gap-1.5">
                {activeTask.kind === "client_tracking" ? <Truck size={13} /> : <ShieldCheck size={13} />} {activeTask.label} - check the preview, then send
              </p>
              {activeTask.blockers?.map((b, i) => <p key={`b${i}`} className="flex items-start gap-1.5 text-[11px] font-semibold text-red-700"><AlertCircle size={12} className="shrink-0 mt-0.5" /> {b} Sending is blocked until this is fixed.</p>)}
              {activeTask.warnings?.map((w, i) => <p key={`w${i}`} className="flex items-start gap-1.5 text-[11px] text-amber-800"><AlertTriangle size={12} className="shrink-0 mt-0.5" /> {w}</p>)}
            </div>
          )}

          {pendingVars.length > 0 && (
            <div className="p-4 bg-amber-50 border-b border-amber-100 space-y-2.5">
              <p className="text-xs font-bold text-amber-800">
                This template uses {pendingVars.length} variable{pendingVars.length > 1 ? "s" : ""} we can&apos;t fill in from the order — enter a value for each:
              </p>
              {pendingVars.map((varName) => (
                <div key={varName} className="flex items-center gap-2">
                  <span className="shrink-0 font-mono text-[11px] font-bold text-amber-700 bg-amber-100 px-2 py-1.5 rounded-lg">{`{{${varName}}}`}</span>
                  <input
                    type="text"
                    value={pendingVarValues[varName] || ""}
                    onChange={(e) => setPendingVarValues((prev) => ({ ...prev, [varName]: e.target.value }))}
                    onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); applyPendingVar(varName); } }}
                    placeholder="Enter value"
                    className="flex-1 border border-amber-200 rounded-lg px-3 py-1.5 text-sm outline-none focus:ring-2 focus:ring-amber-300 bg-white"
                  />
                  <button
                    type="button"
                    onClick={() => applyPendingVar(varName)}
                    disabled={!pendingVarValues[varName]?.trim()}
                    className="shrink-0 text-xs font-bold text-white bg-amber-600 hover:bg-amber-700 disabled:opacity-40 px-3 py-1.5 rounded-lg transition"
                  >
                    Apply
                  </button>
                </div>
              ))}
            </div>
          )}

          {emailPreview ? (
            <div className="p-4">
              <div className="mb-3 flex items-center justify-between gap-2">
                <p className="text-[11px] font-semibold text-slate-500">This is how the mail will look. Anything wrong? You can change it before sending.</p>
                <button type="button" onClick={() => setEmailPreview(false)} className="flex shrink-0 items-center gap-1.5 rounded-lg border border-indigo-300 bg-indigo-50 px-3 py-1.5 text-xs font-bold text-indigo-700 hover:bg-indigo-100"><PenSquare size={13} /> Edit this mail</button>
              </div>
              <div className="mb-3 space-y-1 text-xs text-slate-500 border border-slate-200 rounded-xl p-3 bg-slate-50">
                {/* The preview also says which account the mail goes from, and lets it be changed here: a template names an account (so a mail
                    may start from another one than the person expects), and this window had no way to see or change it. */}
                <div className="flex items-center gap-1">
                  <span className="font-bold text-slate-700 w-14 inline-block">From:</span>
                  <select value={pickedAccountGuid || ""} onChange={(e) => setPickedAccountGuid(e.target.value || null)} className="min-w-[16rem] rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-semibold text-slate-700 outline-none focus:border-indigo-400">
                    <option value="" disabled>{accounts.filter((x) => x.isActive).length === 0 ? "No email accounts available" : "Select an email account..."}</option>
                    {accounts.filter((x) => x.isActive).map((x) => <option key={x.guid} value={x.guid}>{x.accountName} ({x.fromEmail})</option>)}
                  </select>
                </div>
                <div><span className="font-bold text-slate-700 w-14 inline-block">To:</span> {emailDraft.to || <em className="text-slate-400">—</em>}</div>
                {emailDraft.cc && <div><span className="font-bold text-slate-700 w-14 inline-block">CC:</span> {emailDraft.cc}</div>}
                {emailDraft.bcc && <div><span className="font-bold text-slate-700 w-14 inline-block">BCC:</span> {emailDraft.bcc}</div>}
                <div><span className="font-bold text-slate-700 w-14 inline-block">Sub:</span> {emailDraft.subject || <em className="text-slate-400">—</em>}</div>
              </div>
              <div className="border border-slate-200 rounded-xl p-4 bg-white min-h-[160px]">
                {!htmlIsEmpty(emailDraft.body) ? <EmailHtmlPreview html={emailDraft.body} logoSrc={logoSrc} /> : <span className="text-slate-400 italic text-sm">No body content</span>}
              </div>
              {emailAttachments.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-2">
                  {emailAttachments.map((a, i) => (
                    <button key={i} type="button" onClick={() => openAttachment(a)} title="Open this file" className="flex items-center gap-1 bg-slate-100 hover:bg-indigo-50 text-slate-600 hover:text-indigo-700 text-xs px-2.5 py-1 rounded-full border border-slate-200 hover:border-indigo-200">
                      <FileText size={11} /> {a.name} <ExternalLink size={10} className="text-slate-400" />
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="p-4 space-y-3">
              <div>
                <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wide mb-1">Email Account</label>
                <select
                  value={pickedAccountGuid || ""}
                  onChange={(e) => setPickedAccountGuid(e.target.value || null)}
                  className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-indigo-400 outline-none bg-white"
                >
                  <option value="" disabled>
                    {accounts.filter((a) => a.isActive).length === 0 ? "No email accounts available" : "Select an email account…"}
                  </option>
                  {accounts.filter((a) => a.isActive).map((a) => (
                    <option key={a.guid} value={a.guid}>{a.accountName} ({a.fromEmail})</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wide mb-1">To</label>
                {/* Only when the order has more than one address is there anything to choose; with a single one it is already filled in below. */}
                {(emailDraft.recipientOptions?.length || 0) > 1 && (
                  <div className="flex flex-wrap gap-1.5 mb-1.5">
                    {emailDraft.recipientOptions.map((opt) => {
                      const current = String(emailDraft.to || "").split(/[,;\s]+/).filter(Boolean).map((e) => e.toLowerCase());
                      const on = current.includes(opt.email.toLowerCase());
                      return (
                        <button
                          key={opt.email}
                          type="button"
                          onClick={() => setEmailDraft((d) => {
                            const list = String(d.to || "").split(/[,;\s]+/).filter(Boolean);
                            const has = list.some((e) => e.toLowerCase() === opt.email.toLowerCase());
                            const next = has ? list.filter((e) => e.toLowerCase() !== opt.email.toLowerCase()) : [...list, opt.email];
                            return { ...d, to: next.join(", ") };
                          })}
                          title={opt.label}
                          className={`text-left px-2.5 py-1 rounded-lg border text-[11px] font-semibold transition-colors ${on ? "bg-indigo-50 border-indigo-300 text-indigo-700" : "bg-white border-slate-200 text-slate-500 hover:border-indigo-200"}`}
                        >
                          <span className="block leading-tight">{opt.email}</span>
                          <span className="block text-[9px] font-bold uppercase tracking-wide opacity-60">{opt.label}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
                <input type="text" value={emailDraft.to} onChange={(e) => setEmailDraft((d) => ({ ...d, to: e.target.value }))} placeholder="recipient@example.com" className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-indigo-400 outline-none" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wide mb-1">CC</label>
                  <input type="text" value={emailDraft.cc} onChange={(e) => setEmailDraft((d) => ({ ...d, cc: e.target.value }))} placeholder="cc@example.com" className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-indigo-400 outline-none" />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wide mb-1">BCC</label>
                  <input type="text" value={emailDraft.bcc} onChange={(e) => setEmailDraft((d) => ({ ...d, bcc: e.target.value }))} placeholder="bcc@example.com" className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-indigo-400 outline-none" />
                </div>
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wide mb-1">Subject</label>
                <input type="text" value={emailDraft.subject} onChange={(e) => setEmailDraft((d) => ({ ...d, subject: e.target.value }))} placeholder="Email subject" className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-indigo-400 outline-none" />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wide mb-1">Body</label>
                <RichTextEditor
                  value={emailDraft.body}
                  onChange={(html) => setEmailDraft((d) => ({ ...d, body: html }))}
                  placeholder="Write your email..."
                  minHeight={360}
                />
                {String(emailDraft.body || "").includes("{{COMPANY_LOGO}}") && (
                  <div className="mt-2 flex items-center gap-3 border border-dashed border-indigo-200 bg-indigo-50/50 rounded-lg px-3 py-2">
                    <div className="shrink-0">
                      <LogoText text="{{COMPANY_LOGO}}" logoSrc={logoSrc} />
                    </div>
                    <p className="text-[11px] text-slate-500 leading-snug">
                      <span className="font-bold text-indigo-600">{"{{COMPANY_LOGO}}"}</span> in the body is replaced by this company logo when the mail is sent. Click <b>Preview</b> to see the whole mail.
                    </p>
                  </div>
                )}
              </div>
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wide">Attachments</label>
                  <button onClick={() => emailFileRef.current?.click()} className="flex items-center gap-1 text-[11px] font-semibold text-indigo-600 hover:text-indigo-700 bg-indigo-50 hover:bg-indigo-100 px-2.5 py-1 rounded-lg border border-indigo-200 transition">
                    <Plus size={11} /> Add File
                  </button>
                  <input ref={emailFileRef} type="file" multiple className="hidden" onChange={handleEmailFileAdd} />
                </div>
                {orderDocs.length > 0 && (
                  <div className="mb-2.5 rounded-xl border border-indigo-200 bg-indigo-50/40 p-2.5">
                    <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                      <p className="text-[11px] font-bold text-indigo-800">Attach order documents? Tick the ones to send</p>
                      <div className="flex items-center gap-3 text-[11px] font-semibold">
                        <button type="button" onClick={() => setEmailAttachments((prev) => [...prev, ...orderDocs.filter((d) => !prev.some((a) => a.ref && a.filename === d.filename)).map(docToAttachment)])} className="text-indigo-600 hover:underline">Select all</button>
                        <button type="button" onClick={() => setEmailAttachments((prev) => prev.filter((a) => !(a.ref && !a.template && orderDocs.some((d) => d.filename === a.filename))))} className="text-slate-500 hover:underline">None</button>
                      </div>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1">
                      {orderDocs.map((d) => {
                        const on = emailAttachments.some((a) => a.ref && a.filename === d.filename);
                        return (
                          <label key={d.filename} className={`flex cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs transition ${on ? "border-indigo-300 bg-white font-semibold text-indigo-800" : "border-slate-200 bg-white/60 text-slate-600 hover:bg-white"}`}>
                            <input type="checkbox" checked={on} className="accent-indigo-600"
                              onChange={() => setEmailAttachments((prev) => (on ? prev.filter((a) => !(a.ref && a.filename === d.filename)) : [...prev, docToAttachment(d)]))} />
                            <FileText size={12} className="shrink-0 text-slate-400" />
                            <span className="truncate">{d.displayName || d.label}</span>
                          </label>
                        );
                      })}
                    </div>
                    {!emailAttachments.some((a) => a.ref && !a.template) && <p className="mt-1.5 text-[10px] text-slate-400">No order document is attached right now.</p>}
                  </div>
                )}
                {emailAttachments.length === 0 ? (
                  <p className="text-[11px] text-slate-400 italic">No attachments</p>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {emailAttachments.map((a, i) => (
                      <div key={i} className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1">
                        <FileText size={11} className="text-slate-400" />
                        <button type="button" onClick={() => openAttachment(a)} title="Open this file" className="flex items-center gap-1 text-xs text-slate-700 hover:text-indigo-600 hover:underline max-w-[180px]">
                          <span className="truncate">{a.name}</span>
                          <ExternalLink size={10} className="shrink-0 text-slate-400" />
                        </button>
                        {a.ref
                          ? <span className="text-[10px] font-bold text-indigo-500 bg-indigo-50 px-1.5 rounded">order doc</span>
                          : <span className="text-[10px] text-slate-400">({(a.size / 1024).toFixed(0)}KB)</span>}
                        <button onClick={() => setEmailAttachments((prev) => prev.filter((_, j) => j !== i))} className="text-red-400 hover:text-red-600 ml-1">
                          <X size={11} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          <div className="flex items-center justify-between px-4 py-3 border-t border-slate-200 bg-slate-50">
            <div>
              {(() => {
                // the account the mail will leave from, said right next to Send (the template names an account, which is easy to miss in the form above)
                const acc = accounts.find((x) => x.guid === pickedAccountGuid);
                return acc ? <p className="mb-1 text-xs font-semibold text-slate-600">Will be sent from <b className="text-indigo-700">{acc.accountName}</b> ({acc.fromEmail})</p> : null;
              })()}
              {emailError && <p className="text-xs text-red-600 flex items-center gap-1"><AlertCircle size={12} /> {emailError}</p>}
              {emailSent && <p className="text-xs text-emerald-600 flex items-center gap-1"><CheckCircle size={12} /> Email sent successfully!</p>}
            </div>
            <button
              onClick={handleSendEmail}
              disabled={emailSending || emailSent || pendingVars.length > 0 || !pickedAccountGuid || !!activeTask?.blockers?.length}
              title={pendingVars.length > 0 ? "Fill in the variables above first" : !pickedAccountGuid ? "Pick an email account first" : undefined}
              className="flex items-center gap-2 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-sm font-bold px-5 py-2 rounded-xl transition"
            >
              {emailSending ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
              {emailSending ? "Sending..." : emailSent ? "Sent!" : "Send Email"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
