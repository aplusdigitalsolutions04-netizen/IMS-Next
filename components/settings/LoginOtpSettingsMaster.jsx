"use client";
import React, { useEffect, useState } from "react";
import { MailCheck, Loader2, Save, RotateCcw, Plus, Send } from "lucide-react";
import Swal from "sweetalert2";
import { loginOtpSettingsService } from "@/lib/services/loginOtpSettingsService";
import { useCompany } from "@/lib/client/CompanyContext";
import RichTextEditor from "@/components/settings/RichTextEditor";
import EmailHtmlPreview from "@/components/common/EmailHtmlPreview";

const VARIABLES = [
  ["{{OTP}}", "the 6-digit code (required)"],
  ["{{USER_NAME}}", "name of the person logging in"],
  ["{{EXPIRY_MINUTES}}", "validity in minutes"],
  ["{{COMPANY_NAME}}", "company name"],
  ["{{COMPANY_LOGO}}", "company logo"],
];

const SAMPLE = { OTP: "483920", USER_NAME: "Rahul Sharma", COMPANY_NAME: "A Plus Digital Solutions" };

const fillSample = (text, expiry) =>
  Object.entries({ ...SAMPLE, EXPIRY_MINUTES: String(expiry) }).reduce((acc, [k, v]) => acc.split(`{{${k}}}`).join(v), text || "");

function NumberField({ label, hint, value, onChange, min, max }) {
  return (
    <div>
      <label className="text-xs font-bold text-slate-500 uppercase tracking-wide block mb-1">{label}</label>
      <input
        type="number"
        min={min}
        max={max}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500 bg-slate-50/50"
      />
      <p className="text-[11px] text-slate-400 mt-1">{hint}</p>
    </div>
  );
}

