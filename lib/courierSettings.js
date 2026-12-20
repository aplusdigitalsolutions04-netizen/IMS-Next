import { mysqlPool } from "@/lib/db";
import { encryptSecret, decryptSecret } from "@/lib/credentialsCrypto";
import { randomUUID } from "crypto";
import { COURIER_PROVIDERS } from "@/lib/courierFields";
import { courierContext } from "@/lib/courierContext";

// Courier account / sender settings, edited on the Courier Settings page. One row per courier (server-wide, not per company).
// Secret fields (passwords) are stored AES-encrypted (same key as the Credentials page). Any field left empty here still
// falls back to its old environment variable, so an existing .env set-up keeps working.
let ensured = false;
async function ensureTable() {
  if (ensured) return;
  await mysqlPool.query(`
    CREATE TABLE IF NOT EXISTS courier_settings (
      provider VARCHAR(40) NOT NULL PRIMARY KEY,
      config LONGTEXT NOT NULL,
      updatedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      updatedBy VARCHAR(128) NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  ensured = true;
}

const g = globalThis;
const cache = g.__courierSettingsCache || (g.__courierSettingsCache = new Map());
const TTL_MS = 15 * 1000;

async function readRaw(provider) {
  await ensureTable();
  const [[row]] = await mysqlPool.query("SELECT config FROM courier_settings WHERE provider = ?", [provider]);
  try { return row ? JSON.parse(row.config) : {}; } catch { return {}; }
}

// An old .env often has the URL pasted with its variable name or an endpoint on the end ("NAME=https://.../v1/access/login"). Tidy it, never throw.
function tidyUrl(f, v) {
  let s = String(v ?? "").trim().replace(/^["']|["']$/g, "").replace(new RegExp(`^${f.env}\\s*=\\s*`, "i"), "").replace(/\/+$/, "");
  s = s.replace(/\/(access\/login|tracking\/bulk|ums\/login)$/i, f.key === "loginUrl" ? "/ums/login" : "");
  // a Login URL pasted as just the host (https://ltl-clients-api.delhivery.com) would post to the site root: add the login path
  if (f.key === "loginUrl" && /^https?:\/\/[^/]+$/i.test(s) && /ltl-clients-api/i.test(s)) s += "/ums/login";
  return s;
}
const fromEnv = (f) => { const e = process.env[f.env] ?? ""; return f.kind === "url" ? tidyUrl(f, e) : e; };

function buildValues(def, raw, useEnv) {
  const values = {};
  const undecryptable = [];
  for (const f of def.fields) {
    let v = raw[f.key] ?? "";
    if (v && f.secret) { try { v = decryptSecret(v); } catch { v = ""; undecryptable.push(f.key); } }
    if (!v && useEnv) v = fromEnv(f);
    values[f.key] = f.kind === "url" ? tidyUrl(f, v) : String(v).trim();
  }
  Object.defineProperty(values, "_undecryptable", { value: undecryptable, enumerable: false });
  return values;
}

/** Effective values (Settings first, then the old env variable) with passwords decrypted. Server use only.
 *  When the request works with a courier account (see lib/courierContext.js) the account's own values are used instead. */
export async function getCourierValues(provider) {
  const def = COURIER_PROVIDERS[provider];
  if (!def) throw new Error(`Unknown courier: ${provider}`);
  const acct = await pickAccount(provider);
  if (acct) {
    const key = `${provider}#${acct.guid}`;
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < TTL_MS) return hit.values;
    let raw = {};
    try { raw = JSON.parse(acct.config); } catch { raw = {}; }
    // An account saved with nothing filled in (only a name) must not hide the working server-wide settings: use those instead.
    if (Object.values(raw).some((x) => String(x ?? "").trim())) {
      const values = buildValues(def, raw, false);
      cache.set(key, { at: Date.now(), values });
      return values;
    }
  }
  const hit = cache.get(provider);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.values;
  const values = buildValues(def, await readRaw(provider), true);
  cache.set(provider, { at: Date.now(), values });
  return values;
}

