"use client";
import React, { useCallback, useEffect, useRef, useState } from "react";

// Shows an email body (HTML from the rich-text editor) the way the recipient will see it:
// {{COMPANY_LOGO}} becomes the company's real logo (or a dashed "no logo" box).
export const LOGO_TOKEN = "{{COMPANY_LOGO}}";

// The HTML is shown inside a sandboxed iframe (no scripts, no forms): a template that someone with edit rights has filled with
// <script>, onerror="..." etc. can never run in another user's session. The iframe is sized to its content.
export default function EmailHtmlPreview({ html, logoSrc, className = "" }) {
  const logo = logoSrc
    ? `<img src="${logoSrc}" alt="Company logo" style="display:block;height:60px;width:auto;max-width:260px;object-fit:contain;margin:4px 0">`
    : `<span style="display:inline-block;margin:4px 0;padding:8px 12px;border:1px dashed #cbd5e1;border-radius:4px;font-size:11px;color:#94a3b8">No logo uploaded for this company</span>`;
  const out = String(html || "").split(LOGO_TOKEN).join(logo);
  const srcDoc = `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="script-src 'none'; object-src 'none'; form-action 'none'"><base target="_blank"><style>html,body{margin:0}body{font:14px/1.6 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#1e293b;word-break:break-word}ul{list-style:disc;padding-left:24px}ol{list-style:decimal;padding-left:24px}a{color:#4f46e5;text-decoration:underline}img{max-width:100%}table{max-width:100%}</style></head><body>${out}</body></html>`;

  const frameRef = useRef(null);
  const [height, setHeight] = useState(80);
  const measure = useCallback(() => {
    const doc = frameRef.current?.contentDocument;
    if (doc?.documentElement) setHeight(Math.max(40, doc.documentElement.scrollHeight + 2));
  }, []);
  const onLoad = useCallback(() => {
    measure();
    // images (the logo, pictures in the template) finish loading after the document: measure again for each
    frameRef.current?.contentDocument?.querySelectorAll("img").forEach((img) => { if (!img.complete) img.addEventListener("load", measure, { once: true }); });
  }, [measure]);
  useEffect(() => { measure(); }, [srcDoc, measure]);

  return (
    <div className={className}>
      <iframe
        ref={frameRef}
        title="Email preview"
        sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
        srcDoc={srcDoc}
        onLoad={onLoad}
        style={{ width: "100%", height, border: 0, display: "block", background: "transparent" }}
      />
    </div>
  );
}
