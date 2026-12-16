"use client";
import React, { useEffect, useState } from "react";
import { MailCheck, Loader2, Save, RotateCcw } from "lucide-react";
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

  useEffect(() => {
    (async () => {
      try {
        const { settings, defaults: d } = await loginOtpSettingsService.get();
        setForm({ ...settings });
        setDefaults(d);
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
      });
      Swal.fire({ title: "Saved", text: "Login OTP settings updated.", icon: "success", timer: 1400, showConfirmButton: false });
    } catch (err) {
      Swal.fire("Error", err.response?.data?.message || err.message || "Failed to save", "error");
    } finally {
      setSaving(false);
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
