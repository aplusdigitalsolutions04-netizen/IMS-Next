"use client";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { Camera, Loader2, Trash2, Upload, CheckCircle2, XCircle } from "lucide-react";
import Swal from "sweetalert2";
import { dashboardBannerService } from "@/lib/services/dashboardBannerService";

const errMsg = (err, fallback) => err?.response?.data?.message || err?.message || fallback;

const SECTION_OPTIONS = [
  { id: "platformOrders", label: "Platform Orders (donut chart)" },
  { id: "orderStages", label: "Order stages (Processing to Completed)" },
  { id: "quickActions", label: "Quick actions" },
  { id: "recentOrders", label: "Recent orders table" },
];
const ACTION_OPTIONS = [
  { id: "create", label: "Create Order" },
  { id: "stockIn", label: "Stock In" },
  { id: "transfer", label: "Godown Transfer" },
  { id: "companyTransfer", label: "Company Transfer" },
  { id: "warranty", label: "Warranty Certificate" },
];

const DOS = [
  "A transparent PNG: only the object, with no white box or border around it (a printer, a few parcel boxes, your product).",
  "About 800 x 400 px, wider than it is tall, under 5 MB.",
  "The object sits at the bottom right with little empty space under it.",
];
const DONTS = [
  "A card, gift tag or poster with its own border and white background.",
  "A logo or a picture with text on it (the banner already has text).",
  "A normal photo with a plain or coloured background.",
];

