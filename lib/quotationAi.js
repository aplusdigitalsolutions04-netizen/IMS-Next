import { randomUUID } from "node:crypto";
import { callOpenAIJson } from "./aiParse";

// Fresh wording for a quotation each time it is asked: subject, opening line, specification lines, terms & conditions, closing line.
// The numbers (quantities, rates, GST, totals) are NEVER written by the AI: they come from the form and are calculated in code.
// The AI also must not invent specifications: it may only re-word the specification the user typed in.

const SYSTEM = `You write the wording of a quotation sent by an Indian IT / computer hardware supplier to a customer (often a government office).
Reply with JSON only, exactly: {"subject": string, "intro": string, "items": [{"specLines": string[]}], "terms": [{"title": string, "text": string}], "closing": string}

Rules:
- items: one entry per input item, in the same order. specLines: re-word and organise ONLY the specification facts that are given in that item's "specs" (and its name). Do NOT add any technical detail, number, port, processor, memory, storage, screen size, warranty or feature that is not in the input. If an item has no specs, return an empty specLines array. Keep every number and model name exactly as given.
- terms: write exactly the terms listed in "termsToWrite", in that order, one entry per term, in formal Indian business English, 1 to 2 sentences each. Use the exact numbers given (delivery days, payment days, validity days, GST). Never change a number. Never add a term that was not asked for.
- intro: one or two sentences introducing the quotation (mention the subject and, if given, the reference).
- closing: one or two polite sentences at the end.
- Vary the wording and sentence structure from run to run (the "variation" value changes every time); keep it professional and plain.
- Never invent company names, prices, dates, tender numbers or certifications.`;

