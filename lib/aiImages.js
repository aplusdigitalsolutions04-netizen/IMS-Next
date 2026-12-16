import dns from "node:dns/promises";
import { mysqlPool } from "./db";
import { columnInfo } from "./dbColumns";
import { callOpenAIWebSearch, callOpenAIImageJson } from "./aiParse";
import { ensureStockCheckTables, fetchImageFromUrl, setImage, isPrivateAddress } from "./stockCheck";

// AI pictures for Stock Check: for a model with no picture, the AI searches the web (preferring the maker's own page), the page's
// main product picture is downloaded, and the AI looks at it once to confirm it really is that model. Only then is it saved, marked
// "AI" so the Admin can see and replace it. A model that could not be matched is not retried for 14 days.
// Pictures found on the web belong to their owners: this is meant for the internal stock catalogue only.

const RETRY_DAYS = 14;
const MIN_CONFIDENCE = 0.7;
export const DEFAULT_DAILY = 30;

let ready = false;
export async function ensureAiImageColumns() {
  if (ready) return;
  await ensureStockCheckTables();
  const add = async (table, col, ddl) => { if (!(await columnInfo(table, col)).exists) await mysqlPool.query(`ALTER TABLE ${table} ADD COLUMN ${col} ${ddl}`); };
  await add("stock_check_items", "imageBy", "VARCHAR(10) NULL");
  await add("stock_check_items", "imageTried", "DATETIME NULL");
  await add("stock_check_items", "imageNote", "VARCHAR(255) NULL");
  await add("stock_check_settings", "autoImages", "TINYINT(1) NOT NULL DEFAULT 1");
  await add("stock_check_settings", "autoDaily", "INT NOT NULL DEFAULT 30");
  ready = true;
}

export async function getAiImageSettings(companyGuid) {
  await ensureAiImageColumns();
  const [[r]] = await mysqlPool.query("SELECT autoImages, autoDaily FROM stock_check_settings WHERE companyGuid = ?", [companyGuid]);
  return { autoImages: r ? !!r.autoImages : true, autoDaily: r ? Number(r.autoDaily) : DEFAULT_DAILY };
}

export async function saveAiImageSettings(companyGuid, { autoImages, autoDaily }, by) {
  await ensureAiImageColumns();
  const n = Number(autoDaily);
  if (!Number.isInteger(n) || n < 0 || n > 1000) { const e = new Error("The daily limit must be a whole number from 0 to 1000."); e.status = 400; throw e; }
  await mysqlPool.query(
    `INSERT INTO stock_check_settings (companyGuid, autoImages, autoDaily, updatedBy) VALUES (?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE autoImages = VALUES(autoImages), autoDaily = VALUES(autoDaily), updatedBy = VALUES(updatedBy)`,
    [companyGuid, autoImages ? 1 : 0, n, by]);
  return getAiImageSettings(companyGuid);
}

// ---- reading a web page safely (https only, never an internal address, small, a few redirects)
async function fetchHtml(rawUrl) {
  let url = new URL(rawUrl);
  for (let hop = 0; hop < 4; hop++) {
    if (url.protocol !== "https:" || url.username || url.password) return null;
    const addrs = await dns.lookup(url.hostname, { all: true });
    if (!addrs.length || addrs.some((a) => isPrivateAddress(a.address))) return null;
    const res = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(15000), headers: { "User-Agent": "Mozilla/5.0 (IMS catalogue)", Accept: "text/html" } });
    if (res.status >= 300 && res.status < 400 && res.headers.get("location")) { url = new URL(res.headers.get("location"), url); continue; }
    if (!res.ok || !/html/i.test(res.headers.get("content-type") || "")) return null;
    let size = 0; const chunks = [];
    for await (const c of res.body) { size += c.length; if (size > 1.5 * 1024 * 1024) break; chunks.push(c); }
    return { html: Buffer.concat(chunks).toString("utf8"), url };
  }
  return null;
}