export default function DashboardPhotoSettings() {
  const [filename, setFilename] = useState(null);
  const [title, setTitle] = useState("");
  const [subtitle, setSubtitle] = useState("");
  const [saved, setSaved] = useState({ title: "", subtitle: "" });
  const [savingText, setSavingText] = useState(false);
  const allSections = Object.fromEntries(SECTION_OPTIONS.map((o) => [o.id, true]));
  const [sections, setSections] = useState(allSections);
  const [actions, setActions] = useState(ACTION_OPTIONS.map((o) => o.id));
  const [savedLayout, setSavedLayout] = useState(null);
  const [savingLayout, setSavingLayout] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef(null);

  const load = useCallback(async () => {
    try {
      const r = await dashboardBannerService.get();
      setFilename(r?.filename || null);
      setTitle(r?.title || "");
      setSubtitle(r?.subtitle || "");
      setSaved({ title: r?.title || "", subtitle: r?.subtitle || "" });
      const secs = Object.fromEntries(SECTION_OPTIONS.map((o) => [o.id, r?.sections?.[o.id] !== false]));
      const acts = r?.quickActions || ACTION_OPTIONS.map((o) => o.id);
      setSections(secs);
      setActions(acts);
      setSavedLayout(JSON.stringify({ secs, acts: [...acts].sort() }));
    } catch (err) {
      Swal.fire("Could not load", errMsg(err, "Failed to load the dashboard photo."), "error");
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const onFile = async (file) => {
    if (!file) return;
    setBusy(true);
    try {
      const r = await dashboardBannerService.upload(file);
      setFilename(r?.filename || null);
      Swal.fire({ toast: true, position: "top-end", icon: "success", title: "Dashboard photo updated", showConfirmButton: false, timer: 1800 });
    } catch (err) {
      Swal.fire("Could not upload", errMsg(err, "Please try a smaller JPG, PNG or WEBP photo."), "error");
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    const ok = await Swal.fire({ title: "Remove the photo?", text: "The dashboard banner will go back to the default icons.", icon: "question", showCancelButton: true, confirmButtonText: "Remove" });
    if (!ok.isConfirmed) return;
    setBusy(true);
    try {
      await dashboardBannerService.remove();
      setFilename(null);
    } catch (err) {
      Swal.fire("Could not remove", errMsg(err, "Please try again."), "error");
    } finally {
      setBusy(false);
    }
  };

  const textDirty = title !== saved.title || subtitle !== saved.subtitle;
  const saveText = async () => {
    setSavingText(true);
    try {
      const r = await dashboardBannerService.saveText(title, subtitle);
      setSaved({ title: r?.title || "", subtitle: r?.subtitle || "" });
      setTitle(r?.title || "");
      setSubtitle(r?.subtitle || "");
      Swal.fire({ toast: true, position: "top-end", icon: "success", title: "Banner text saved", showConfirmButton: false, timer: 1800 });
    } catch (err) {
      Swal.fire("Could not save", errMsg(err, "Please try again."), "error");
    } finally {
      setSavingText(false);
    }
  };

  const layoutDirty = savedLayout !== JSON.stringify({ secs: sections, acts: [...actions].sort() });
  const saveLayout = async () => {
    setSavingLayout(true);
    try {
      await dashboardBannerService.saveLayout(sections, actions);
      setSavedLayout(JSON.stringify({ secs: sections, acts: [...actions].sort() }));
      Swal.fire({ toast: true, position: "top-end", icon: "success", title: "Dashboard layout saved", showConfirmButton: false, timer: 1800 });
    } catch (err) {
      Swal.fire("Could not save", errMsg(err, "Please try again."), "error");
    } finally {
      setSavingLayout(false);
    }
  };
  const toggleAction = (id) => setActions((a) => (a.includes(id) ? a.filter((x) => x !== id) : [...a, id]));

  const url = dashboardBannerService.urlFor(filename);
  const previewTitle = (title.trim() || "Welcome back, {name}").split("{name}").join("Your Name");
  const previewSubtitle = subtitle.trim() || "Here's a quick overview of your inventory, orders and stock.";

  return (
    <div className="w-full space-y-5">
      <div className="bg-white border border-slate-200 rounded-2xl shadow-sm p-5 space-y-4">
        <div className="flex items-center gap-2">
          <div className="p-2 bg-gradient-to-br from-indigo-500 to-violet-600 rounded-xl shadow-md"><Camera size={14} className="text-white" /></div>
          <div>
            <h2 className="text-sm font-bold text-slate-800">Welcome banner: photo and text</h2>
            <p className="text-xs text-slate-400">Shown on the right of the welcome banner on the Dashboard, for everyone.</p>
          </div>
        </div>

        {/* live preview of the banner */}
        <div className="relative overflow-hidden rounded-2xl border border-indigo-100 bg-gradient-to-r from-indigo-50 via-violet-50 to-indigo-100 px-6 py-4 min-h-[112px]">
          <span className="absolute left-0 top-4 bottom-4 w-1 rounded-r-full bg-indigo-600" />
          {url && !loading && <span className="pointer-events-none absolute inset-0 z-[1] bg-gradient-to-r from-indigo-50/95 via-indigo-50/60 to-transparent" />}
          <div className="relative z-10 max-w-[58%]">
            <p className="text-2xl font-extrabold text-slate-800 tracking-tight">{previewTitle}</p>
            <p className="mt-1 text-[15px] text-slate-500">{previewSubtitle}</p>
          </div>
          {loading ? (
            <Loader2 size={20} className="absolute right-8 top-1/2 -translate-y-1/2 animate-spin text-indigo-400" />
          ) : url ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img key={url} src={url} alt="Dashboard banner" className="absolute inset-0 z-0 h-full w-full object-cover object-right" />
          ) : (
            <p className="absolute right-6 top-1/2 -translate-y-1/2 text-xs font-semibold text-indigo-300">No photo yet</p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input ref={inputRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif" className="hidden"
            onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; onFile(f); }} />
          <button type="button" disabled={busy} onClick={() => inputRef.current?.click()}
            className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-indigo-700 disabled:opacity-60">
            {busy ? <Loader2 size={15} className="animate-spin" /> : <Upload size={15} />}
            {busy ? "Uploading..." : url ? "Change photo" : "Upload photo"}
          </button>
          {url && (
            <button type="button" disabled={busy} onClick={remove}
              className="inline-flex items-center gap-2 rounded-xl border border-rose-200 bg-white px-4 py-2.5 text-sm font-bold text-rose-600 transition hover:bg-rose-50 disabled:opacity-60">
              <Trash2 size={15} /> Remove
            </button>
          )}
          <span className="text-xs text-slate-400">JPG, PNG, WEBP or GIF, up to 5 MB.</span>
        </div>

        <div className="grid gap-3 border-t border-slate-100 pt-4">
          <div>
            <label className="mb-1 block text-xs font-bold uppercase tracking-wider text-slate-500">Banner heading</label>
            <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} placeholder="Welcome back, {name}"
              className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm outline-none focus:ring-2 focus:ring-indigo-500" />
            <p className="mt-1 text-[11px] text-slate-400">Write {"{name}"} where the person&apos;s name should come. Leave empty for the default.</p>
          </div>
          <div>
            <label className="mb-1 block text-xs font-bold uppercase tracking-wider text-slate-500">Banner line below</label>
            <input value={subtitle} onChange={(e) => setSubtitle(e.target.value)} maxLength={200} placeholder="Here's a quick overview of your inventory, orders and stock."
              className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm outline-none focus:ring-2 focus:ring-indigo-500" />
          </div>
          <div>
            <button type="button" disabled={!textDirty || savingText} onClick={saveText}
              className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-indigo-700 disabled:opacity-50">
              {savingText ? <Loader2 size={15} className="animate-spin" /> : null}
              {savingText ? "Saving..." : "Save text"}
            </button>
          </div>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-2xl shadow-sm p-5 space-y-4">
        <div>
          <h2 className="text-sm font-bold text-slate-800">What the Dashboard shows</h2>
          <p className="text-xs text-slate-400">Switch blocks off to hide them for everyone. The number cards, Sales and stock charts are controlled per role in Manage Roles.</p>
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
          {SECTION_OPTIONS.map((o) => (
            <label key={o.id} className="flex cursor-pointer items-center gap-2.5 rounded-xl border border-slate-200 px-3 py-2.5 text-sm text-slate-700 hover:bg-slate-50">
              <input type="checkbox" className="h-4 w-4 accent-indigo-600" checked={!!sections[o.id]} onChange={(e) => setSections((x) => ({ ...x, [o.id]: e.target.checked }))} />
              {o.label}
            </label>
          ))}
        </div>
        <div>
          <p className="mb-2 text-xs font-bold uppercase tracking-wider text-slate-500">Quick action buttons</p>
          <div className="flex flex-wrap gap-2">
            {ACTION_OPTIONS.map((o) => (
              <button key={o.id} type="button" onClick={() => toggleAction(o.id)}
                className={`rounded-full border px-3.5 py-1.5 text-xs font-bold transition ${actions.includes(o.id) ? "border-indigo-500 bg-indigo-600 text-white shadow-sm" : "border-slate-200 bg-white text-slate-500 hover:border-indigo-300"}`}>
                {o.label}
              </button>
            ))}
          </div>
          <p className="mt-1.5 text-[11px] text-slate-400">A person only sees the buttons for pages their role can open.</p>
        </div>
        <button type="button" disabled={!layoutDirty || savingLayout} onClick={saveLayout}
          className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-indigo-700 disabled:opacity-50">
          {savingLayout ? <Loader2 size={15} className="animate-spin" /> : null}
          {savingLayout ? "Saving..." : "Save layout"}
        </button>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="rounded-2xl border border-emerald-100 bg-emerald-50/50 p-4">
          <p className="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-emerald-700"><CheckCircle2 size={14} /> Looks good</p>
          <ul className="space-y-1.5 text-xs text-slate-600 list-disc pl-4">{DOS.map((t) => <li key={t}>{t}</li>)}</ul>
        </div>
        <div className="rounded-2xl border border-rose-100 bg-rose-50/50 p-4">
          <p className="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-rose-700"><XCircle size={14} /> Avoid</p>
          <ul className="space-y-1.5 text-xs text-slate-600 list-disc pl-4">{DONTS.map((t) => <li key={t}>{t}</li>)}</ul>
        </div>
      </div>
    </div>
  );
}
