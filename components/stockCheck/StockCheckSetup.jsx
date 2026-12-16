"use client";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { Loader2, Save, Search, PackageSearch, Eye, EyeOff, ImagePlus, Link2, Trash2, X, Sparkles } from "lucide-react";
import Swal from "sweetalert2";
import api from "@/lib/client/apiClient";
import Pagination from "@/components/common/Pagination";

const inp = "w-full px-3 py-2 text-sm border border-slate-300 rounded-xl bg-white outline-none focus:ring-2 focus:ring-indigo-500";
const lbl = "block text-xs font-bold text-slate-500 mb-1";
const errMsg = (err, fb) => err?.response?.data?.message || err?.message || fb;
const toast = (title) => Swal.fire({ toast: true, position: "top-end", icon: "success", title, showConfirmButton: false, timer: 1400 });

// AI pictures: the AI looks the model up on the web, checks the picture is really that model, and saves it (marked "AI").
function AiPictures({ onDone }) {
  const [a, setA] = useState(null);
  const [running, setRunning] = useState(false);
  const [saving, setSaving] = useState(false);
  const loadA = useCallback(() => api.get("/stock-check/ai-images").then((r) => setA(r.data)).catch(() => {}), []);
  useEffect(() => { loadA(); }, [loadA]);
  if (!a) return null;
  const save = async () => {
    setSaving(true);
    try { setA({ ...a, ...(await api.put("/stock-check/ai-images", { autoImages: a.autoImages, autoDaily: a.autoDaily })).data }); toast("Saved"); }
    catch (err) { Swal.fire("Could not save", errMsg(err, "Failed."), "error"); } finally { setSaving(false); }
  };
  const run = async (count) => {
    const ok = await Swal.fire({ title: `Find pictures for ${count} models?`, text: "The AI searches the web for each model. This uses your OpenAI balance (a few rupees for ten models) and takes about a minute. Pictures from the web belong to their owners - use them only inside your own stock catalogue.", icon: "question", showCancelButton: true, confirmButtonText: "Start" });
    if (!ok.isConfirmed) return;
    setRunning(true);
    try {
      const r = (await api.post("/stock-check/ai-images", { count }, { timeout: 600000 })).data;
      setA((x) => ({ ...x, pending: r.pending }));
      await Swal.fire(r.stopped ? "Stopped" : "Done", r.stopped ? r.stopped : `Looked at ${r.tried} model(s): ${r.found} picture(s) added, ${r.failed} could not be matched.`, r.stopped ? "warning" : "success");
      onDone();
    } catch (err) { Swal.fire("Could not run", errMsg(err, "Failed."), "error"); } finally { setRunning(false); }
  };
  return (
    <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
      <h2 className="font-black text-slate-800 flex items-center gap-2"><span className="inline-flex items-center justify-center w-6 h-6 mr-0 rounded-full bg-indigo-600 text-white text-xs">2</span><Sparkles size={16} className="text-violet-600" /> Pictures by AI (optional)</h2>
      <p className="text-sm text-slate-500">The AI finds a picture for each in-stock model that has none, from the maker&apos;s page where it can, and checks that it is the right product. New models get one automatically. Pictures added by the AI carry an &quot;AI&quot; mark - replace or remove any that is wrong.</p>
      {!a.hasKey && <p className="text-sm font-semibold text-amber-700">No OpenAI key is set yet (Manage AI Settings).</p>}
      <div className="flex flex-wrap items-end gap-4">
        <label className="flex items-center gap-2 text-sm font-semibold text-slate-700 pb-2"><input type="checkbox" className="w-4 h-4" checked={a.autoImages} onChange={(e) => setA({ ...a, autoImages: e.target.checked })} /> Add pictures automatically</label>
        <div><label htmlFor="ai-daily" className={lbl}>At most this many models a day</label><input id="ai-daily" type="number" min="0" max="1000" value={a.autoDaily} onChange={(e) => setA({ ...a, autoDaily: e.target.value })} className={`${inp} w-32`} /></div>
        <button type="button" onClick={save} disabled={saving} className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-indigo-600 text-white text-sm font-bold hover:bg-indigo-700 disabled:opacity-50">{saving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />} Save</button>
        <span className="text-sm font-semibold text-slate-600 pb-2">{a.pending} model(s) still without a picture</span>
        <button type="button" onClick={() => run(10)} disabled={running || !a.hasKey || a.pending === 0} className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-violet-600 text-white text-sm font-bold hover:bg-violet-700 disabled:opacity-50">{running ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />} Find 10 now</button>
        <button type="button" onClick={() => run(25)} disabled={running || !a.hasKey || a.pending === 0} className="px-4 py-2 rounded-xl border border-violet-200 text-violet-700 text-sm font-bold hover:bg-violet-50 disabled:opacity-50">Find 25 now</button>
      </div>
    </section>
  );
}