/** The product picture(s) a page names: og:image, twitter:image, JSON-LD "image". */
export function imagesFromHtml(html, base) {
  const out = [];
  const add = (v) => { try { const u = new URL(String(v).replace(/&amp;/g, "&"), base).href; if (/^https:/.test(u) && !out.includes(u)) out.push(u); } catch { /* ignore */ } };
  for (const m of html.matchAll(/<meta[^>]+(?:property|name)=["'](?:og:image(?::secure_url)?|twitter:image)["'][^>]*>/gi)) {
    const c = /content=["']([^"']+)["']/i.exec(m[0]); if (c) add(c[1]);
  }
  for (const m of html.matchAll(/<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["'](?:og:image|twitter:image)["']/gi)) add(m[1]);
  for (const m of html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const walk = (n) => {
        if (!n || typeof n !== "object") return;
        if (Array.isArray(n)) return n.forEach(walk);
        const t = [].concat(n["@type"] || []).join(",");
        if (/Product/i.test(t) && n.image) [].concat(n.image).forEach((i) => add(typeof i === "string" ? i : i?.url));
        Object.values(n).forEach(walk);
      };
      walk(JSON.parse(m[1]));
    } catch { /* bad json-ld */ }
  }
  // a page with no social picture: the first few big-looking <img> tags (the AI check below decides if one is the product)
  if (!out.length) {
    for (const m of html.matchAll(/<img[^>]+(?:data-src|src)=["']([^"']+)["'][^>]*>/gi)) {
      if (/logo|icon|sprite|banner|avatar|flag|badge|\.svg|\.gif|pixel|tracking|1x1/i.test(m[0])) continue;
      add(m[1]);
      if (out.length >= 3) break;
    }
  }
  return out.slice(0, 4);
}

// the search uses the VARIANT name (the full model name); the item name only when a model has no variant name
const label = (m) => {
  const base = String(m.variantName || m.itemName || "").replace(/\s+/g, " ").trim();
  const brand = String(m.brand || "").trim();
  return brand && !base.toLowerCase().includes(brand.toLowerCase()) ? `${brand} ${base}` : base;
};

/** Finds a picture for one model. Returns { buffer, mime, source, confidence } or { note }. */
export async function findPictureFor(m, user) {
  const name = label(m);
  const meta = { source: "stock-check-image", user };
  // Two searches, the second only when the first gave nothing usable: the careful one (maker's page first), then a plain
  // "buy this" search, which finds pages the first one missed.
  const prompts = [
    `Find the official product page (the manufacturer's own site first, otherwise a large reputable seller) for this exact product: "${name}"` +
    `${m.category ? ` (category: ${m.category})` : ""}. Give up to three different pages (for example the maker's product page, then two reputable sellers). Reply with one short line per page.`,
    `Search the web for "${name}" buy online. Give up to four different product pages (shops, marketplaces or the maker) that show this product, each with its link. Reply with one short line per page.`,
  ];
  const tried = new Set();
  let checked = 0;
  let anyPage = false;
  for (const prompt of prompts) {
    let urls = [];
    try { urls = (await callOpenAIWebSearch(prompt, meta)).urls; } catch (err) {
      if (prompt === prompts[0]) throw err; // a missing key / quota error stops the run (see runForCompany)
      continue; // the second search failing on its own is just "no more pages"
    }
    if (process.env.AI_IMG_DEBUG) console.log("[aiImg]", name, JSON.stringify(urls));
    urls = urls.filter((u) => !tried.has(u));
    if (!urls.length) continue;
    anyPage = true;
    for (const pageUrl of urls.slice(0, 4)) {
      tried.add(pageUrl);
      let page;
      try { page = await fetchHtml(pageUrl.replace(/[?&]utm_source=openai/, "")); } catch (e) { page = null; if (process.env.AI_IMG_DEBUG) console.log("[aiImg] fetch err", e.message); }
      if (process.env.AI_IMG_DEBUG) console.log("[aiImg] page", pageUrl, page ? page.html.length : "none", page ? imagesFromHtml(page.html, page.url) : "");
      if (!page) continue;
      for (const imgUrl of imagesFromHtml(page.html, page.url).slice(0, 3)) {
        let pic;
        try { pic = await fetchImageFromUrl(imgUrl); } catch { continue; }
        if (pic.mime === "image/gif" || pic.buffer.length < 4000) continue;
        checked++;
        if (process.env.AI_IMG_DEBUG) console.log("[aiImg] candidate", imgUrl);
        let verdict;
        try {
          verdict = (await callOpenAIImageJson(
            `This should be a product photo of: "${name}". Is it a clear photo of this product (same kind of product and, where visible, the same brand/model), ` +
            `and not a logo, banner, people, a different product or a "no image" placeholder? Reply JSON {"match":true|false,"confidence":0-1,"reason":"short"}`,
            pic.buffer.toString("base64"), pic.mime, meta)).data;
        } catch { continue; }
        if (process.env.AI_IMG_DEBUG) console.log("[aiImg] verdict", JSON.stringify(verdict));
        if (verdict?.match === true && Number(verdict.confidence) >= MIN_CONFIDENCE) {
          return { ...pic, source: new URL(pageUrl).hostname, confidence: Number(verdict.confidence) };
        }
      }
    }
  }
  if (!anyPage) return { note: "No web page found" };
  return { note: checked ? "Pictures found did not match the model" : "No usable picture on the pages found" };
}

async function noteResult(companyGuid, id, note) {
  await mysqlPool.query(
    `INSERT INTO stock_check_items (companyGuid, itemVariantId, imageTried, imageNote) VALUES (?, ?, NOW(), ?)
     ON DUPLICATE KEY UPDATE imageTried = NOW(), imageNote = VALUES(imageNote)`, [companyGuid, id, String(note).slice(0, 250)]);
}

/** For now only models that are IN STOCK. Models of a company that have no picture and have not been tried lately; shown / in-stock first. */
export async function modelsNeedingPictures(companyGuid, limit) {
  await ensureAiImageColumns();
  const [rows] = await mysqlPool.query(
    `SELECT v.itemVariantId, v.variantName, i.itemName, br.brandName AS brand, cat.categoryName AS category
     FROM inventoryitemvariant v
     JOIN inventoryitemmaster i ON v.itemId = i.itemId
     LEFT JOIN inventorycategorymaster cat ON i.categoryId = cat.categoryId
     LEFT JOIN inventorybrandmaster br ON i.brandId = br.brandId
     LEFT JOIN inventoryvariantstock s ON v.itemVariantId = s.itemVariantId
     LEFT JOIN (SELECT itemVariantId, COUNT(*) AS availableCount FROM inventorystockinserial WHERE serialStatus = 'Available' AND isDeleted = 0 GROUP BY itemVariantId) sc ON v.itemVariantId = sc.itemVariantId
     LEFT JOIN stock_check_items sci ON sci.itemVariantId = v.itemVariantId AND sci.companyGuid = v.companyGuid
     WHERE v.isDeleted = 0 AND i.isDeleted = 0 AND v.companyGuid = ? AND i.itemName != 'SYSTEM_COMBOS'
       AND v.itemVariantId NOT IN (SELECT parentVariantId FROM inventorycombomapping WHERE isDeleted = 0)
       AND IF(i.isTrackable, IFNULL(sc.availableCount, 0), IFNULL(s.availablePCS, 0)) > 0
       AND (sci.imageFile IS NULL OR sci.imageFile = '')
       AND (sci.imageTried IS NULL OR sci.imageTried < DATE_SUB(NOW(), INTERVAL ${RETRY_DAYS} DAY))
     ORDER BY IFNULL(sci.visible, 0) DESC, v.itemVariantId ASC LIMIT ?`, [companyGuid, limit]);
  return rows.map((r) => ({ id: r.itemVariantId, itemName: r.itemName, variantName: r.variantName, brand: r.brand, category: r.category }));
}

export async function countNeedingPictures(companyGuid) {
  return (await modelsNeedingPictures(companyGuid, 100000)).length;
}

/** Processes up to `limit` models of one company. Returns { tried, found, failed }. */
export async function runForCompany(companyGuid, limit, by = "AI", onlyId = null) {
  let todo;
  if (onlyId) { // one model chosen by the Admin: tried now whether or not it is in stock or was tried before
    const [rows] = await mysqlPool.query(
      `SELECT v.itemVariantId, v.variantName, i.itemName, br.brandName AS brand, cat.categoryName AS category
       FROM inventoryitemvariant v JOIN inventoryitemmaster i ON v.itemId = i.itemId
       LEFT JOIN inventorycategorymaster cat ON i.categoryId = cat.categoryId LEFT JOIN inventorybrandmaster br ON i.brandId = br.brandId
       WHERE v.companyGuid = ? AND v.itemVariantId = ? AND v.isDeleted = 0`, [companyGuid, onlyId]);
    todo = rows.map((r) => ({ id: r.itemVariantId, itemName: r.itemName, variantName: r.variantName, brand: r.brand, category: r.category }));
  } else todo = await modelsNeedingPictures(companyGuid, limit);
  const res = { tried: 0, found: 0, failed: 0 };
  for (const m of todo) {
    res.tried++;
    try {
      const r = await findPictureFor(m, { username: by, companyId: companyGuid });
      if (r.buffer) {
        await setImage(companyGuid, m.id, { buffer: r.buffer, mime: r.mime }, by);
        await mysqlPool.query("UPDATE stock_check_items SET imageBy = 'ai', imageTried = NOW(), imageNote = ? WHERE companyGuid = ? AND itemVariantId = ?", [`From ${r.source} (${Math.round(r.confidence * 100)}% sure)`, companyGuid, m.id]);
        res.found++;
      } else { await noteResult(companyGuid, m.id, r.note); res.failed++; }
    } catch (err) {
      // a missing key or a failed request: stop the run instead of marking every model as failed
      if (/key|quota|rate limit|billing/i.test(err.message || "")) { res.stopped = err.message; res.tried--; break; }
      res.failed++; // a request error is not remembered, so the model is tried again on a later run
    }
  }
  return res;
}

/** Background run: each company with auto pictures on gets up to its daily limit, spread over the day. */
const doneToday = new Map(); // companyGuid -> { day, n }
export async function runAutoPictures(perRun = 5) {
  await ensureAiImageColumns();
  const [companies] = await mysqlPool.query("SELECT DISTINCT companyGuid FROM inventoryitemvariant WHERE isDeleted = 0");
  const day = new Date().toISOString().slice(0, 10);
  const total = { tried: 0, found: 0, failed: 0 };
  for (const { companyGuid } of companies) {
    const s = await getAiImageSettings(companyGuid);
    if (!s.autoImages || s.autoDaily <= 0) continue;
    const d = doneToday.get(companyGuid)?.day === day ? doneToday.get(companyGuid) : { day, n: 0 };
    const room = Math.min(perRun, s.autoDaily - d.n);
    if (room <= 0) continue;
    const r = await runForCompany(companyGuid, room);
    d.n += r.tried; doneToday.set(companyGuid, d);
    total.tried += r.tried; total.found += r.found; total.failed += r.failed;
    if (r.stopped) break;
  }
  return total;
}