const clean = (s, n) => String(s ?? "").replace(/[*_`#]+/g, "").replace(/\s+/g, " ").trim().slice(0, n);

/**
 * input: { buyer, subject, reference, items: [{ name, qty, specs: string[] }], deliveryDays, paymentDays, validityDays, gstText, warranty, installation, customTerms: string[] }
 */
export async function draftQuotationText(input, user) {
  const termsToWrite = [
    { key: "Delivery Period", fact: `delivery within ${Number(input.deliveryDays)} days from the date of the Purchase Order` },
    { key: "Payment Terms", fact: `payment within ${Number(input.paymentDays)} days after delivery, subject to satisfactory receipt and verification` },
    { key: "Validity", fact: `the quotation is valid for ${Number(input.validityDays)} days from its date` },
    { key: "GST", fact: input.gstText ? clean(input.gstText, 200) : "GST as applicable" },
    ...(input.warranty ? [{ key: "Warranty", fact: clean(input.warranty, 200) }] : []),
    ...(input.installation ? [{ key: "Installation", fact: "installation and configuration at the delivery location is included" }] : []),
    ...(Array.isArray(input.customTerms) ? input.customTerms.map((t) => clean(t, 300)).filter(Boolean).slice(0, 5).map((t, i) => ({ key: `Note ${i + 1}`, fact: t })) : []),
  ];
  const payload = {
    variation: randomUUID().slice(0, 8),
    buyer: clean(input.buyer, 200),
    subject: clean(input.subject, 300) || null,
    reference: clean(input.reference, 200) || null,
    items: (input.items || []).slice(0, 10).map((it) => ({ name: clean(it.name, 200), qty: Number(it.qty) || null, specs: (it.specs || []).map((s) => clean(s, 300)).filter(Boolean).slice(0, 40) })),
    termsToWrite,
  };
  const { data } = await callOpenAIJson(SYSTEM, payload, { source: "quotation", user }, { temperature: 0.9 });

  const terms = (Array.isArray(data.terms) ? data.terms : []).map((t) => ({ title: clean(t.title, 60), text: clean(t.text, 700) })).filter((t) => t.text);
  return {
    subject: clean(data.subject, 300),
    intro: clean(data.intro, 800),
    items: payload.items.map((_, i) => ({ specLines: ((Array.isArray(data.items) ? data.items[i] : null)?.specLines || []).map((s) => clean(s, 300)).filter(Boolean).slice(0, 40) })),
    terms: terms.slice(0, termsToWrite.length + 2),
    closing: clean(data.closing, 500),
  };
}

// ---------------------------------------------------------------- check what a person typed
const CHECK_SYSTEM = `You proofread and fact-check the wording of a quotation written by hand by an Indian IT / computer hardware supplier.
Reply with JSON only, exactly: {"subject": string, "intro": string, "closing": string, "items": [{"specLines": string[]}], "terms": [{"title": string, "text": string}], "extras": [{"title": string, "text": string}], "changes": [{"where": string, "was": string, "now": string, "reason": string}]}

Rules:
- Return every field with the same count and order as the input (items, terms, extras). If a text is fine, return it unchanged.
- Change a text ONLY when it is wrong: (a) a specification that does not fit the product named (for example a processor or RAM listed for a printer, a wrong unit or impossible value, a model that contradicts the item name), (b) a term that contradicts the given facts (delivery / payment / validity days, GST mode), (c) a clear spelling, grammar or wording mistake, (d) a duplicated or self-contradicting line. Keep formal Indian business English.
- Never invent a new specification, number, price, date or certification. If a specification is wrong and you cannot know the right value, correct only what is certain; otherwise remove the wrong part and say so in the reason.
- Never change quantities, rates, prices, totals, model names or plausible numbers.
- changes: one entry per change you made. where = e.g. "Item 2 specification, line 3", "Term 1 (Delivery Period)", "Subject". was = the original text, now = the new text (empty if removed), reason = one short sentence saying why it was not right. If nothing is wrong return an empty changes array.`;

export async function checkQuotationText(input, user) {
  const list = (a) => (Array.isArray(a) ? a : []);
  const payload = {
    buyer: clean(input.buyer, 200), subject: clean(input.subject, 300), reference: clean(input.reference, 200),
    intro: clean(input.intro, 800), closing: clean(input.closing, 500),
    facts: { deliveryDays: Number(input.deliveryDays) || null, paymentDays: Number(input.paymentDays) || null, validityDays: Number(input.validityDays) || null, gst: clean(input.gstText, 200) || null },
    items: list(input.items).slice(0, 20).map((it) => ({ name: clean(it.name, 200), qty: Number(it.qty) || null, specLines: list(it.specs).map((s) => clean(s, 300)).filter(Boolean).slice(0, 40) })),
    terms: list(input.terms).slice(0, 30).map((t) => ({ title: clean(t.title, 60), text: clean(t.text, 700) })),
    extras: list(input.extras).slice(0, 20).map((t) => ({ title: clean(t.title, 80), text: clean(t.text, 1500) })),
  };
  const { data } = await callOpenAIJson(CHECK_SYSTEM, payload, { source: "quotation-check", user }, { temperature: 0.1 });
  const pick = (v, fb, n) => (typeof v === "string" && v.trim() ? clean(v, n) : fb);
  const pairs = (v, src, fields) => src.map((s, i) => { const o = Array.isArray(v) ? v[i] : null; const r = {}; for (const [k, n] of fields) r[k] = pick(o?.[k], s[k], n); return r; });
  const out = {
    subject: pick(data.subject, payload.subject, 300), intro: pick(data.intro, payload.intro, 800), closing: pick(data.closing, payload.closing, 500),
    items: payload.items.map((it, i) => ({ specLines: it.specLines.length ? ((Array.isArray(data.items) ? data.items[i]?.specLines : null) || it.specLines).map((s) => clean(s, 300)).filter(Boolean).slice(0, 40) : [] })),
    terms: pairs(data.terms, payload.terms, [["title", 60], ["text", 700]]),
    extras: pairs(data.extras, payload.extras, [["title", 80], ["text", 1500]]),
  };
  // A change the AI lists must really be in the text it returns: when it listed "was -> now" but left the old words in place, put the new words in.
  const norm = (t) => String(t || "").replace(/\s+/g, " ").trim().toLowerCase();
  const changes = (Array.isArray(data.changes) ? data.changes : []).slice(0, 60)
    .map((c) => ({ where: clean(c.where, 120), was: clean(c.was, 700), now: clean(c.now, 700), reason: clean(c.reason, 300) }))
    .filter((c) => c.where && c.reason && norm(c.was) !== norm(c.now));
  const fix = (t, c) => {
    if (!c.was || !t) return t;
    const i = t.toLowerCase().indexOf(c.was.toLowerCase());
    return i < 0 ? t : `${t.slice(0, i)}${c.now}${t.slice(i + c.was.length)}`;
  };
  for (const c of changes) {
    if (!c.was) continue;
    for (const k of ["subject", "intro", "closing"]) out[k] = fix(out[k], c);
    for (const it of out.items) it.specLines = it.specLines.map((l) => fix(l, c)).filter(Boolean);
    for (const t of [...out.terms, ...out.extras]) t.text = fix(t.text, c);
  }
  return { ...out, changes };
}