/** For the settings form: plain fields as saved / env, passwords only as "is set". */
export async function getCourierFormValues(provider) {
  const def = COURIER_PROVIDERS[provider];
  if (!def) throw new Error(`Unknown courier: ${provider}`);
  const raw = await readRaw(provider);
  const out = {};
  for (const f of def.fields) {
    if (f.secret) { out[f.key] = { isSet: !!(raw[f.key] || process.env[f.env]) }; continue; }
    out[f.key] = { value: String(raw[f.key] || fromEnv(f) || "").trim(), fromEnv: !raw[f.key] && !!process.env[f.env] };
  }
  return out;
}

function clean(f, v) {
  let s = String(v ?? "").trim();
  if (f.kind === "url") {
    s = s.replace(/^["']|["']$/g, "").replace(new RegExp(`^${f.env}\\s*=\\s*`, "i"), "").replace(/\/+$/, "");
    s = s.replace(/\/(access\/login|tracking\/bulk|ums\/login)$/i, f.key === "loginUrl" ? "/ums/login" : "");
    if (s && !/^https?:\/\/\S+$/i.test(s)) throw new Error(`${f.label} must start with http:// or https://`);
  } else if (f.kind === "pincode") {
    if (s && !/^\d{6}$/.test(s)) throw new Error(`${f.label} must be 6 digits`);
  } else if (f.kind === "mobile") {
    s = s.replace(/\D/g, "").slice(-10);
    if (s && s.length !== 10) throw new Error(`${f.label} must be 10 digits`);
  } else if (f.kind === "number") {
    if (s && !/^\d+$/.test(s)) throw new Error(`${f.label} must be a number`);
  } else if (f.kind === "lines") {
    s = [...new Set(String(v ?? "").split(/\r?\n|,/).map((x) => x.trim()).filter(Boolean))].join("\n");
  } else if (f.kind === "prefix") {
    s = s.toUpperCase();
    if (s && !/^[A-Z]{2}$/.test(s)) throw new Error(`${f.label} must be 2 letters`);
  }
  return s;
}

/** values: { key: string }. An empty password keeps the saved one. */
export async function saveCourierValues(provider, values, actor) {
  const def = COURIER_PROVIDERS[provider];
  if (!def) throw new Error(`Unknown courier: ${provider}`);
  const raw = await readRaw(provider);
  for (const f of def.fields) {
    if (!(f.key in values)) continue;
    if (f.secret) {
      const v = String(values[f.key] ?? "");
      if (v) raw[f.key] = encryptSecret(v);
    } else {
      raw[f.key] = clean(f, values[f.key]);
    }
  }
  const startKey = def.fields.find((f) => f.key === "barcodeStart"), endKey = def.fields.find((f) => f.key === "barcodeEnd");
  if (startKey && endKey && raw.barcodeStart && raw.barcodeEnd && Number(raw.barcodeStart) > Number(raw.barcodeEnd)) {
    throw new Error("Barcode series 'from' must not be greater than 'to'");
  }
  await ensureTable();
  await mysqlPool.query(
    "INSERT INTO courier_settings (provider, config, updatedBy) VALUES (?,?,?) ON DUPLICATE KEY UPDATE config = VALUES(config), updatedBy = VALUES(updatedBy)",
    [provider, JSON.stringify(raw), actor || null]);
  cache.delete(provider);
}

// ───────────────────────── several accounts per courier (one set per company) ─────────────────────────
// A company can have its own account(s) for a courier. A company with none keeps using the single server-wide
// settings above, so an existing set-up works unchanged.
let acctEnsured = false;
async function ensureAccountsTable() {
  if (acctEnsured) return;
  await mysqlPool.query(`
    CREATE TABLE IF NOT EXISTS courier_accounts (
      guid CHAR(36) NOT NULL PRIMARY KEY,
      provider VARCHAR(40) NOT NULL,
      name VARCHAR(120) NOT NULL,
      companyGuid CHAR(36) NOT NULL,
      isDefault TINYINT(1) NOT NULL DEFAULT 0,
      config LONGTEXT NOT NULL,
      createdAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updatedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      updatedBy VARCHAR(128) NULL,
      INDEX idx_ca_company (companyGuid, provider)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  // One account can serve several companies (set up by an Admin on the Courier Accounts page): `allCompanies` = every company,
  // and a row here = one more company (besides the owner in courier_accounts.companyGuid), with that company's own default flag.
  await mysqlPool.query(`
    CREATE TABLE IF NOT EXISTS courier_account_companies (
      accountGuid CHAR(36) NOT NULL,
      companyGuid CHAR(36) NOT NULL,
      isDefault TINYINT(1) NOT NULL DEFAULT 0,
      PRIMARY KEY (accountGuid, companyGuid),
      INDEX idx_cac_company (companyGuid)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  try {
    await mysqlPool.query("ALTER TABLE courier_accounts ADD COLUMN allCompanies TINYINT(1) NOT NULL DEFAULT 0");
  } catch (err) {
    if (err.code !== "ER_DUP_FIELDNAME") throw err;
  }
  acctEnsured = true;
}

// The accounts of one courier a company may use: its own, the ones shared with it, and the ones for every company.
// isDefault is the company's own default (for its own account: the account's flag; for a shared one: the flag saved for this company).
const COMPANY_ACCOUNTS_SQL = `
  SELECT a.guid, a.provider, a.name, a.companyGuid, a.config, a.createdAt,
         CASE WHEN a.companyGuid = ? THEN a.isDefault ELSE COALESCE(m.isDefault, 0) END AS isDefault
    FROM courier_accounts a
    LEFT JOIN courier_account_companies m ON m.accountGuid = a.guid AND m.companyGuid = ?
   WHERE a.provider = ? AND (a.companyGuid = ? OR a.allCompanies = 1 OR m.companyGuid IS NOT NULL)
   ORDER BY isDefault DESC, a.createdAt ASC`;
const acctCache = g.__courierAccountsCache || (g.__courierAccountsCache = new Map());
const dropAcctCache = () => acctCache.clear();

async function accountsOfCompany(companyGuid, provider) {
  const key = `c:${companyGuid}:${provider}`;
  const hit = acctCache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.rows;
  await ensureAccountsTable();
  const [rows] = await mysqlPool.query(COMPANY_ACCOUNTS_SQL, [companyGuid, companyGuid, provider, companyGuid]);
  acctCache.set(key, { at: Date.now(), rows });
  return rows;
}

// The account this request works with: the one named by the request, else the company's default one, else none (= server-wide settings).
async function pickAccount(provider) {
  const ctx = courierContext();
  if (!ctx) return null;
  if (ctx.accountGuid === "-") return null; // explicitly the server-wide settings (a shipment booked before accounts existed)
  if (ctx.accountGuid) {
    await ensureAccountsTable();
    const [[row]] = await mysqlPool.query("SELECT guid, provider, name, companyGuid, isDefault, config FROM courier_accounts WHERE guid = ?", [ctx.accountGuid]);
    if (row && row.provider === provider && (!ctx.companyGuid || row.companyGuid === ctx.companyGuid || (await accountsOfCompany(ctx.companyGuid, provider)).some((a) => a.guid === row.guid))) return row;
    // An account of another courier is not meant for this call (e.g. a B2B account named during a B2C call): use the company's own for this one.
    if (ctx.companyGuid) return (await accountsOfCompany(ctx.companyGuid, provider))[0] || null;
    return null;
  }
  if (!ctx.companyGuid) return null;
  return (await accountsOfCompany(ctx.companyGuid, provider))[0] || null;
}

/** Id of the account the current request uses for this courier, or null when it uses the server-wide settings. */
export async function currentAccountGuid(provider) {
  return (await pickAccount(provider))?.guid || null;
}

/** Accounts a company can pick from in Dispatch. Empty = the server-wide settings are in use (nothing to pick). */
export async function listCourierAccounts(companyGuid, provider) {
  const rows = await accountsOfCompany(companyGuid, provider);
  return rows.map((r) => ({ guid: r.guid, provider: r.provider, name: r.name, isDefault: !!r.isDefault }));
}

/** All accounts of a company, with password fields reported only as "is set" (Courier Settings page). */
export async function listAccountsForForm(companyGuid) {
  await ensureAccountsTable();
  const [rows] = await mysqlPool.query(
    "SELECT guid, provider, name, isDefault, config, updatedAt, updatedBy FROM courier_accounts WHERE companyGuid = ? ORDER BY provider, isDefault DESC, createdAt ASC", [companyGuid]);
  return rows.map((r) => {
    const def = COURIER_PROVIDERS[r.provider];
    let raw = {}; try { raw = JSON.parse(r.config); } catch { raw = {}; }
    const values = {};
    for (const f of def?.fields || []) values[f.key] = f.secret ? { isSet: !!raw[f.key] } : { value: String(raw[f.key] || "").trim(), fromEnv: false };
    return { guid: r.guid, provider: r.provider, name: r.name, isDefault: !!r.isDefault, updatedAt: r.updatedAt, updatedBy: r.updatedBy, values };
  });
}

/** Creates (no guid) or updates one account. An empty password keeps the saved one. Returns the guid. */
export async function saveCourierAccount({ guid, provider, name, companyGuid, values, isDefault, actor }) {
  const def = COURIER_PROVIDERS[provider];
  if (!def) throw new Error(`Unknown courier: ${provider}`);
  const label = String(name || "").trim();
  if (!label) throw new Error("Give the account a name.");
  await ensureAccountsTable();
  let raw = {};
  if (guid) {
    const [[existing]] = await mysqlPool.query("SELECT guid, provider, companyGuid, config FROM courier_accounts WHERE guid = ?", [guid]);
    if (!existing || existing.companyGuid !== companyGuid) throw new Error("Account not found.");
    if (existing.provider !== provider) throw new Error("An account's courier cannot be changed.");
    try { raw = JSON.parse(existing.config); } catch { raw = {}; }
  }
  const [dup] = await mysqlPool.query("SELECT guid FROM courier_accounts WHERE companyGuid = ? AND provider = ? AND LOWER(name) = LOWER(?) AND guid <> ?", [companyGuid, provider, label, guid || ""]);
  if (dup.length) throw new Error(`An account named "${label}" already exists for this courier.`);
  for (const f of def.fields) {
    if (!(f.key in (values || {}))) continue;
    if (f.secret) { const v = String(values[f.key] ?? ""); if (v) raw[f.key] = encryptSecret(v); }
    else raw[f.key] = clean(f, values[f.key]);
  }
  if (raw.barcodeStart && raw.barcodeEnd && Number(raw.barcodeStart) > Number(raw.barcodeEnd)) throw new Error("Barcode series 'from' must not be greater than 'to'");
  const id = guid || randomUUID();
  const [[{ n }]] = await mysqlPool.query("SELECT COUNT(*) AS n FROM courier_accounts WHERE companyGuid = ? AND provider = ? AND guid <> ?", [companyGuid, provider, id]);
  const makeDefault = !!isDefault || n === 0; // the first account of a courier is its default
  if (makeDefault) await mysqlPool.query("UPDATE courier_accounts SET isDefault = 0 WHERE companyGuid = ? AND provider = ?", [companyGuid, provider]);
  if (guid) {
    await mysqlPool.query(`UPDATE courier_accounts SET name = ?, config = ?, updatedBy = ?${makeDefault ? ", isDefault = 1" : ""} WHERE guid = ?`, [label, JSON.stringify(raw), actor || null, id]);
  } else {
    await mysqlPool.query("INSERT INTO courier_accounts (guid, provider, name, companyGuid, isDefault, config, updatedBy) VALUES (?,?,?,?,?,?,?)",
      [id, provider, label, companyGuid, makeDefault ? 1 : 0, JSON.stringify(raw), actor || null]);
  }
  dropAcctCache(); cache.clear();
  return id;
}

export async function deleteCourierAccount(guid, companyGuid) {
  await ensureAccountsTable();
  const [[row]] = await mysqlPool.query("SELECT provider FROM courier_accounts WHERE guid = ? AND companyGuid = ?", [guid, companyGuid]);
  if (!row) throw new Error("Account not found.");
  await mysqlPool.query("DELETE FROM courier_accounts WHERE guid = ? AND companyGuid = ?", [guid, companyGuid]);
  const [left] = await mysqlPool.query("SELECT guid, isDefault FROM courier_accounts WHERE companyGuid = ? AND provider = ? ORDER BY isDefault DESC, createdAt ASC", [companyGuid, row.provider]);
  if (left.length && !left[0].isDefault) await mysqlPool.query("UPDATE courier_accounts SET isDefault = 1 WHERE guid = ?", [left[0].guid]);
  dropAcctCache(); cache.clear();
}

/** Every company-owned account of a courier (background tracking visits each one). */
export async function allAccountsOf(provider) {
  await ensureAccountsTable();
  const [rows] = await mysqlPool.query("SELECT guid, companyGuid, name FROM courier_accounts WHERE provider = ?", [provider]);
  return rows;
}

/** Saves values to whatever the current request works with: the chosen company account, else the shared settings. */
export async function saveCurrentCourierValues(provider, values, actor) {
  const acct = await pickAccount(provider);
  if (!acct) return saveCourierValues(provider, values, actor);
  await saveCourierAccount({ guid: acct.guid, provider, name: acct.name, companyGuid: acct.companyGuid, values, isDefault: !!acct.isDefault, actor });
}

// ───────────────────────── Courier Accounts page (Admin): one account for one, several or all companies ─────────────────────────
const asList = (v) => [...new Set((Array.isArray(v) ? v : []).map((x) => String(x || "").trim()).filter(Boolean))];

/** Every account of every company, for the Admin page. Passwords are reported only as "is set". */
export async function adminListAccounts() {
  await ensureAccountsTable();
  const [rows] = await mysqlPool.query("SELECT guid, provider, name, companyGuid, isDefault, allCompanies, config, updatedAt, updatedBy FROM courier_accounts ORDER BY provider, name");
  const [maps] = await mysqlPool.query("SELECT accountGuid, companyGuid, isDefault FROM courier_account_companies");
  const byAccount = new Map();
  for (const m of maps) { if (!byAccount.has(m.accountGuid)) byAccount.set(m.accountGuid, []); byAccount.get(m.accountGuid).push(m); }
  return rows.map((r) => {
    const def = COURIER_PROVIDERS[r.provider];
    let raw = {}; try { raw = JSON.parse(r.config); } catch { raw = {}; }
    const values = {};
    for (const f of def?.fields || []) values[f.key] = f.secret ? { isSet: !!raw[f.key] } : { value: String(raw[f.key] || "").trim() };
    const extra = byAccount.get(r.guid) || [];
    return {
      guid: r.guid, provider: r.provider, name: r.name, values, updatedAt: r.updatedAt, updatedBy: r.updatedBy,
      allCompanies: !!r.allCompanies,
      companyGuids: [r.companyGuid, ...extra.map((m) => m.companyGuid)],
      defaultFor: [...(r.isDefault ? [r.companyGuid] : []), ...extra.filter((m) => m.isDefault).map((m) => m.companyGuid)],
    };
  });
}

/**
 * Creates (no guid) or changes one account and which companies use it.
 *  - companyGuids: the companies that may use it (leave empty with allCompanies = true for "every company")
 *  - defaultFor: companies for which this is the preselected account in Dispatch
 * The account's login values are saved exactly like the Courier Settings page does (blank password = keep the saved one).
 */
export async function adminSaveAccount({ guid, provider, name, values, companyGuids, allCompanies, defaultFor, actor, fallbackCompanyGuid }) {
  await ensureAccountsTable();
  const chosen = asList(companyGuids);
  const wantDefault = asList(defaultFor);
  if (!allCompanies && !chosen.length) throw new Error("Choose at least one company, or tick \"All companies\".");
  const known = chosen.length || wantDefault.length ? (await mysqlPool.query("SELECT guid FROM companies WHERE guid IN (?)", [[...new Set([...chosen, ...wantDefault])]]))[0].map((c) => c.guid) : [];
  const unknown = [...chosen, ...wantDefault].filter((c) => !known.includes(c));
  if (unknown.length) throw new Error("One of the chosen companies was not found.");

  let owner;
  let current = null;
  if (guid) {
    [[current]] = await mysqlPool.query("SELECT guid, provider, companyGuid FROM courier_accounts WHERE guid = ?", [guid]);
    if (!current) throw new Error("Account not found.");
    owner = allCompanies || chosen.includes(current.companyGuid) || !chosen.length ? current.companyGuid : chosen[0];
  } else {
    owner = chosen[0] || fallbackCompanyGuid;
    if (!owner) throw new Error("No company to attach the account to.");
  }
  // login values + name (same rules as everywhere else): done against the CURRENT owner first, then ownership is moved if needed
  const id = await saveCourierAccount({ guid: guid || undefined, provider, name, companyGuid: guid ? current.companyGuid : owner, values, isDefault: false, actor });
  if (guid && owner !== current.companyGuid) await mysqlPool.query("UPDATE courier_accounts SET companyGuid = ? WHERE guid = ?", [owner, id]);

  await mysqlPool.query("UPDATE courier_accounts SET allCompanies = ?, isDefault = ? WHERE guid = ?", [allCompanies ? 1 : 0, wantDefault.includes(owner) ? 1 : 0, id]);
  await mysqlPool.query("DELETE FROM courier_account_companies WHERE accountGuid = ?", [id]);
  const extra = [...new Set([...chosen, ...wantDefault])].filter((c) => c !== owner);
  if (extra.length) await mysqlPool.query("INSERT INTO courier_account_companies (accountGuid, companyGuid, isDefault) VALUES ?", [extra.map((c) => [id, c, wantDefault.includes(c) ? 1 : 0])]);

  // a company has only ONE default account per courier: where this one is the default, the others stop being it
  for (const c of wantDefault) {
    await mysqlPool.query("UPDATE courier_accounts SET isDefault = 0 WHERE companyGuid = ? AND provider = ? AND guid <> ?", [c, provider, id]);
    await mysqlPool.query("UPDATE courier_account_companies m JOIN courier_accounts a ON a.guid = m.accountGuid SET m.isDefault = 0 WHERE m.companyGuid = ? AND a.provider = ? AND m.accountGuid <> ?", [c, provider, id]);
  }
  dropAcctCache(); cache.clear();
  return id;
}

export async function adminDeleteAccount(guid) {
  await ensureAccountsTable();
  const [[row]] = await mysqlPool.query("SELECT guid FROM courier_accounts WHERE guid = ?", [guid]);
  if (!row) throw new Error("Account not found.");
  await mysqlPool.query("DELETE FROM courier_account_companies WHERE accountGuid = ?", [guid]);
  await mysqlPool.query("DELETE FROM courier_accounts WHERE guid = ?", [guid]);
  dropAcctCache(); cache.clear();
}
