// Adds a dark strip with a line of text under a PNG/JPEG and returns the new PNG buffer.
//
// `sharp` is used when it works. On some hosts its native library (libvips) can't be loaded
// ("libvips-cpp.so ... cannot open shared object file") and can't be installed without shell access,
// so the same stamp is then drawn with `jimp`, which is pure JavaScript and needs no native library
// (slower on very large images, but always available). Set IMAGE_STAMP_ENGINE=jimp to force it.
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

async function stampWithSharp(buffer, label) {
  const sharp = (await import("sharp")).default;
  const img = sharp(buffer);
  const { width = 1280, height = 720 } = await img.metadata();
  const barH = Math.max(34, Math.round(height * 0.045));
  const fontSize = Math.round(barH * 0.5);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${barH}">
    <rect width="100%" height="100%" fill="#0f172a"/>
    <text x="14" y="${Math.round(barH * 0.68)}" font-size="${fontSize}" font-family="Arial, Helvetica, sans-serif" font-weight="bold" fill="#ffffff">${esc(label)}</text>
  </svg>`;
  // The stamp goes in a NEW strip added below the picture — drawing it over the picture hid the last row of the table.
  const extended = await img.extend({ bottom: barH, background: "#0f172a" }).png().toBuffer();
  return sharp(extended).composite([{ input: Buffer.from(svg), gravity: "south" }]).png().toBuffer();
}

// The text is drawn with a font stored inside the code (lib/stampFont.js), not read from jimp's font files: on some hosts
// node_modules is incomplete or lives elsewhere, and a missing font file made the whole stamp fail. Only jimp's picture
// reading / resizing / compositing is used, and none of that needs a file.
let atlasPromise = null;
async function loadAtlas(Jimp) {
  if (!atlasPromise) {
    atlasPromise = import("./stampFont.js").then(async (f) => ({ f, atlas: await Jimp.read(Buffer.from(f.FONT_ATLAS_PNG_BASE64, "base64")) }));
  }
  return atlasPromise;
}

// Draws `text` (white) on a transparent picture at the font's own 32px size and returns it.
async function renderText(Jimp, text) {
  const { f, atlas } = await loadAtlas(Jimp);
  const glyphs = f.FONT_GLYPHS;
  const pick = (ch) => glyphs[ch.charCodeAt(0)] || glyphs[63]; // unknown character -> "?"
  let w = 4;
  for (const ch of text) w += (pick(ch) || [0, 0, 0, 0, 0, 0, 9])[6];
  const h = f.FONT_LINE_HEIGHT;
  const out = new Jimp({ width: Math.max(1, w), height: h, color: 0x00000000 });
  const src = atlas.bitmap, dst = out.bitmap;
  let x = 2;
  for (const ch of text) {
    const g = pick(ch);
    if (!g) continue;
    const [gx, gy, gw, gh, xo, yo, adv] = g;
    for (let yy = 0; yy < gh; yy++) {
      const ty = yy + yo;
      if (ty < 0 || ty >= h) continue;
      for (let xx = 0; xx < gw; xx++) {
        const tx = x + xo + xx;
        if (tx < 0 || tx >= dst.width) continue;
        const si = ((gy + yy) * src.width + (gx + xx)) * 4;
        const alpha = src.data[si + 3];
        if (!alpha) continue;
        const di = (ty * dst.width + tx) * 4;
        dst.data[di] = 255; dst.data[di + 1] = 255; dst.data[di + 2] = 255;
        dst.data[di + 3] = Math.max(dst.data[di + 3], alpha);
      }
    }
    x += adv;
  }
  return out;
}

async function stampWithJimp(buffer, label) {
  const { Jimp } = await import("jimp");
  const img = await Jimp.read(buffer);
  const width = img.width;
  const height = img.height;
  const barH = Math.max(34, Math.round(height * 0.045));
  // the built-in font covers Latin characters only — keep the text to those
  const text = String(label).replace(/[•·]/g, "-").replace(/[^\x20-\x7E\u00A0-\u00FF]/g, "?");
  const canvas = new Jimp({ width, height: height + barH, color: 0x0f172aff });
  canvas.composite(img, 0, 0);
  let textImg = await renderText(Jimp, text);
  // scale the 32px text to about 60% of the strip height (it never grows wider than the picture)
  const targetH = Math.max(10, Math.round(barH * 0.6));
  let tw = Math.round((textImg.width * targetH) / textImg.height);
  let th = targetH;
  if (tw > width - 28) { th = Math.max(8, Math.round((th * (width - 28)) / tw)); tw = width - 28; }
  if (tw !== textImg.width || th !== textImg.height) textImg = textImg.resize({ w: tw, h: th });
  canvas.composite(textImg, 14, height + Math.max(0, Math.round((barH - th) / 2)));
  return canvas.getBuffer("image/png");
}

export async function stampImage(buffer, label) {
  if (process.env.IMAGE_STAMP_ENGINE === "jimp") return stampWithJimp(buffer, label);
  try {
    return await stampWithSharp(buffer, label);
  } catch (err) {
    // The picture itself being bad is the user's problem; sharp not loading is the server's — fall back for that.
    const msg = String(err?.message || err);
    const sharpBroken = /sharp|libvips|dlopen|Cannot find (module|package)|runtime|shared object/i.test(msg) && !/Input buffer|unsupported image format|corrupt|truncated/i.test(msg);
    if (!sharpBroken) throw err;
    console.error("[stampImage] sharp unavailable, using the JavaScript fallback:", msg.slice(0, 200));
    try {
      return await stampWithJimp(buffer, label);
    } catch (err2) {
      // Tell the two causes apart: the fallback package itself missing (server problem) vs a bad picture.
      const m2 = String(err2?.message || err2);
      if (/Cannot find (module|package)|ERR_MODULE_NOT_FOUND|jimp/i.test(m2) && !/Could not find MIME|unsupported|invalid|corrupt/i.test(m2)) {
        const e = new Error(`Neither 'sharp' (${msg.slice(0, 120)}) nor the backup 'jimp' (${m2.slice(0, 120)}) could be loaded on the server. Run "NPM Install" for the app (so 'jimp' gets installed) and restart it.`);
        e.code = "STAMP_ENGINE_UNAVAILABLE";
        throw e;
      }
      throw err2;
    }
  }
}
