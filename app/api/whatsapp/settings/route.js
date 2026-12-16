import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireRoles, ApiError } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { ensureWhatsappTables, getSetting, setSetting } from "@/lib/whatsapp/db";
import { MENU_LABELS } from "@/lib/whatsapp/i18n";
import { LANGS, TEXT_FIELDS, DISPATCH_PLACEHOLDERS, defaultText, clearTextCache } from "@/lib/whatsapp/texts";

const adminOnly = (user) => requireRoles(user, [], "Only an Admin can manage WhatsApp.");
const SETTING_DEFAULTS = { savedContactPrefix: "#/!.*@", dispatchNotice: "1", dispatchLang: "en", defaultCompanyGuid: "", publicBaseUrl: "" };

// Everything the Messages & settings tab edits: the bot's texts, the menu lines, the dispatch message and a few switches.
export const GET = withErrorHandling(async (request) => {
  adminOnly(await authenticateRequest(request));
  await ensureWhatsappTables();
  const [rows] = await mysqlPool.query("SELECT k, v FROM whatsapp_settings WHERE k LIKE 'txt.%'");
  const saved = Object.fromEntries(rows.map((r) => [r.k, r.v]));
  const field = (key, label, help, rowsN, short = false) => ({
    key, label, help, rows: rowsN, short,
    values: Object.fromEntries(LANGS.map(([l]) => [l, saved[`txt.${key}.${l}`] || defaultText(key, l)])),
    defaults: Object.fromEntries(LANGS.map(([l]) => [l, defaultText(key, l)])),
  });
  const [menu] = await mysqlPool.query("SELECT id, menuNo, question, labelEn, labelHl, labelHi, isActive FROM whatsapp_faq WHERE menuNo IS NOT NULL ORDER BY menuNo, id");
  const [companies] = await mysqlPool.query("SELECT guid, name FROM companies WHERE COALESCE(isActive, 1) = 1 ORDER BY name");
  const settings = {};
  for (const [k, d] of Object.entries(SETTING_DEFAULTS)) settings[k] = await getSetting(k, d);
  return NextResponse.json({
    data: {
      languages: LANGS,
      texts: TEXT_FIELDS.map((f) => field(f.key, f.label, f.help, f.rows, !!f.short)),
      dispatch: { ...field("dispatch", "Message sent to the customer when the order is dispatched", "", 14), placeholders: DISPATCH_PLACEHOLDERS },
      menu: menu.map((m) => ({
        id: m.id, menuNo: m.menuNo, question: m.question, isActive: !!m.isActive,
        labelEn: m.labelEn ?? MENU_LABELS.en[m.menuNo] ?? m.question, labelHl: m.labelHl ?? MENU_LABELS.hl[m.menuNo] ?? m.question, labelHi: m.labelHi ?? MENU_LABELS.hi[m.menuNo] ?? m.question,
      })),
      settings, companies,
    },
  });
});

export const PUT = withErrorHandling(async (request) => {
  adminOnly(await authenticateRequest(request));
  await ensureWhatsappTables();
  const b = await parseJsonBody(request);
  const langs = LANGS.map(([l]) => l);

  // texts: an empty value (or one equal to the starting text) removes the edit, so the starting text is used again
  const writeText = async (key, lang, value) => {
    const k = `txt.${key}.${lang}`;
    const v = String(value ?? "");
    if (!v.trim() || v === defaultText(key, lang)) await mysqlPool.query("DELETE FROM whatsapp_settings WHERE k = ?", [k]);
    else await setSetting(k, v);
  };
  for (const f of TEXT_FIELDS) for (const l of langs) if (b.texts?.[f.key]?.[l] !== undefined) await writeText(f.key, l, b.texts[f.key][l]);
  for (const l of langs) if (b.dispatch?.[l] !== undefined) await writeText("dispatch", l, b.dispatch[l]);

  for (const m of b.menu || []) {
    if (!m.id) continue;
    const clean = (v) => String(v ?? "").trim().slice(0, 200) || null;
    await mysqlPool.query("UPDATE whatsapp_faq SET labelEn = ?, labelHl = ?, labelHi = ? WHERE id = ? AND menuNo IS NOT NULL", [clean(m.labelEn), clean(m.labelHl), clean(m.labelHi), m.id]);
  }

  if (b.settings) {
    const s = b.settings;
    if (s.savedContactPrefix !== undefined) await setSetting("savedContactPrefix", String(s.savedContactPrefix).replace(/[\sA-Za-z0-9ऀ-ॿ]/g, "").slice(0, 20));
    if (s.dispatchNotice !== undefined) await setSetting("dispatchNotice", s.dispatchNotice === "1" || s.dispatchNotice === true ? "1" : "0");
    if (s.dispatchLang !== undefined) {
      if (!langs.includes(s.dispatchLang)) throw new ApiError(400, "Unknown language");
      await setSetting("dispatchLang", s.dispatchLang);
    }
    if (s.defaultCompanyGuid !== undefined) await setSetting("defaultCompanyGuid", String(s.defaultCompanyGuid || ""));
    if (s.publicBaseUrl !== undefined) {
      const url = String(s.publicBaseUrl || "").trim().replace(/\/+$/, "");
      if (url && !/^https?:\/\/[^\s]+$/i.test(url)) throw new ApiError(400, "The web address must start with http:// or https://");
      await setSetting("publicBaseUrl", url);
    }
  }
  clearTextCache();
  return NextResponse.json({ message: "Saved" });
});