export default function LoginOtpSettingsMaster() {
  const { activeCompany } = useCompany();
  const [form, setForm] = useState(null);
  const [defaults, setDefaults] = useState(null);
  const [saving, setSaving] = useState(false);
  const [accounts, setAccounts] = useState([]);
  const [adding, setAdding] = useState(false);
  const [newAcc, setNewAcc] = useState({ kind: "gmail", fromName: "", smtpUser: "", smtpPass: "", smtpHost: "", smtpPort: 465, smtpSecure: true });
  const [addBusy, setAddBusy] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const { settings, defaults: d } = await loginOtpSettingsService.get();
        setForm({ ...settings });
        setDefaults(d);
        setAccounts(await loginOtpSettingsService.accounts().catch(() => []));
      } catch (err) {
        Swal.fire("Error", err.response?.data?.message || err.message || "Failed to load Login OTP settings", "error");
      }
    })();
  }, []);

  if (!form) {
    return <div className="flex items-center justify-center py-24 text-slate-400"><Loader2 className="animate-spin" /></div>;
  }

  const set = (patch) => setForm((f) => ({ ...f, ...patch }));

  const save = async () => {
    setSaving(true);
    try {
      await loginOtpSettingsService.save({
        enabled: form.enabled,
        expiryMinutes: Number(form.expiryMinutes),
        maxAttempts: Number(form.maxAttempts),
        resendSeconds: Number(form.resendSeconds),
        emailSubject: form.emailSubject,
        emailBody: form.emailBody,
        senderAccountGuid: form.senderAccountGuid || "",
      });
      Swal.fire({ title: "Saved", text: "Login OTP settings updated.", icon: "success", timer: 1400, showConfirmButton: false });
    } catch (err) {
      Swal.fire("Error", err.response?.data?.message || err.message || "Failed to save", "error");
    } finally {
      setSaving(false);
    }
  };

  const addMailbox = async () => {
    const gmail = newAcc.kind === "gmail";
    setAddBusy(true);
    try {
      const res = await loginOtpSettingsService.addAccount({
        smtpUser: newAcc.smtpUser, smtpPass: newAcc.smtpPass, fromName: newAcc.fromName, fromEmail: newAcc.smtpUser,
        smtpHost: gmail ? "smtp.gmail.com" : newAcc.smtpHost, smtpPort: gmail ? 587 : newAcc.smtpPort, smtpSecure: gmail ? false : newAcc.smtpSecure,
      });
      setAccounts(await loginOtpSettingsService.accounts());
      set({ senderAccountGuid: res.guid });
      setAdding(false);
      setNewAcc((a) => ({ ...a, smtpPass: "" }));
      Swal.fire({ title: res.existing ? "Already added" : "Mailbox added", text: "It is selected. Press Save to start using it for OTP mails.", icon: "success" });
    } catch (err) {
      Swal.fire("Error", err.response?.data?.message || err.message || "Could not add the mailbox", "error");
    } finally {
      setAddBusy(false);
    }
  };

  const resetMail = () => set({ emailSubject: defaults.emailSubject, emailBody: defaults.emailBody });

  const logoSrc = activeCompany?.logoFilename ? `/uploads/${activeCompany.logoFilename}` : null;

  return (
    <div className="space-y-6 animate-page-enter p-4 sm:p-6 w-full">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center"><MailCheck size={22} /></div>
          <div>
            <h1 className="text-2xl font-extrabold tracking-tight text-slate-800">Login OTP Settings</h1>
            <p className="text-xs text-slate-400">
              The email a user gets after entering the correct password, and the OTP rules.
              {form.updatedBy ? ` Last saved by ${form.updatedBy}.` : ""}
            </p>
          </div>
        </div>
        <button
          onClick={save}
          disabled={saving}
          className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white text-sm font-bold disabled:opacity-50 transition-colors"
        >
          {saving ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />} Save
        </button>
      </div>

      <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
        <label className="flex items-center gap-3 cursor-pointer">
          <input type="checkbox" checked={form.enabled} onChange={(e) => set({ enabled: e.target.checked })} className="w-4 h-4 accent-emerald-500" />
          <span className="text-sm font-bold text-slate-700">Require email OTP after password</span>
        </label>
        {!form.enabled && (
          <p className="text-xs text-amber-600 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
            OTP is OFF: anyone with just a password can log in.
          </p>
        )}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <NumberField label="OTP validity (minutes)" hint="1 – 30" min={1} max={30} value={form.expiryMinutes} onChange={(v) => set({ expiryMinutes: v })} />
          <NumberField label="Wrong attempts allowed" hint="1 – 10, then the OTP is cancelled" min={1} max={10} value={form.maxAttempts} onChange={(v) => set({ maxAttempts: v })} />
          <NumberField label="Resend gap (seconds)" hint="10 – 600" min={10} max={600} value={form.resendSeconds} onChange={(v) => set({ resendSeconds: v })} />
        </div>
      </section>

      <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <h2 className="flex items-center gap-2 text-sm font-black text-slate-700 uppercase tracking-wide"><Send size={15} /> Send OTP from</h2>
          <button type="button" onClick={() => setAdding((v) => !v)} className="flex items-center gap-1.5 text-xs font-bold text-emerald-600 hover:text-emerald-700">
            <Plus size={14} /> {adding ? "Cancel" : "Add a Gmail / webmail mailbox"}
          </button>
        </div>
        <div>
          <select value={form.senderAccountGuid || ""} onChange={(e) => set({ senderAccountGuid: e.target.value })}
            className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm bg-slate-50/50 focus:outline-none focus:ring-2 focus:ring-emerald-500">
            <option value="">Automatic (the system general mail account)</option>
            {accounts.map((a) => <option key={a.guid} value={a.guid}>{a.accountName} - {a.fromEmail}</option>)}
          </select>
          <p className="text-[11px] text-slate-400 mt-1">The OTP mail is sent from this mailbox. If it is later switched off or deleted, the automatic account is used so nobody is locked out. Press Save after choosing.</p>
        </div>
        {adding && (
          <div className="rounded-xl border border-emerald-100 bg-emerald-50/40 p-4 space-y-3">
            <div className="flex gap-2">
              {[["gmail", "Gmail"], ["webmail", "Webmail / other"]].map(([k, l]) => (
                <button key={k} type="button" onClick={() => setNewAcc((a) => ({ ...a, kind: k }))}
                  className={`px-4 py-1.5 rounded-lg text-xs font-bold border ${newAcc.kind === k ? "bg-emerald-600 text-white border-emerald-600" : "bg-white text-slate-600 border-slate-200"}`}>{l}</button>
              ))}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input value={newAcc.smtpUser} onChange={(e) => setNewAcc((a) => ({ ...a, smtpUser: e.target.value }))} placeholder="Email address (login)" className="px-3 py-2 border border-slate-200 rounded-xl text-sm bg-white" />
              <input type="password" value={newAcc.smtpPass} onChange={(e) => setNewAcc((a) => ({ ...a, smtpPass: e.target.value }))} placeholder={newAcc.kind === "gmail" ? "Gmail App Password" : "Mailbox password"} autoComplete="new-password" className="px-3 py-2 border border-slate-200 rounded-xl text-sm bg-white" />
              <input value={newAcc.fromName} onChange={(e) => setNewAcc((a) => ({ ...a, fromName: e.target.value }))} placeholder="Sender name shown in the mail (optional)" className="px-3 py-2 border border-slate-200 rounded-xl text-sm bg-white sm:col-span-2" />
              {newAcc.kind === "webmail" && (
                <>
                  <input value={newAcc.smtpHost} onChange={(e) => setNewAcc((a) => ({ ...a, smtpHost: e.target.value }))} placeholder="SMTP host (e.g. smtp.yourdomain.com)" className="px-3 py-2 border border-slate-200 rounded-xl text-sm bg-white" />
                  <div className="flex items-center gap-3">
                    <input type="number" value={newAcc.smtpPort} onChange={(e) => setNewAcc((a) => ({ ...a, smtpPort: e.target.value }))} placeholder="Port" className="w-24 px-3 py-2 border border-slate-200 rounded-xl text-sm bg-white" />
                    <label className="flex items-center gap-2 text-xs font-semibold text-slate-600"><input type="checkbox" checked={newAcc.smtpSecure} onChange={(e) => setNewAcc((a) => ({ ...a, smtpSecure: e.target.checked }))} className="accent-emerald-500" /> SSL (465 = on, 587 = off)</label>
                  </div>
                </>
              )}
            </div>
            {newAcc.kind === "gmail" && <p className="text-[11px] text-slate-500">Gmail needs an <b>App Password</b> (Google Account &gt; Security &gt; 2-Step Verification &gt; App passwords), not your normal password. smtp.gmail.com / 587 is filled in for you.</p>}
            <button type="button" onClick={addMailbox} disabled={addBusy || !newAcc.smtpUser || !newAcc.smtpPass || (newAcc.kind === "webmail" && !newAcc.smtpHost)}
              className="flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white text-sm font-bold disabled:opacity-50">
              {addBusy ? <Loader2 size={15} className="animate-spin" /> : <Plus size={15} />} Test and add mailbox
            </button>
          </div>
        )}
      </section>

      <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-black text-slate-700 uppercase tracking-wide">OTP email</h2>
          <button onClick={resetMail} className="flex items-center gap-1.5 text-xs font-bold text-slate-500 hover:text-emerald-600">
            <RotateCcw size={13} /> Reset to default
          </button>
        </div>

        <div className="flex flex-wrap gap-2">
          {VARIABLES.map(([v, d]) => (
            <span key={v} title={d} className="text-[11px] font-mono bg-slate-100 text-slate-600 rounded-md px-2 py-1">{v}</span>
          ))}
        </div>

        <div>
          <label className="text-xs font-bold text-slate-500 uppercase tracking-wide block mb-1">Subject</label>
          <input
            type="text"
            value={form.emailSubject}
            onChange={(e) => set({ emailSubject: e.target.value })}
            className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500 bg-slate-50/50"
          />
        </div>

        <div>
          <label className="text-xs font-bold text-slate-500 uppercase tracking-wide block mb-1">Body</label>
          <RichTextEditor value={form.emailBody} onChange={(html) => set({ emailBody: html })} minHeight={220} />
        </div>

        <div>
          <label className="text-xs font-bold text-slate-500 uppercase tracking-wide block mb-1">Preview (sample values)</label>
          <div className="border border-slate-200 rounded-xl p-4 bg-slate-50/50">
            <p className="text-xs text-slate-400 mb-2">Subject: <span className="font-bold text-slate-600">{fillSample(form.emailSubject, form.expiryMinutes)}</span></p>
            <EmailHtmlPreview html={fillSample(form.emailBody, form.expiryMinutes)} logoSrc={logoSrc} />
          </div>
        </div>
      </section>
    </div>
  );
}