// Admin: what Stock Check shows. Settings for the company you are working in, then every model with its own switches.
export default function StockCheckSetup() {
  const [s, setS] = useState(null);
  const [savingS, setSavingS] = useState(false);
  const [filters, setFilters] = useState({ brands: [], categories: [] });
  const [q, setQ] = useState("");
  const [applied, setApplied] = useState("");
  const [brandId, setBrandId] = useState("all");
  const [categoryId, setCategoryId] = useState("all");
  const [visible, setVisible] = useState("");
  const [inStockOnly, setInStockOnly] = useState(false);
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(25);
  const [list, setList] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [bulkGst, setBulkGst] = useState("");
  const [bulkMargin, setBulkMargin] = useState("");
  const fileRef = useRef(null);
  const fileFor = useRef("");

  useEffect(() => { api.get("/stock-check/settings").then((r) => setS(r.data)).catch((e) => Swal.fire("Could not load", errMsg(e, "Failed."), "error")); }, []);
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = (await api.get("/stock-check/items", { params: { q: applied, brandId, categoryId, visible, inStock: inStockOnly ? 1 : 0, page, limit, withFilters: 1 } })).data;
      setList(r);
      if (r.brands) setFilters({ brands: r.brands, categories: r.categories });
    } catch (e) { Swal.fire("Could not load", errMsg(e, "Failed."), "error"); } finally { setLoading(false); }
  }, [applied, brandId, categoryId, visible, inStockOnly, page, limit]);
  useEffect(() => { load(); }, [load]);

  const saveSettings = async () => {
    setSavingS(true);
    try { setS((await api.put("/stock-check/settings", s)).data); toast("Saved"); } catch (e) { Swal.fire("Could not save", errMsg(e, "Failed."), "error"); } finally { setSavingS(false); }
  };

  const setMany = async (target, set, ok) => {
    try { const r = await api.put("/stock-check/items", { ...target, set }); toast(r.data.filled ? `Saved. Selling price filled for ${r.data.filled} model(s) (landing price + margin)` : (ok || `Changed ${r.data.changed} model(s)`)); await load(); } catch (e) { Swal.fire("Could not change", errMsg(e, "Failed."), "error"); }
  };
  const filterTarget = { filter: { q: applied, brandId, categoryId, visible, inStock: inStockOnly } };
  const bulk = async (set, what) => {
    const n = list?.total || 0;
    const sure = await Swal.fire({ title: `${what} for all ${n} model(s) in this list?`, text: "This applies to everything the current search and filters show, on every page.", icon: "question", showCancelButton: true, confirmButtonText: "Yes, apply" });
    if (sure.isConfirmed) await setMany(filterTarget, set);
  };

  const aiOne = async (m) => {
    setBusy(m.itemVariantId);
    try {
      const r = (await api.post("/stock-check/ai-images", { count: 1, itemVariantId: m.itemVariantId }, { timeout: 180000 })).data;
      if (r.stopped) Swal.fire("Stopped", r.stopped, "warning");
      else if (r.found) toast("Picture found"); else Swal.fire("No picture found", "The AI could not find a picture it is sure about. Upload one or paste a link.", "info");
      await load();
    } catch (err) { Swal.fire("Could not run", errMsg(err, "Failed."), "error"); } finally { setBusy(""); }
  };

  const onPickFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !fileFor.current) return;
    setBusy(fileFor.current);
    try { const fd = new FormData(); fd.append("itemVariantId", fileFor.current); fd.append("file", file); await api.post("/stock-check/image", fd, { headers: { "Content-Type": "multipart/form-data" } }); toast("Picture saved"); await load(); } catch (err) { Swal.fire("Could not save", errMsg(err, "Failed."), "error"); } finally { setBusy(""); }
  };
  const fromLink = async (id) => {
    const r = await Swal.fire({ title: "Picture from a web link", input: "url", inputPlaceholder: "https://…/picture.jpg", text: "Paste the address of the picture (JPG, PNG, WEBP or GIF, under 5 MB). Use a picture you have the right to use, for example from the brand's own site.", showCancelButton: true, confirmButtonText: "Use this picture" });
    if (!r.isConfirmed || !r.value) return;
    setBusy(id);
    try { await api.post("/stock-check/image", { itemVariantId: id, url: r.value }); toast("Picture saved"); await load(); } catch (err) { Swal.fire("Could not use that link", errMsg(err, "Failed."), "error"); } finally { setBusy(""); }
  };
  const removePic = async (id) => { try { await api.delete("/stock-check/image", { params: { itemVariantId: id } }); await load(); } catch (err) { Swal.fire("Could not remove", errMsg(err, "Failed."), "error"); } };

  const commitField = (m, field, raw) => {
    const same = field === "gstRate" || field === "marginRate" ? String(m[field] ?? "") === String(raw) : Number(m.sellingPrice || 0) === Number(raw || 0);
    if (same) return;
    if (field === "sellingPrice" && (raw === "" || !(Number(raw) >= 0))) return;
    setMany({ ids: [m.itemVariantId] }, { [field]: raw }, "Saved");
  };

  if (!s) return <div className="p-10"><Loader2 className="animate-spin text-slate-400" /></div>;
  const total = list?.total || 0;

  return (
    <div className="w-full p-4 md:p-6 space-y-5">
      <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif" className="hidden" onChange={onPickFile} />
      <div className="flex flex-wrap items-center gap-4">
        <div className="bg-gradient-to-br from-emerald-500 to-teal-600 p-3.5 rounded-2xl shadow-md text-white"><PackageSearch size={24} /></div>
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-slate-800">Stock Check Setup</h1>
          <p className="text-sm font-medium text-slate-500 max-w-3xl">Decide what people see on the Stock Check page (employees and visitors): which models, the stock, and the price. Give someone the page in Manage Roles (Stock Check), and the price with its own permission.</p>
        </div>
      </div>

      <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-5">
        <h2 className="font-black text-slate-800"><span className="inline-flex items-center justify-center w-6 h-6 mr-2 rounded-full bg-indigo-600 text-white text-xs">1</span>Rules for everyone who opens Stock Check</h2>
        <div className="grid gap-5 lg:grid-cols-2">
          <div className="rounded-xl border border-slate-200 p-4 space-y-3">
            <h3 className="text-sm font-black text-slate-700">Stock</h3>
            <div><label htmlFor="ss-show" className={lbl}>Which models are listed</label>
              <select id="ss-show" value={s.showStatus || "all"} onChange={(e) => setS({ ...s, showStatus: e.target.value })} className={inp}>
                <option value="all">All (in stock, low and out of stock)</option><option value="in">In stock only</option><option value="low">Low stock only</option><option value="out">Out of stock only</option><option value="in_low">In stock and low stock</option><option value="low_out">Low stock and out of stock</option>
              </select></div>
            <div><label htmlFor="ss-qty" className={lbl}>How the stock is written</label>
              <select id="ss-qty" value={s.qtyMode} onChange={(e) => setS({ ...s, qtyMode: e.target.value })} className={inp}><option value="status">Words (In stock / Low stock / Out of stock)</option><option value="exact">The exact number</option></select></div>
            <div><label htmlFor="ss-low" className={lbl}>A model is &quot;Low stock&quot; at or below</label>
              <input id="ss-low" type="number" min={0} value={s.lowLevel} onChange={(e) => setS({ ...s, lowLevel: e.target.value })} className={inp} /></div>
          </div>
          <div className="rounded-xl border border-slate-200 p-4 space-y-3">
            <h3 className="text-sm font-black text-slate-700">Price</h3>
            <div><label htmlFor="ss-price" className={lbl}>Price shown to everyone</label>
              <select id="ss-price" value={s.everyonePrice} onChange={(e) => setS({ ...s, everyonePrice: e.target.value })} className={inp}><option value="none">No price</option><option value="ex">Price without GST</option><option value="inc">Price with GST</option><option value="both">Both: without GST and with GST</option></select></div>
            <div><label htmlFor="ss-gst" className={lbl}>GST % used when a model has none of its own</label>
              <input id="ss-gst" type="number" min={0} max={100} step="0.01" value={s.defaultGst ?? ""} onChange={(e) => setS({ ...s, defaultGst: e.target.value })} placeholder="none" className={inp} /></div>
            <div><label htmlFor="ss-margin" className={lbl}>Margin % used when a model has none of its own</label>
              <input id="ss-margin" type="number" min={0} max={1000} step="0.01" value={s.defaultMargin ?? ""} onChange={(e) => setS({ ...s, defaultMargin: e.target.value })} placeholder="none" className={inp} /></div>
            <p className="text-xs text-slate-500">The price is always the <b>selling price</b>, never the purchase price. A person who has the &quot;price&quot; permission in Manage Roles sees it whatever is chosen here. Admin sets each model&apos;s own margin % and GST % in step 3. When a model has no selling price yet, it is filled in as <b>landing price + margin</b> (the landing price already has its GST). That selling price is the price <b>with GST</b>; the price <b>without GST</b> takes the model&apos;s GST % out of it (105000 at 18% = 88,983.05). GST is never added on top. The margin is never shown to the people who look at the price.</p>
          </div>
        </div>
        <button type="button" onClick={saveSettings} disabled={savingS} className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-bold hover:bg-indigo-700 disabled:opacity-50">{savingS ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />} Save these rules</button>
      </section>

      <AiPictures onDone={() => load()} />

      <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100 space-y-3">
          <div className="flex flex-wrap items-center gap-2"><h2 className="font-black text-slate-800"><span className="inline-flex items-center justify-center w-6 h-6 mr-2 rounded-full bg-indigo-600 text-white text-xs">3</span>Models: choose what is shown, set margin, GST, price and picture</h2><span className="text-xs font-semibold text-slate-400">{total} found. Only models switched on appear on Stock Check (an Admin always sees all).</span></div>
          <form onSubmit={(e) => { e.preventDefault(); setPage(1); setApplied(q.trim()); }} className="flex flex-wrap items-end gap-3">
            <div className="min-w-[200px] flex-1"><label htmlFor="sm-q" className={lbl}>Search</label><div className="relative"><Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" /><input id="sm-q" value={q} onChange={(e) => setQ(e.target.value)} placeholder="model, brand or code" className={`${inp} pl-9`} /></div></div>
            <div><label htmlFor="sm-brand" className={lbl}>Brand</label><select id="sm-brand" value={brandId} onChange={(e) => { setBrandId(e.target.value); setPage(1); }} className={inp}><option value="all">All brands</option>{filters.brands.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></div>
            <div><label htmlFor="sm-cat" className={lbl}>Category</label><select id="sm-cat" value={categoryId} onChange={(e) => { setCategoryId(e.target.value); setPage(1); }} className={inp}><option value="all">All categories</option>{filters.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>
            <div><label htmlFor="sm-vis" className={lbl}>Shown on Stock Check</label><select id="sm-vis" value={visible} onChange={(e) => { setVisible(e.target.value); setPage(1); }} className={inp}><option value="">Any</option><option value="1">Shown</option><option value="0">Hidden</option></select></div>
            <label className="flex items-center gap-2 text-sm font-semibold text-slate-600 pb-2"><input type="checkbox" className="w-4 h-4" checked={inStockOnly} onChange={(e) => { setInStockOnly(e.target.checked); setPage(1); }} /> Only what is in stock</label>
            <button type="submit" className="px-5 py-2 rounded-xl bg-indigo-600 text-white text-sm font-bold hover:bg-indigo-700">Search</button>
          </form>
          <div className="flex flex-wrap items-center gap-2 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5">
            <span className="text-xs font-bold text-slate-500">For all {total} in this list:</span>
            <button type="button" disabled={!total} onClick={() => bulk({ visible: true }, "Show on Stock Check")} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-700 text-xs font-bold hover:bg-emerald-100 disabled:opacity-40"><Eye size={13} /> Show</button>
            <button type="button" disabled={!total} onClick={() => bulk({ visible: false }, "Hide from Stock Check")} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-600 text-xs font-bold hover:bg-slate-50 disabled:opacity-40"><EyeOff size={13} /> Hide</button>
            <span className="mx-1 text-slate-300">|</span>
            <label htmlFor="sm-bmargin" className="text-xs font-bold text-slate-500">Margin %</label>
            <input id="sm-bmargin" type="number" min={0} max={1000} step="0.01" value={bulkMargin} onChange={(e) => setBulkMargin(e.target.value)} className="w-24 px-2 py-1.5 text-sm border border-slate-300 rounded-lg" placeholder="e.g. 5" />
            <button type="button" disabled={!total || bulkMargin === ""} onClick={() => bulk({ marginRate: bulkMargin }, `Set margin ${bulkMargin}%`)} className="px-3 py-1.5 rounded-lg border border-indigo-200 bg-indigo-50 text-indigo-700 text-xs font-bold hover:bg-indigo-100 disabled:opacity-40">Set GST</button>
            <label htmlFor="sm-bgst" className="text-xs font-bold text-slate-500">GST %</label>
            <input id="sm-bgst" type="number" min={0} max={100} step="0.01" value={bulkGst} onChange={(e) => setBulkGst(e.target.value)} className="w-24 px-2 py-1.5 text-sm border border-slate-300 rounded-lg" placeholder="e.g. 18" />
            <button type="button" disabled={!total} onClick={() => bulk({ fillPrice: true }, "Fill the empty selling prices (landing price + the model's margin)")} className="px-3 py-1.5 rounded-lg border border-amber-200 bg-amber-50 text-amber-700 text-xs font-bold hover:bg-amber-100 disabled:opacity-40">Fill empty prices (landing + margin)</button>
            <button type="button" disabled={!total || bulkGst === ""} onClick={() => bulk({ gstRate: bulkGst }, `Set GST ${bulkGst}%`)} className="px-3 py-1.5 rounded-lg border border-indigo-200 bg-indigo-50 text-indigo-700 text-xs font-bold hover:bg-indigo-100 disabled:opacity-40">Set margin</button>
          </div>
        </div>

        {loading && !list ? <div className="px-4 py-10 text-center"><Loader2 className="animate-spin inline text-slate-400" /></div>
          : !list?.data.length ? <div className="px-4 py-10 text-center text-slate-400 text-sm">No model matches.</div>
          : (
            <div className={`grid gap-3 p-4 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5 ${loading ? "opacity-60" : ""}`}>
              {list.data.map((m, i) => (
                <article key={m.itemVariantId} className={`border rounded-2xl p-3 flex flex-col gap-2 bg-white ${m.visible ? "border-emerald-200" : "border-slate-200"}`}>
                  <div className="flex items-center justify-between text-[11px] font-bold text-slate-400"><span>#{(page - 1) * limit + i + 1}</span>
                    <span className={m.qty > 0 ? "text-emerald-600" : "text-rose-500"}>{m.qty > 0 ? `${m.qty} in stock` : "Out of stock"}</span></div>
                  <div className="relative w-full aspect-square max-h-44 rounded-xl border border-slate-100 bg-slate-50 flex items-center justify-center overflow-hidden">
                    {busy === m.itemVariantId ? <Loader2 size={22} className="animate-spin text-slate-400" /> : m.image
                      // eslint-disable-next-line @next/next/no-img-element
                      ? <img src={`/uploads/${encodeURIComponent(m.image)}`} alt={m.itemName} className="w-full h-full object-contain" /> : <ImagePlus size={28} className="text-slate-300" />}
                    {m.imageBy === "ai" && <span title={m.imageNote || "Added by the AI"} className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded bg-violet-100 text-violet-700 text-[10px] font-black">AI</span>}
                  </div>
                  <div className="flex items-center justify-center gap-1">
                    <button type="button" onClick={() => { fileFor.current = m.itemVariantId; fileRef.current?.click(); }} title="Upload a picture" aria-label={`Upload a picture for ${m.itemName}`} className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-indigo-600"><ImagePlus size={15} /></button>
                    <button type="button" onClick={() => fromLink(m.itemVariantId)} title="Picture from a web link" aria-label={`Picture link for ${m.itemName}`} className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-indigo-600"><Link2 size={15} /></button>
                    <button type="button" onClick={() => aiOne(m)} title="Find the picture with AI" aria-label={`Find a picture for ${m.itemName} with AI`} className="p-1.5 rounded-lg text-violet-500 hover:bg-violet-50"><Sparkles size={15} /></button>
                    {m.image && <button type="button" onClick={() => removePic(m.itemVariantId)} title="Remove the picture" aria-label={`Remove the picture of ${m.itemName}`} className="p-1.5 rounded-lg text-slate-500 hover:bg-rose-50 hover:text-rose-600"><Trash2 size={15} /></button>}
                  </div>
                  <div className="text-center min-h-[3.2rem]"><h3 className="text-sm font-bold text-slate-800 leading-snug line-clamp-2">{m.itemName}{m.variantName && m.variantName !== m.itemName ? ` - ${m.variantName}` : ""}</h3><p className="text-[11px] text-slate-400">{[m.brand, m.category].filter(Boolean).join(" · ")}</p></div>
                  {m.landing != null && <p className="text-[11px] text-center text-slate-500">Landing price <b>₹{m.landing}</b></p>}
                  <div className="grid grid-cols-3 gap-1.5">
                    <div><label className="block text-[10px] font-bold text-slate-400 mb-0.5">Selling price (with GST)</label><input key={`p-${m.itemVariantId}-${m.sellingPrice}`} type="number" min={0} step="0.01" defaultValue={m.sellingPrice || ""} placeholder="not set" aria-label={`Selling price of ${m.itemName}`} onBlur={(e) => commitField(m, "sellingPrice", e.target.value)} className="w-full px-2 py-1.5 text-sm border border-slate-300 rounded-lg" /></div>
                    <div><label className="block text-[10px] font-bold text-slate-400 mb-0.5">GST % (inside the price)</label><input key={`g-${m.itemVariantId}-${m.gstRate}`} type="number" min={0} max={100} step="0.01" defaultValue={m.gstRate ?? ""} placeholder={s.defaultGst != null ? `${s.defaultGst} (default)` : "not set"} aria-label={`GST % of ${m.itemName}`} onBlur={(e) => commitField(m, "gstRate", e.target.value)} className="w-full px-2 py-1.5 text-sm border border-slate-300 rounded-lg" /></div>
                    <div><label className="block text-[10px] font-bold text-slate-400 mb-0.5">Margin % (fills price)</label><input key={`m-${m.itemVariantId}-${m.marginRate}`} type="number" min={0} max={1000} step="0.01" defaultValue={m.marginRate ?? ""} placeholder={s.defaultMargin != null ? `${s.defaultMargin} (default)` : "not set"} aria-label={`Margin % of ${m.itemName}`} onBlur={(e) => commitField(m, "marginRate", e.target.value)} className="w-full px-2 py-1.5 text-sm border border-slate-300 rounded-lg" /></div>
                  </div>
                  <button type="button" onClick={() => setMany({ ids: [m.itemVariantId] }, { visible: !m.visible }, m.visible ? "Hidden" : "Shown")} aria-pressed={m.visible} aria-label={`${m.visible ? "Hide" : "Show"} ${m.itemName} on Stock Check`}
                    className={`mt-auto inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-bold ${m.visible ? "bg-emerald-50 border-emerald-200 text-emerald-700" : "bg-white border-slate-200 text-slate-400 hover:bg-slate-50"}`}>
                    {m.visible ? <><Eye size={13} /> Shown on Stock Check</> : <><EyeOff size={13} /> Hidden</>}
                  </button>
                </article>
              ))}
            </div>
          )}
        <Pagination currentPage={page} pageSize={limit} totalRecords={total} onPageChange={setPage} onPageSizeChange={(n) => { setLimit(n); setPage(1); }} pageSizes={[25, 50, 100, 200]} />
      </section>
    </div>
  );
}
