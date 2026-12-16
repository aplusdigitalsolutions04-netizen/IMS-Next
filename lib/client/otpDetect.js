// Finds one-time passwords in a mail: a 4-8 digit code written next to a word like OTP / verification code / passcode.
// A bare number with no such word near it is NOT reported (order numbers, amounts and dates must not be mistaken for a code).
const WORDS = "otp|one[\\s-]?time(?:\\s+(?:password|passcode|pin|code))?|verification(?:\\s+code)?|verify|security\\s+code|login\\s+code|sign[\\s-]?in\\s+code|passcode|authentication\\s+code|auth\\s+code|confirmation\\s+code";
const AFTER = new RegExp(`(?:${WORDS})[^0-9\\n]{0,50}?\\b(\\d{4,8})\\b`, "gi");
// The strong words may sit a few lines above the code ("Your one-time password (OTP) to log in ... is:" / next line: 441862).
const STRONG = "otp|one[\\s-]?time(?:\\s+(?:password|passcode|pin|code))?|verification\\s+code|passcode";
const FAR = new RegExp(`(?:${STRONG})[^0-9]{0,170}?\\b(\\d{4,8})\\b`, "gi");
const BEFORE = new RegExp(`\\b(\\d{4,8})\\b[^0-9\\n]{0,30}?(?:is|as)\\s+(?:your|the)[^0-9\\n]{0,30}?(?:${WORDS})`, "gi");

const looksLikeYear = (s) => s.length === 4 && /^(19|20)\d\d$/.test(s);

export function htmlToText(html) {
  return String(html || "")
    .replace(/<(style|script)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>|<\/(p|div|tr|li|h\d)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ").replace(/&amp;/gi, "&")
    .replace(/[ \t]+/g, " ");
}

export function findOtps(...parts) {
  const text = parts.filter(Boolean).join("\n").slice(0, 20000).replace(/\b\d(?:[ \u00a0]\d){3,7}\b/g, (m) => m.replace(/[ \u00a0]/g, ""));
  const found = [];
  for (const re of [AFTER, FAR, BEFORE]) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text))) {
      const code = m[1];
      if (!looksLikeYear(code) && !found.includes(code)) found.push(code);
      if (found.length >= 3) return found;
    }
  }
  return found;
}

export async function copyToClipboard(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* fall through */ }
  try {
    const ta = document.createElement("textarea");
    ta.value = text; ta.style.position = "fixed"; ta.style.opacity = "0";
    document.body.appendChild(ta); ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch { return false; }
}

// Puts a small "Copy" button right next to each OTP inside the mail's own HTML. The mail is shown in a sandboxed frame; to let
// the button work, scripts the sender wrote are removed first (script tags, on* handlers, javascript: links) and only our
// own tiny script runs. The frame has no access to the page around it (no same-origin).
const esc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// a code may be drawn with spaces between its digits ("4 4 1 8 6 2"), so every digit may be followed by an optional space
const clean = (m) => String(m).replace(/&nbsp;|[ \u00a0]/g, "");
const loose = (c) => String(c).split("").join("(?:[ \\u00a0]|&nbsp;)?");
export function addOtpCopyToHtml(html, codes) {
  if (!html || !codes?.length) return html;
  let h = String(html)
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/javascript:/gi, "blocked:");
  const re = new RegExp(`(?<![\\w@.-])(${codes.map((c) => loose(c)).join("|")})(?![\\w@-])`, "g");
  let inStyle = false;
  h = h.split(/(<[^>]+>)/).map((seg) => {
    if (seg.startsWith("<")) {
      if (/^<style\b/i.test(seg)) inStyle = true;
      else if (/^<\/style/i.test(seg)) inStyle = false;
      return seg;
    }
    if (inStyle) return seg;
    return seg.replace(re, (m0) => `<span class="ims-otp">${m0}<button type="button" class="ims-otp-btn" data-c="${clean(m0)}">Copy</button></span>`);
  }).join("");
  const extra = `<style>.ims-otp{background:#fef3c7;border-radius:6px;padding:1px 4px;font-weight:700}.ims-otp-btn{margin-left:6px;font:600 11px Arial,sans-serif;border:1px solid #c7d2fe;background:#eef2ff;color:#4338ca;border-radius:6px;padding:2px 8px;cursor:pointer}.ims-otp-btn.ok{background:#dcfce7;border-color:#86efac;color:#15803d}</style>`
    + `<script>document.addEventListener("click",function(e){var b=e.target.closest&&e.target.closest(".ims-otp-btn");if(!b)return;e.preventDefault();var t=document.createElement("textarea");t.value=b.getAttribute("data-c");t.style.cssText="position:fixed;opacity:0";document.body.appendChild(t);t.select();var ok=false;try{ok=document.execCommand("copy")}catch(x){}document.body.removeChild(t);if(!ok&&navigator.clipboard){navigator.clipboard.writeText(b.getAttribute("data-c")).catch(function(){})}b.textContent="Copied";b.classList.add("ok");setTimeout(function(){b.textContent="Copy";b.classList.remove("ok")},1800)});<\/script>`;
  return extra + h;
}

// Same idea for a plain-text mail: the text split into pieces, with each OTP marked so the screen can draw a Copy button after it.
export function splitTextByOtps(text, codes) {
  if (!text || !codes?.length) return [{ text: String(text || "") }];
  const re = new RegExp(`(?<![\\w@.-])(${codes.map((c) => loose(c)).join("|")})(?![\\w@-])`, "g");
  const out = [];
  let last = 0, m;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push({ text: text.slice(last, m.index) });
    out.push({ otp: clean(m[1]) , shown: m[1] });
    last = m.index + m[1].length;
  }
  if (last < text.length) out.push({ text: text.slice(last) });
  return out;
}
